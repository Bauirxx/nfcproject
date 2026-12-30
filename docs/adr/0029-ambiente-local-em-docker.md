# ADR-0029 — Stack local completo em Docker, e as imagens como artefacto de deploy

- Estado: aceite
- Data: 2026-12-08
- Requisitos: CLAUDE.md regras 1, 3, 7, 9 e 10; fases 3 e 5; tarefa T-BE-17
- Relacionado: ADR-0009 (API simulada), ADR-0011 (ligação ao Supabase Auth), ADR-0012 (empacotamento e deploy), ADR-0013 (ligação à base de dados), ADR-0028 (testes de integração sem Supabase)

## Contexto

Até aqui havia dois modos de correr o projeto, e **nenhum deles era a plataforma inteira**:

| | API simulada (`pnpm dev`) | Backend real (`scripts/dev-local.sh`) |
|---|---|---|
| Login e painel | sim, mas é o MSW a responder | **não** |
| Página pública, VCF, QR | simulados | a sério |
| Base de dados | nenhuma | PostgreSQL local com RLS |

O buraco é o do meio: **o painel contra o backend real nunca correu fora de produção.** A autenticação é
feita pelo Supabase Auth do lado do servidor (regra 1, ADR-0011) e não havia substituto local, por isso
tudo o que depende de uma sessão — login, MFA, convites, RBAC, verificação de posse, isolamento entre
empresas na interface — só se via de duas maneiras: em testes, ou em produção.

O ADR-0028 já tinha deixado a porta aberta: «Correr o Supabase local (`supabase start`) dava Auth e Storage
a sério. (…) Fica como opção se algum dia houver mais do que um caso a precisar». Chegou esse dia, e por um
motivo mais forte do que os testes: **a decisão de não fazer deploy antes de ter tudo a funcionar em
local.** Validar em produção o que nunca correu fora dela é a ordem errada, e no fim da fase 3 há coisas
que não se desfazem — os chips NFC gravam o endereço para sempre (ADR-0026).

Ao mesmo tempo, o deploy atual depende de duas configurações escritas à mão em dois painéis (Render e
Vercel): o `buildCommand`, o `startCommand`, a versão do Node, os cabeçalhos. Funciona, mas o que corre em
produção não é o que corre em qualquer outro sítio.

## Decisão

**Um `docker-compose.yml` que levanta a plataforma completa, e duas imagens que servem ao mesmo tempo de
ambiente local e de artefacto de deploy.** Ponto de entrada único: `scripts/docker-local.sh`.

Seis serviços:

| Serviço | O que é | Porta |
|---|---|---|
| `db` | PostgreSQL 17 com os papéis do Supabase, as migrações e a RLS ligada | 127.0.0.1:54322 |
| `auth` | **Supabase Auth (GoTrue) verdadeiro**: login, refresh, MFA TOTP, convites | interna |
| `gateway` | nginx com a rota `/auth/v1` — é o `SUPABASE_URL` do backend | 127.0.0.1:54321 |
| `migrate` | aplica `supabase/migrations/*.sql` por ordem e termina | — |
| `api` | o backend NestJS, de `docker/api.Dockerfile` | 127.0.0.1:3000 |
| `web` | o build do Vite servido por nginx com a CSP de produção | 127.0.0.1:8080 |

As decisões que valem a pena registar:

1. **O GoTrue é o verdadeiro, não um duplo.** É a mesma imagem que a Supabase corre. O login, a renovação,
   o `aal2` do MFA e as rotas de administração (convites, reposição do MFA, remoção de contas) são código
   nosso a falar com o servidor a sério. Um duplo provaria que o nosso código chama o que esperamos; isto
   prova que o servidor responde o que esperamos.

2. **Nenhum CLI novo.** O `supabase start` daria Auth e Storage, mas obriga a instalar o CLI, sobe uma
   dúzia de contentores e não é o que faz o deploy. As duas rotas que o `@supabase/supabase-js` usa cabem
   num nginx de vinte linhas (`docker/supabase-gateway.conf`). **Não há rota `/rest/v1`**: a Data API não é
   usada e as tabelas estão no schema `app`, fora dela (regra 3) — um pedido a `/rest/v1` tem de falhar,
   não ser reencaminhado.

3. **Sem Storage no stack local.** Os uploads precisam de um bucket público servido ao browser, e o
   `storage-api` da Supabase arrasta o PostgREST — que é exactamente a Data API que a regra 3 mantém fora
   do caminho. O gateway responde 501 em `/storage/v1`, que o backend converte no 503
   `uploads_unavailable` que o contrato já prevê. O que os uploads têm de provar já está provado sem
   Storage: o `uploads.integration.test.ts` corre a máquina de estados completa com o sharp real, e há um
   segundo bloco que vai ao Storage a sério quando há `service_role` (ADR-0028).

4. **As imagens são o artefacto de deploy.** `docker/api.Dockerfile` e `docker/web.Dockerfile` produzem o
   que corre em local e o que pode correr em qualquer alojamento que aceite um Dockerfile. O Render deixa
   de precisar de `buildCommand` e `startCommand` escritos no painel: a imagem traz a versão do Node, o
   comando de arranque, o `HEALTHCHECK` e `NODE_ENV=production` por omissão. O `render.yaml` e o
   `vercel.json` ficam como estão — a mudança do alojamento é uma decisão à parte, e não se muda o deploy
   e o ambiente local no mesmo passo.

5. **`DATABASE_SSL=disable`, recusado em produção.** O `sslOptions()` exigia TLS em tudo o que não fosse
   loopback. Na rede do compose o anfitrião é `db`, que não é loopback e também não tem TLS. Em vez de
   alargar a regra a «redes privadas» — que não se consegue deduzir de um nome —, acrescentou-se uma
   variável explícita, e o `loadEnv` **recusa o arranque** com `NODE_ENV=production` e
   `DATABASE_SSL=disable`. A exceção tem de ser declarada, e não pode existir em produção.

6. **Nenhum segredo no repositório.** `scripts/docker/gerar-chaves.mjs` gera, por máquina, as passwords do
   PostgreSQL, o `JWT_SECRET`, as chaves `anon` e `service_role` (JWTs HS256, como as do Supabase) e o
   `IP_HASH_SECRET`, para `.docker/env` com modo 600 e no `.gitignore`. Dois computadores nunca partilham
   chaves, e o gitleaks não tem nada para encontrar (regra 9). As contas de demonstração reutilizam
   `apps/web/src/mocks/credentials.ts` — a fonte que já existia — em vez de criar literais novos.

7. **As portas só em `127.0.0.1`.** Nada do stack fica visível na rede local: nem a base de dados, nem o
   Auth, nem o backend.

8. **As imagens base fixadas por digest.** Como as Actions do CI (regra 10). Uma etiqueta como
   `postgres:17-alpine` muda debaixo dos pés; o digest não.

## Alternativas consideradas

- **`supabase start` (CLI da Supabase).** Dava Auth **e** Storage a sério, com migrações e Studio. Rejeitado
  por três razões: obriga a instalar um CLI que não faz parte do deploy, sobe ~10 contentores em 3,9 GB de
  RAM, e deixaria duas definições do ambiente local (a do CLI e a nossa). Fica como opção se o Storage
  passar a ser o que falta validar.
- **Compose só com PostgreSQL, API e web** (containerizar o `dev-local.sh`). Mais leve e muito menos
  trabalho, mas deixava o buraco por tapar: o login continuaria a só funcionar na API simulada, e era
  justamente isso que faltava.
- **Um duplo do Supabase Auth escrito por nós.** Barato e inútil para o que interessa: provaria que o nosso
  código chama o que nós achamos que o GoTrue faz. Os erros que este stack apanha são os da diferença
  entre as duas coisas.
- **Alargar o `sslOptions()` a «endereços privados» (RFC 1918, nomes sem ponto).** Resolvia sem variável
  nova e deduzia uma garantia de segurança a partir da forma de um nome. Um `DATABASE_URL` mal copiado
  passaria a ligar em claro sem ninguém dizer nada.
- **Guardar as chaves locais no repositório** (como a Supabase faz com as chaves de demonstração do CLI).
  Simples, e torna todo o resto mais difícil: o gitleaks passa a ter exceções, e a diferença entre «esta
  chave é de brincar» e «esta não» deixa de estar no sítio onde se vê.
- **Trocar já o Render para deploy por imagem.** Tentador, porque é metade do valor disto. Mas mudar o
  ambiente local e o caminho do deploy no mesmo passo deixa sem saber qual dos dois quebrou. O
  `render.yaml` fica como está até o stack local estar rodado.

## Consequências

- **O painel passa a correr contra o backend real fora de produção.** Login, MFA, convites, RBAC e
  isolamento entre empresas podem ser vistos a funcionar, não só inferidos de testes.
- **O caminho até ao deploy encurta e fica repetível**: `docker compose build` produz o mesmo artefacto em
  qualquer máquina e no CI, com a versão do Node e o comando de arranque dentro da imagem.
- **Mais uma definição de ambiente para manter.** O `docker-compose.yml` passa a ser um sítio onde a
  configuração do backend pode divergir do `render.yaml`. Mitigação: as duas listas de variáveis estão
  documentadas em `docs/docker.md` e `docs/deploy.md`, e o `loadEnv` falha cedo no que falta.
- **Os três modos locais coexistem** (API simulada, `dev-local.sh`, Docker) e isso é uma escolha a mais
  para quem chega. `docs/desenvolvimento-local.md` passa a dizer qual serve para quê.
- **Os uploads não funcionam no stack local** e respondem 503. É a única parte da plataforma que continua a
  precisar do Supabase a sério, e está declarada.
- **O MFA das contas de demonstração é configurado no primeiro login**, porque o GoTrue gera a sua própria
  chave TOTP: as chaves de `docs/chaves-de-demonstracao.md` são da API simulada e não servem aqui. Isso
  acabou por ser uma vantagem — é o fluxo de configuração do MFA a ser exercitado.
- **O email do envio de contacto continua a precisar de uma chave do Resend.** Sem ela, o canal email
  responde 503 e os canais WhatsApp e SMS (que são links abertos no dispositivo) funcionam.
- **A imagem do backend monta as dependências de execução com `pnpm deploy`, e não à mão** (desde
  2026-12-30, T-BE-42). A decisão original copiava a pasta do pnpm do `sharp` para dentro da imagem, por
  ser o único módulo deixado de fora do pacote do esbuild. Quando a T-BE-38 acrescentou um segundo
  (`pdfkit`), a imagem passou a morrer no arranque com `Cannot find module 'pdfkit'`, e só o CI o
  apanhou: uma cópia dessas traz as dependências diretas do pacote copiado e mais nada — o `pdfkit`
  teria ido sem o `fontkit`, e o `fontkit` sem o `brotli`. O `pnpm deploy --filter @nfc-business/api
  --prod` escreve a árvore de produção inteira a partir do mesmo lockfile, com as políticas de cadeia de
  fornecimento do `pnpm-workspace.yaml` a serem verificadas na mesma. A imagem cresce (278 MB → 335 MB)
  por levar pacotes que o pacote do esbuild já inclui; em troca, declarar um `external` novo no
  `esbuild.mjs` deixa de ser uma armadilha noutro ficheiro.

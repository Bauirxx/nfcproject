# Stack local em Docker

A plataforma inteira na sua máquina: PostgreSQL com a RLS ligada, **Supabase Auth a sério**, o backend
NestJS e o frontend servido com a CSP de produção. É o único modo onde **o login funciona contra o
backend real** (ADR-0029).

Não precisa de nenhum segredo, não toca na produção e não instala nada no sistema além do Docker.

## Arrancar

```sh
scripts/docker-local.sh
```

Da primeira vez compila as duas imagens (3 a 5 minutos) e **pergunta o email e a palavra-passe da primeira
conta de administrador** — não há registo público (regra 1) e alguém tem de ser o primeiro. Só o email
fica guardado (em `.docker/env`); a palavra-passe não é escrita em sítio nenhum. Para trocá-la:
`scripts/docker-local.sh --repor-admin`.

| Endereço | O que é |
|---|---|
| http://127.0.0.1:8080 | **o painel, com login** |
| http://127.0.0.1:3000/api/health | o backend, sem passar pelo frontend |
| http://127.0.0.1:54321/auth/v1 | o Supabase Auth local |
| `postgresql://postgres@127.0.0.1:54322/postgres` | a base de dados (password em `.docker/env`) |
| `.docker/uploads` e `.docker/emails` | as imagens publicadas e os emails «enviados» (ADR-0030) |

Nada disto fica visível na rede local: todas as portas são publicadas em `127.0.0.1`.

Outros comandos:

```sh
scripts/docker-local.sh --sem-build   # arranque rápido, sem reconstruir as imagens
scripts/docker-local.sh --estado      # estado dos contentores
scripts/docker-local.sh --parar       # pára tudo; os dados ficam no volume
scripts/docker-local.sh --recriar     # apaga a base de dados e recomeça do zero
```

Logs: `docker compose --env-file .docker/env logs -f api`.

## Verificar que funciona

```sh
scripts/docker-verificar.sh
```

**As verificações funcionais** (251 afirmações escritas, algumas dentro de ciclos; 288 à execução, com as da base de dados) contra o stack de pé, que é a única forma de provar coisas que exigem a
plataforma inteira (o `pnpm test` não tem servidor; os testes de integração têm PostgreSQL mas não têm
Auth):

| Bloco | O que prova |
|---|---|
| Sessão, CSRF e credenciais | sem cookies não há sessão; um POST sem `X-CSRF-Token` ou de outra origem dá 403; uma palavra-passe errada dá 401 com mensagem genérica |
| Login e cookies | o papel e a empresa vêm do `app_metadata`, não do cliente; cookies `HttpOnly` e `SameSite=Strict`; o de renovação restrito a `/api/auth` |
| RBAC | o `company_editor` lê perfis e cartões e recebe 403 em membros, empresas e auditoria |
| MFA de ponta a ponta | inscrição, código errado recusado, código certo aceito, e num login seguinte a palavra-passe já não basta — contra o GoTrue a sério |
| Isolamento entre empresas | a Acme pede um perfil e um cartão **que existem** na Beta e recebe 404, não 403; e a lista dela não os inclui |
| Ciclo de vida do cartão | token de 128 bits em base64url; `chipUrl` montado no servidor; `active` → público, `lost` e `blocked` → a mesma página neutra com 404 |
| Página pública e VCF | sem o contacto privado e sem campos internos; vCard 4.0 gerado pelo servidor |
| Eventos públicos | a lista fechada recusa o resto; e sem token CSRF nem o visitante anónimo passa |
| Arranque da plataforma | sem o segundo fator, o `platform_admin` não cria empresas; criar a empresa convida o administrador dela; o papel e a empresa do convite são escritos pelo servidor |
| Uploads e email locais | um SVG disfarçado de PNG é recusado pelos magic bytes; a foto é publicada em WebP e serve-se sem sessão; um nome fora do padrão ou uma travessia dão 404; o email fica em ficheiro e o destinatário aparece mascarado |
| Empresas e clientes particulares (T-BE-24) | um particular cria-se sem administrador; passar a particular acima de um membro é recusado; a mudança de tipo fica na auditoria |
| Serviços contratados (T-BE-25) | tirar um serviço a um cliente faz a sessão já aberta perder o acesso no pedido seguinte, com `service_not_contracted`; o cliente não se contrata a si próprio, nem pela API nem pela base de dados |
| Inventário de cartões físicos (T-BE-26) | séries repetidas entram uma só vez; o cliente não lê os lotes; a unidade atribuída é recusada a um segundo cliente; a devolução não toca no cartão lógico |
| Acesso delegado (T-BE-27) | o motivo curto e os mais de 7 dias são recusados; o cliente vê quem lhe acedeu e não concede delegações; o operador não lê perfis, com ou sem delegação |
| Modo de redirecionamento (T-BE-29) | um destino fora da lista de domínios é recusado; um cartão sem perfil não recebe destino; o cartão que encaminha continua a servir VCF; retirar o domínio não altera o cartão |
| Captação de contactos (T-BE-30) | o formulário só aparece com o serviço contratado **e** o interruptor do perfil; a resposta é sempre 204; o campo-armadilha descarta em silêncio; o dono do perfil só vê os seus |
| Domínio próprio (T-BE-31) | o domínio da plataforma é recusado; o domínio só é servido depois de verificado; `GET /api/public/hosts/:host` resolve o perfil |
| Faturação (T-BE-32) | o estado vem da soma dos pagamentos; o pagamento parcial não marca `paid`; o `company_admin` vê e não emite; a fatura com pagamentos não se cancela e a cancelada não aceita pagamentos |
| Privilégios na base de dados | o `app_backend` não alcança o schema `auth`; não altera nem apaga `audit_logs`; sem contexto de empresa a RLS não devolve nada; e o operador não lê `app.leads`, nem o cliente escreve em `app.redirect_domains`, `app.invoices` ou `app.payments` |

**Cria o seu próprio mundo pela API** e apaga-o no fim, mesmo quando falha (ADR-0031): uma conta de
plataforma com MFA, duas empresas criadas com `POST /api/companies`, e as contas de administrador que o
backend convidou. Não depende de nada semeado — nem dos seus dados.

Uma nota sobre a limpeza: **uma empresa com histórico não se apaga**, nem pelo superutilizador, porque o
gatilho append-only do `audit_logs` recusa até o `on delete set null` da chave estrangeira (regra 11). A
limpeza desliga o gatilho dentro de uma transação, apaga só os registos das empresas da verificação,
apaga-as, volta a ligá-lo e **confirma que ficou ligado**. Ficam os registos de auditoria sem empresa: o
histórico não se apaga por desporto.

**As secções 13 a 16 (T-BE-29 a T-BE-32) correram pela primeira vez a 2026-12-16** e **valeram a pena**:
encontraram três coisas que nenhum teste unitário podia encontrar. Duas defesas da plataforma estavam
desligadas em silêncio — `sameHost` (o cartão que aponta para nós) e `ownHost` (o nosso domínio registado
como domínio de cliente) liam `PUBLIC_APP_URL` com `parseHttpsUrl`, que devolve `null` quando a origem é
`http`, como é em local; passaram a usar `hostnameOf`. E uma afirmação de RLS passava sem provar nada: o
`insert into app.payments ... select from app.invoices` corria no contexto do cliente, que não via fatura
nenhuma, e inserir zero linhas não viola política nenhuma. Depois das três correções: **288 OK, 0 falhas**.

Se vier de uma versão anterior às migrações 0014 a 0017, use `scripts/docker-local.sh --recriar`.

**Reinicia o backend antes de começar**, de propósito: os limites de tentativas são contadores em memória
(regra 1: 5 logins por minuto por IP) e a verificação faz 5 logins. Sem o reinício, duas execuções no
mesmo minuto davam vinte falhas sem relação aparente — era o 429 a propagar-se.

## A base de dados começa vazia, de propósito

**Não há dados de demonstração** (ADR-0031): nem empresas, nem perfis, nem cartões, nem contas fictícias.
A plataforma arranca como arrancaria no primeiro dia de produção. O percurso é este:

1. **Entrar** com a conta de administrador que o script criou. No primeiro login a aplicação **obriga a
   configurar o MFA**, porque é um administrador (regra 1): leia o QR Code com o Google Authenticator, o
   Authy ou o 1Password. A chave é gerada pelo GoTrue, não está escrita em ficheiro nenhum.
2. **Criar a empresa** em Empresas, indicando o email do administrador dela — que recebe um convite.
3. **Ver o convite**, que em local não sai por email mas vai para o log:
   ```sh
   docker compose --env-file .docker/env logs auth | grep -i -m1 -A2 'confirmation\|invite'
   ```
4. **Criar perfis e cartões**, e gravar os chips com o endereço que o servidor devolve (nunca um montado à
   mão: ver [gravacao-dos-chips.md](gravacao-dos-chips.md)).

As contas de [chaves-de-demonstracao.md](chaves-de-demonstracao.md) **só valem para a API simulada**
(`pnpm dev`), onde não há backend nenhum. Aqui o Auth é o verdadeiro.

## O que funciona e o que não funciona

| | Estado |
|---|---|
| Login, logout, renovação da sessão, cookies HttpOnly | funciona |
| MFA TOTP: configurar, verificar, exigir aos administradores | funciona |
| Convites de membros, mudança de papel, remoção | funciona (o link do convite vai para o log do `auth`, não para um email) |
| Reposição do MFA por um administrador | funciona |
| RBAC, verificação de posse, isolamento entre empresas | funciona, com a RLS real |
| Cartões, perfis, temas, estatísticas, auditoria | funciona |
| Página pública, VCF, QR Code, eventos | funciona |
| **Fotos e logótipos (uploads)** | funciona, em disco: `.docker/uploads` (ADR-0030) |
| **Envio de contacto por email** | funciona, em ficheiro: `.docker/emails` (ADR-0030) |
| `pg_cron` (anonimização dos destinatários aos 90 dias) | não agenda; a migração 0002 avisa |

Nada aqui precisa de uma chave externa. As duas últimas linhas são substitutos locais, decididos no
[ADR-0030](adr/0030-substitutos-locais-do-storage-e-do-email.md):

- **As imagens** vão para `.docker/uploads/public-images/<fim>/<uuid>.webp` e servem-se em
  `/api/public/images/...`. O percurso é o de produção: pedido, validação por magic bytes, quarentena,
  re-codificação com o `sharp` (WebP sem EXIF) e consumo único. O que muda é só onde os bytes ficam.
- **Os emails** não saem para a Internet: cada envio escreve um `.html` em `.docker/emails`, que abre no
  browser e mostra o que o destinatário veria, com o `.vcf` do anexo ao lado. Os limites, a auditoria, a
  máscara do destinatário e o link de cancelamento são os mesmos.

As duas variáveis que os ligam (`UPLOADS_DRIVER=local` e `EMAIL_TRANSPORT=ficheiro`) são **recusadas no
arranque com `NODE_ENV=production`**: imagens em disco desapareceriam no deploy seguinte, e um email que
fica num ficheiro é um email que ninguém recebe.

```sh
open .docker/emails            # os emails «enviados»
open .docker/uploads           # as imagens publicadas
```

### Correr com o Storage e o email verdadeiros (ADR-0031)

Para o sistema funcionar exatamente como foi desenhado — Supabase Storage para as imagens, Resend para o
email — acrescente isto a `.docker/env` e refaça o backend:

```sh
# .docker/env
UPLOADS_DRIVER=supabase
SUPABASE_STORAGE_URL=https://<o-seu-projeto>.supabase.co
SUPABASE_STORAGE_SERVICE_ROLE_KEY=<chave service_role desse projeto>
EMAIL_TRANSPORT=resend
RESEND_API_KEY=re_...
EMAIL_FROM=NFC Business <contacto@o-seu-dominio>
```

```sh
docker compose --env-file .docker/env up -d --force-recreate api
```

**O Auth e a base de dados continuam locais.** É para isso que existe o `SUPABASE_STORAGE_URL`: apontar o
`SUPABASE_URL` ao projeto real levaria o Auth com ele e o stack deixava de ser local.

Antes, no projeto Supabase: as migrações têm de estar aplicadas (os buckets `uploads-quarantine` e
`public-images` nascem da 0003 — ver `supabase/aplicar-pendentes.sql`). E o domínio do `EMAIL_FROM`
precisa de SPF, DKIM e DMARC configurados (regra 5); sem domínio próprio, o Resend só entrega ao endereço
da conta.

## Trabalhar no frontend com hot reload

O contentor `web` serve o **build de produção**: é o que se aproxima do deploy e apanha problemas que o
Vite esconde (a CSP estrita, os caminhos dos assets, o `index.html` servido em modo SPA). Para trabalhar
no frontend é mais prático o Vite no host, contra a mesma API em Docker:

```sh
# 1. em .docker/env, trocar a origem que o CsrfGuard aceita:
#    PUBLIC_APP_URL=http://127.0.0.1:5173
docker compose --env-file .docker/env up -d --force-recreate api

# 2. noutro terminal:
API_MOCKING=false pnpm dev    # http://127.0.0.1:5173
```

**Porque é que o `PUBLIC_APP_URL` tem de mudar:** o `CsrfGuard` compara o cabeçalho `Origin` com o
`PUBLIC_APP_URL` (regra 7). Com o Vite a servir em `127.0.0.1:5173` e o backend a esperar `:8080`, **todos**
os POST são recusados com `origin_invalid` — incluindo o login. Há só um valor aceite de cada vez, por
desenho: uma lista de origens permitidas é uma coisa que se esquece de limpar antes de ir para produção.

Para voltar ao contentor, reponha `PUBLIC_APP_URL=http://127.0.0.1:8080` e repita o `--force-recreate api`.

## O que está dentro

| Serviço | Imagem | Porta |
|---|---|---|
| `db` | `postgres:17-alpine` (fixada por digest) | 127.0.0.1:54322 |
| `auth` | `supabase/gotrue:v2.199.0` — o Supabase Auth a sério | interna |
| `gateway` | `nginx:1.29-alpine` com a rota `/auth/v1`; é o `SUPABASE_URL` do backend | 127.0.0.1:54321 |
| `migrate` | aplica `supabase/migrations/*.sql` por ordem e termina | — |
| `api` | `docker/api.Dockerfile` | 127.0.0.1:3000 |
| `web` | `docker/web.Dockerfile` | 127.0.0.1:8080 |

Não há rota `/rest/v1` no gateway: a Data API não é usada e as tabelas estão no schema `app`, fora dela
(regra 3). Um pedido a `/rest/v1` tem de falhar, não ser reencaminhado.

## Segredos

`scripts/docker/gerar-chaves.mjs` gera, **por máquina**, as passwords do PostgreSQL, o `JWT_SECRET`, as
chaves `anon` e `service_role` e o `IP_HASH_SECRET`, para `.docker/env` com modo 600. O ficheiro está no
`.gitignore` e nada com aspeto de segredo entra no repositório (regra 9). Dois computadores nunca
partilham estas chaves.

Para recriar as chaves: `node scripts/docker/gerar-chaves.mjs --forcar` seguido de
`scripts/docker-local.sh --recriar` (as passwords da base de dados ficam no volume; trocar umas sem o
outro deixa o stack sem conseguir ligar).

## O `app_backend` é o mesmo de produção

A API liga-se como `app_backend`, sem `BYPASSRLS`, sem `SUPERUSER` e sem privilégios no schema `auth` —
igual a produção (ADR-0013). É esse papel que a RLS filtra, por isso um erro de isolamento entre empresas
aparece aqui como apareceria lá. O `scripts/docker-local.sh` verifica isso no fim, no passo 7, e falha se
alguma das três condições deixar de se verificar.

A única diferença é o TLS: na rede do compose a ligação é em claro, declarada com `DATABASE_SSL=disable`.
Essa variável **não funciona em produção** — com `NODE_ENV=production` a aplicação recusa-se a arrancar
(`apps/api/src/config/env.ts`).

## As imagens também servem para o deploy

`docker/api.Dockerfile` e `docker/web.Dockerfile` produzem o que corre aqui e o que pode correr em
qualquer alojamento que aceite um Dockerfile. A imagem do backend traz a versão do Node, o comando de
arranque, o `HEALTHCHECK` e `NODE_ENV=production` por omissão — não é preciso repetir nada disso no painel
do alojamento.

O deploy atual continua a ser o do [deploy.md](deploy.md) (Render com `render.yaml`, Vercel com
`vercel.json`): mudar o caminho do deploy é uma decisão à parte, para não mexer no ambiente local e no
deploy ao mesmo tempo.

## Problemas comuns

**«O Docker não está a correr.»** Abra o Docker Desktop, ou `open -a Docker`, e repita.

**O `migrate` falha.** `docker compose --env-file .docker/env logs migrate`. Se uma migração passou a
depender de algo do Supabase que o substituto local não tem (ver `docker/db-init/`), é aqui que se
descobre — e é o sítio certo para descobrir.

**O login dá `origin_invalid`.** O `PUBLIC_APP_URL` não corresponde à porta onde está a abrir o frontend.
Ver a secção do hot reload acima.

**Falta de memória.** O stack ocupa cerca de 1 GB. Se o Docker Desktop estiver limitado a menos de 2 GB,
aumente em Settings → Resources.

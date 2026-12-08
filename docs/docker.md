# Stack local em Docker

A plataforma inteira na sua máquina: PostgreSQL com a RLS ligada, **Supabase Auth a sério**, o backend
NestJS e o frontend servido com a CSP de produção. É o único modo onde **o login funciona contra o
backend real** (ADR-0029).

Não precisa de nenhum segredo, não toca na produção e não instala nada no sistema além do Docker.

## Arrancar

```sh
scripts/docker-local.sh
```

Da primeira vez compila as duas imagens (3 a 5 minutos). Depois:

| Endereço | O que é |
|---|---|
| http://127.0.0.1:8080 | **o painel, com login** |
| http://127.0.0.1:8080/c/Zk3vQ9xLr2TnB7wYc1HdMg | a página pública de um cartão ativo |
| http://127.0.0.1:8080/c/Bl0ckedCardT0ken000001 | um cartão bloqueado: página neutra com 404 (regra 4) |
| http://127.0.0.1:3000/api/health | o backend, sem passar pelo frontend |
| http://127.0.0.1:54321/auth/v1 | o Supabase Auth local |
| `postgresql://postgres@127.0.0.1:54322/postgres` | a base de dados (password em `.docker/env`) |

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

**67 verificações funcionais** contra o stack de pé, que é a única forma de provar coisas que exigem a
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
| Privilégios na base de dados | o `app_backend` não alcança o schema `auth`; não altera nem apaga `audit_logs`; sem contexto de empresa a RLS não devolve nada |

Cria as suas próprias contas e recursos e apaga-os no fim, mesmo quando falha. Não toca nos dados de
demonstração.

**Reinicia o backend antes de começar**, de propósito: os limites de tentativas são contadores em memória
(regra 1: 5 logins por minuto por IP) e a verificação faz 5 logins. Sem o reinício, duas execuções no
mesmo minuto davam vinte falhas sem relação aparente — era o 429 a propagar-se.

## Contas

As mesmas de [chaves-de-demonstracao.md](chaves-de-demonstracao.md) — o script semeia-as a partir de
`apps/web/src/mocks/credentials.ts`, que é a única fonte que existe para elas. Tudo fictício, em domínios
`.test`.

Comece por **`edu.editor@acme.test`** (`company_editor`): não tem MFA e entra só com a palavra-passe.

> **As chaves TOTP daquele ficheiro não servem aqui.** São da API simulada. Neste stack o GoTrue é o
> verdadeiro e gera a sua própria chave, por isso os administradores (`platform_admin` e `company_admin`)
> **configuram o MFA no primeiro login**, no ecrã que a aplicação mostra — que é justamente o fluxo da
> regra 1 a ser exercitado a sério.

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
| **Uploads de imagens** | **503 `uploads_unavailable`** — não há Storage local |
| **Envio de contacto por email** | **503** sem uma `RESEND_API_KEY`; WhatsApp e SMS funcionam (são links abertos no dispositivo) |
| `pg_cron` (anonimização dos destinatários aos 90 dias) | não agenda; a migração 0002 avisa |

As duas primeiras são as únicas partes da plataforma que continuam a precisar do Supabase a sério, e o
porquê está no [ADR-0029](adr/0029-ambiente-local-em-docker.md): o `storage-api` arrasta o PostgREST, que
é a Data API que a regra 3 mantém fora do caminho. O que os uploads têm de provar já está provado sem
Storage, em `apps/api/src/uploads/uploads.integration.test.ts`.

### Para ver os uploads e o email a funcionar

Ponha as chaves reais em `.docker/env` e refaça só o backend:

```sh
# .docker/env
SUPABASE_URL_EXTERNO=https://o-seu-projeto.supabase.co   # (ver nota abaixo)
RESEND_API_KEY=re_...
```

O email só precisa da chave do Resend, e para isso basta acrescentar `RESEND_API_KEY` ao serviço `api` no
`docker-compose.yml`. O Storage exige apontar o `SUPABASE_URL` para o projeto a sério, o que também leva o
Auth para lá — ou seja, deixa de ser um stack local. Para esse caso use o `apps/api/.env` e o
`scripts/dev-local.sh`, ou o projeto Supabase diretamente.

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

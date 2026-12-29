# Publicação (deploy)

Arquitetura (CLAUDE.md): **backend no Render**, **frontend no Vercel**. O frontend chama `/api/*` na
sua própria origem (Vercel) e o Vercel reencaminha esses pedidos para o backend no Render (um *rewrite*),
por isso para o browser tudo é a mesma origem e os cookies de sessão funcionam sem CORS.

> **Estado atual (2026-11-20):** todos os endpoints do contrato existem no backend real — autenticação e MFA,
> empresas, membros (incluindo a reposição do MFA), cartões, perfis, uploads, envio de contacto, estatísticas,
> auditoria e página pública. O que falta é configuração no Supabase (modelos de email e Redirect URLs, secções 4
> e 5) e o domínio próprio com SPF, DKIM e DMARC, sem o qual o email a destinatários reais não sai.

## 1. Backend no Render

1. Em [render.com](https://render.com), crie uma conta e ligue o repositório do GitHub.
2. **New +** → **Blueprint** e escolha este repositório. O Render lê o `render.yaml` e cria o serviço `nfc-business-api`.
3. Nas **Environment Variables** do serviço, preencha (como no `.env` local; a chave é a anon/publishable):
   - `SUPABASE_URL` = o URL do projeto Supabase (só o endereço, sem `/rest/v1/`).
   - `SUPABASE_ANON_KEY` = a chave anon/publishable.
   - `DATABASE_URL` = a mesma linha do `apps/api/.env`: o Session pooler com o utilizador `app_backend.<ref>` (ADR-0013). Nunca use a password do `postgres`.
   - `IP_HASH_SECRET` é gerado pelo Render (Blueprint). Se criou o serviço à mão, defina um valor aleatório com pelo menos 32 caracteres.
   - `TRUST_PROXY_HOPS` = `2` (Vercel → Render).
   - `PUBLIC_APP_URL` = o endereço do frontend no Vercel (por exemplo `https://nfc-business.vercel.app`), depois de o publicar.
   - (`NODE_ENV=production`, `NODE_VERSION=24.22.2` já vêm do `render.yaml`.)
4. **Deploy**. Quando terminar, o Render dá um URL, por exemplo `https://nfc-business-api.onrender.com`.
5. Confirme: abra `https://…onrender.com/api/health` → deve mostrar `{"status":"ok"}`.

## 2. Ligar o Vercel ao backend

1. (Feito a 2026-11-18) O `vercel.json` aponta para `https://nfcproject-im6b.onrender.com`. Se o serviço do Render mudar de URL, troque-o aí.
2. Faça commit e push dessa alteração.

### 2.1 O segredo do proxy (ADR-0041) — **a ordem importa**

O `/api/*` do `vercel.json` está em `routes` e não em `rewrites`, por uma razão só: **apenas `routes`
suporta `transforms`**, e é um `transform` que põe o cabeçalho `x-origin-secret` em cada pedido
reencaminhado. Os dois podem coexistir, e o resto do encaminhamento ficou onde estava.

Para que serve: o backend consegue distinguir um pedido que entrou pelo site de um pedido feito diretamente
a `nfcproject-im6b.onrender.com`. Sem essa distinção, quem chama a API diretamente **escolhe o seu próprio
IP** e contorna todos os limites — medido a 2026-12-17: 25 pedidos forjados, 25 aceites.

**Faça por esta ordem. Ao contrário não parte nada, mas põe todo o tráfego do site num cesto só até ao
segundo passo.**

1. **Vercel → Settings → Environment Variables.** Crie `ORIGIN_SECRET`, com o mesmo valor em Production e
   Preview. Gere-o com `openssl rand -hex 32`. Não o escreva em lado nenhum do repositório.
2. **Faça um Preview Deployment antes de produção** (push para um ramo que não seja o `main`), e confirme no
   preview que o site abre, que o painel entra e que um cartão responde. Isto mexe no encaminhamento do
   site: um erro aqui tira tudo do ar, e nem o `pnpm test` nem o stack em Docker o apanham, porque nenhum
   dos dois tem o proxy do Vercel.
3. **Promova para produção** e repita a confirmação.
4. **Só então, Render → Environment:** crie `EDGE_SHARED_SECRET` com **o mesmo valor** e faça Manual Deploy.
5. Confirme com `bash scripts/check-production.sh --rate-limits`. A verificação «um X-Forwarded-For forjado
   não cria cestos novos» tem de passar **nos dois caminhos**. Enquanto o segredo não estiver nos dois
   lados, ela falha no caminho direto — e é suposto falhar.

**Se `ORIGIN_SECRET` não existir no ambiente do Vercel**, a Vercel envia o texto literal `$ORIGIN_SECRET`.
O backend recusa esse valor no arranque e nunca o aceita como segredo; o efeito é o mesmo de não ter segredo
nenhum, e o site continua a funcionar.

**Para rodar o segredo:** ponha o valor novo no Vercel, confirme, e só depois no Render. Entre os dois
passos o caminho do site fica com o limite global — degradado, nunca parado.

## 3. Frontend no Vercel

1. Em [vercel.com](https://vercel.com), ligue o repositório do GitHub (**Add New… → Project**).
2. O Vercel lê o `vercel.json` (build, pasta de saída e os cabeçalhos de segurança). Não é preciso configurar framework.
3. Em **Settings → General → Node.js Version**, escolha **24.x** (o projeto exige Node 24).
4. **Deploy**. O Vercel dá um URL, por exemplo `https://nfc-business.vercel.app`.
5. Confirme: abra o site e faça login com o utilizador criado no Supabase.

## 4. Supabase: recuperação da palavra-passe

O backend pede o email ao Supabase. O link tem de abrir a página `/definir-password` do site com o token de uso único:

1. **Authentication → URL Configuration**:
   - **Site URL** = `https://nfcproject-zeta.vercel.app`;
   - em **Redirect URLs**, acrescente `https://nfcproject-zeta.vercel.app/definir-password`.
2. **Authentication → Emails → Reset Password**: troque o link do modelo por
   `<a href="{{ .RedirectTo }}?token={{ .TokenHash }}">Definir uma nova palavra-passe</a>`.
3. **Authentication → Sign In / Providers → Email**: confirme que a validade do link (Email OTP Expiration) é `3600` segundos (1 hora, regra 1).

O envio de emails do Supabase tem um limite baixo de mensagens por hora. Para produção, configure um SMTP próprio (Resend), o mesmo que o envio de contacto vai usar.

## 5. Supabase: convites (ADR-0017)

1. Em **Project Settings → API Keys**, copie a chave **service_role** (ou "secret"). Ponha-a **só** em `SUPABASE_SERVICE_ROLE_KEY`, no `apps/api/.env` e nas variáveis do Render. Nunca a ponha no chat, no Git nem no Vercel.
2. **Authentication → URL Configuration → Redirect URLs**: acrescente `https://nfcproject-zeta.vercel.app/convite`.
3. **Authentication → Emails → Invite user**: troque o link do modelo por
   `<a href="{{ .RedirectTo }}?token={{ .TokenHash }}">Aceitar o convite</a>`.

## 6. Envio de contacto por email (ADR-0019)

1. Aplique `supabase/migrations/0004_contact_shares_sender.sql` no SQL Editor.
2. Crie uma conta em resend.com. Em **API Keys**, crie uma chave e ponha-a em `RESEND_API_KEY`, no `apps/api/.env` e no Render.
3. Para testes, o remetente por defeito (`onboarding@resend.dev`) só entrega no email da conta Resend. Para produção:
   - verifique um domínio no Resend (SPF, DKIM e DMARC);
   - defina `EMAIL_FROM`, por exemplo `NFC Business <contacto@o-seu-dominio>`.

## 7. Migrações pendentes e o espelho de `app.users` (ADR-0027, fase A)

**Atalho:** `supabase/aplicar-pendentes.sql` junta, por ordem, as catorze migrações que faltam aplicar
(`0001` corrigida e `0005` a `0017`; as `0002` a `0004` já estão em produção e por isso não entram). Abra o SQL
Editor, cole o ficheiro inteiro e carregue em Run; depois siga do ponto 2. Todas são idempotentes — aplicar
duas vezes não faz diferença. Testado a 2026-12-04 contra um cluster com o estado da produção (a `0001` antiga
mais a `0002` a `0004`), a 2026-12-15 contra o PostgreSQL do stack local, e a 2026-12-16 com as 0014 a 0017,
outra vez contra um cluster com o estado da produção.

**O ficheiro não corre numa base de dados vazia**, de propósito: salta as `0002` a `0004`, por isso num cluster
limpo pára logo com `relation "app.audit_logs" does not exist`. Para o ensaiar fora da produção, aplique antes
as `0001` a `0004` de `supabase/migrations/`.

**A ordem entre a 0009 e a 0017 importa.** Todas elas reescrevem a lista fechada de ações do `audit_logs`
inteira, por isso aplicar uma delas **depois** de uma posterior remove as ações da posterior
(`company.kind_changed`, `company.services_changed`, as quatro de `inventory.*`, as duas de `card.unit_*`, as
duas de `access.*`, as duas de `card.redirect_*` e as duas de `redirect_domain.*`, as duas de `lead.*`, as
quatro de `domain.*`, e `invoice.issued`/`invoice.cancelled`/`payment.recorded`) e o registo dessas ações
passa a ser recusado pela base de dados. Correr este ficheiro inteiro, por ordem, repõe tudo; é por isso que
ele é o caminho recomendado.

**A 0011 tem de estar aplicada antes do deploy do código da T-BE-25.** Com o código novo e sem a migração,
`app.company_services` não existe, a sessão fica sem serviços contratados e — porque a permissão efetiva é
papel ∩ serviços — o painel fica vazio para todos os clientes. Pela ordem certa (migração primeiro, deploy
depois) não há momento nenhum em que isso aconteça: a migração sozinha não muda comportamento nenhum, porque
contrata todos os serviços às organizações que já existem.

**A 0012 e a 0013 têm de estar aplicadas antes do deploy do código das T-BE-26 e T-BE-27**, pelo mesmo
motivo: sem as tabelas, os endpoints novos do inventário (`/api/card-lots`, `/api/card-units/*`,
`/api/card-assignments`, o passaporte do cartão) e dos acessos delegados (`/api/access-grants`) respondem
com erro. A 0012 não muda comportamento nenhum.

**As 0014 a 0017 têm de estar aplicadas antes do deploy do código das T-BE-29 a T-BE-32**, pelo mesmo
motivo das anteriores: sem as tabelas e as colunas, os endpoints novos (`/api/redirect-domains`, `/api/leads`,
`/api/custom-domains`, `/api/invoices`) e as vistas públicas com `mode` e `lead_form` respondem com erro.
**Nenhuma das quatro muda comportamento ao ser aplicada:** os cartões nascem em modo `profile` (que é o que
todos fazem hoje), a lista de domínios de destino começa vazia, e os serviços `leads` e `custom_domain`
nascem **não** contratados — ninguém passa a ter o que não pediu.

**A 0013 muda comportamento, e é a única desta série que muda.** Depois de aplicada, uma sessão de
`platform_admin` deixa de ler `app.profiles` e `app.contact_shares` de qualquer organização (ADR-0036). O
efeito visível é um só e é o pretendido: no painel de estatísticas do operador, o nome do perfil de cada
cartão passa a vir vazio; os cartões e os números continuam todos lá. Os dados de operação — cartões,
estatísticas, auditoria, organizações e contratos — não mudam. **Para reverter**, basta devolver às políticas
`profiles_rw` e `contact_shares_rw` a forma antiga (`current_setting('app.is_platform_admin', true) = 'true'
or company_id = current_setting('app.company_id', true)`), que está escrita no ADR-0036; as tabelas e a
função podem ficar onde estão.

Uma a uma, se preferir:

1. No SQL Editor, aplique `supabase/migrations/0005_audit_mfa_reset.sql` (sem ela a reposição do MFA fica
   sem registo de auditoria) e depois `0006_espelho_de_users.sql`. A 0006 não muda comportamento
   nenhum: alinha a tabela `app.users` com o papel e a empresa que estão no Supabase Auth. Reaplique
   também a `0001_foundation.sql`, que foi corrigida (idempotente, e as políticas já nascem restritas ao
   `app_backend` em vez de serem corrigidas pela 0002).
2. **Leia o relatório** que aparece no fim. Cada linha é uma conta que precisa de uma decisão sua:
   - *sem papel* ou *papel desconhecido*: essa conta não consegue iniciar sessão. Ou lhe atribui um
     papel, ou apaga-a.
   - *empresa do app_metadata não existe*: a conta ficou sem empresa. Associe-a à empresa certa.
   - *papel que precisa de empresa, mas a conta não tem nenhuma*: idem.
3. Vazio é o ideal: significa que todas as contas que conseguem entrar estão espelhadas.

Antes de mudar alguma coisa nas migrações, corra `scripts/test-migrations.sh`: aplica todas a um
PostgreSQL limpo e descartável, duas vezes, e verifica a regra 3 (RLS em todas as tabelas, políticas só
para o `app_backend`, `app_backend` sem BYPASSRLS). O CI faz o mesmo no job `migrations`.

## 8. Domínio próprio de um cliente (ADR-0039)

Um domínio próprio é uma **porta adicional**: `cartao.exemplo.co.mz` serve a mesma página pública do mesmo
perfil. O endereço gravado no chip não muda, nenhum token muda e nenhum cartão em circulação é afetado
(ADR-0026).

A plataforma trata do registo e da prova de posse; o passo que falta é no alojamento, e é manual:

1. **O cliente regista o domínio no painel** (`/painel/dominios`, permissão `domains.manage`, só com o
   serviço `custom_domain` contratado). O painel mostra-lhe o registo a publicar:
   `_nfc-business.<domínio>` IN TXT `<segredo>`.
2. **O cliente publica o TXT** no DNS dele e carrega em «Verificar». A plataforma lê o TXT e compara com o
   segredo; só então o domínio fica `verified`. A verificação está limitada a 10 por hora por organização.
3. **O cliente aponta o domínio ao alojamento**, com o registo que o Vercel ou o Cloudflare Pages indicar
   (`CNAME` para um subdomínio; `A`/`ALIAS` para um domínio de raiz).
4. **No projeto do alojamento, acrescente o domínio** (no Vercel: Settings → Domains → Add) e espere pela
   emissão do certificado. **Sem este passo o domínio não serve nada**, por mais `verified` que esteja na
   base de dados: quem responde ao pedido é o alojamento, não a plataforma.
5. **Confirme**: abrir `https://<domínio>/` tem de mostrar a página pública do perfil (é o
   `GET /api/public/hosts/<domínio>` que a resolve), e `https://<domínio>/api/health` tem de responder
   `{"status":"ok"}` — se não responder, o rewrite de `/api/*` não está a valer nesse domínio.

Duas coisas a ter em conta:

- **A ordem certa é esta.** Acrescentar o domínio ao alojamento antes de ele estar `verified` deixa-o a
  responder a página do painel, não a do perfil.
- **Um domínio verificado que deixe de apontar para o alojamento continua `verified`** na base de dados: a
  reverificação periódica automática ainda não existe (registada em `PROJECT_STATE.md`). Se um cliente sair,
  remova o domínio no painel **e** no projeto do alojamento.

## 9. Verificar a borda depois de cada deploy (ADR-0025)

```sh
scripts/check-production.sh
```

Faz 26 verificações contra o ambiente publicado, só com pedidos de leitura: cabeçalhos de segurança
(regra 9) **pelos dois caminhos** — pelo Vercel e diretamente no Render —, CORS fechado, redireção de
`http://`, resposta neutra da página pública com `noindex` (regra 4), ausência de stack traces, 401 nos
endpoints do painel sem sessão, `TRACE` recusado e o limite de 100 KB no corpo (regra 7). Sai com 1 se
alguma falhar.

Com `--rate-limits` acrescenta os testes que disparam o 429 de propósito — podem gerar alertas de picos
(regra 11), por isso use-os em staging ou quando estiver à espera do alerta.

Porque é que verifica os dois caminhos: os cabeçalhos do `vercel.json` **substituem** os do backend nas
respostas que passam pelo edge, e o serviço do Render também é público. Os dois conjuntos têm de ser
seguros por si sós. Pela mesma razão, o IP do cliente não é uma identidade de confiança no caminho
direto: ver o ADR-0025 antes de criar qualquer limite novo por IP.

## Antes de publicar: correr o stack em Docker

Desde o ADR-0029 há uma forma de experimentar a plataforma inteira em local, **com login**, antes de
tocar na produção:

```sh
scripts/docker-local.sh      # http://127.0.0.1:8080
```

Levanta PostgreSQL, Supabase Auth (GoTrue) a sério, o backend e o frontend com a CSP de produção, e no
fim corre 11 verificações. Vale a pena fazer isto antes de um deploy: apanha o que os testes não apanham
(a CSP a bloquear algo, um caminho de asset errado, o `index.html` em modo SPA, uma variável de ambiente
em falta). Ver [docker.md](docker.md).

## As imagens Docker como alternativa ao build no painel

`docker/api.Dockerfile` e `docker/web.Dockerfile` produzem o mesmo artefacto em qualquer máquina e no CI
(job *Imagens Docker*). A imagem do backend traz a versão do Node, o comando de arranque, o `HEALTHCHECK`
e `NODE_ENV=production`, o que elimina o `buildCommand` e o `startCommand` escritos à mão no painel.

**O deploy atual continua a ser o descrito acima** (Render com `render.yaml`, Vercel com `vercel.json`):
trocar o caminho do deploy é uma decisão à parte e não se faz no mesmo passo que a mudança do ambiente
local — se algo quebrar, não se sabe qual dos dois foi. Quando se trocar, no Render é
*New → Web Service → Docker* com `dockerfilePath: docker/api.Dockerfile`, e as mesmas variáveis de
ambiente do `render.yaml` (menos `NODE_VERSION`, que passa a vir da imagem).

## Notas

- As chaves do Supabase ficam só nos painéis do Render e do Vercel (e no `.env` local), nunca no repositório.
- A chave **service_role** só existe no Render e no `.env` local, e só o `SupabaseAdminService` a usa (exceção isolada à regra 3, ADR-0017).
- O backend é empacotado num único ficheiro (`apps/api/dist/server.cjs`) por esbuild (ver ADR-0012), por isso o
  arranque no Render é só `node apps/api/dist/server.cjs`.
- O plano gratuito do Render adormece o serviço quando está sem uso; o primeiro pedido depois disso é mais lento.

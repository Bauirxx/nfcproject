# Desenvolvimento local

Há **três modos**, e servem para coisas diferentes. Nenhum deles precisa de segredos nem toca na produção.

| | API simulada | Backend real | **Docker** |
|---|---|---|---|
| Comando | `pnpm dev` | `scripts/dev-local.sh` + `API_MOCKING=false pnpm dev` | `scripts/docker-local.sh` |
| Painel, com login | sim, simulado | **não** | **sim, a sério** |
| Página pública, VCF, QR Code | sim (simulados) | sim, a sério | sim, a sério |
| Base de dados | nenhuma | PostgreSQL 17 local, com a RLS ligada | idem, num contentor |
| Autenticação | MSW | nenhuma | **Supabase Auth (GoTrue) a sério** |
| Uploads de imagens | simulados | 503 | **sim**, em disco (ou no Storage real) |
| Envio por email | simulado | 503 | **sim**, em ficheiro (ou pelo Resend) |
| Dados | semeados | nenhuns | **nenhuns**: começa vazio, como em produção |
| Precisa de | nada | PostgreSQL 17 instalado | Docker |
| Arranque | segundos | segundos | 3–5 min a primeira vez |

**Qual usar:**

- a trabalhar **no frontend** → API simulada (modo 1): é rápida, tem dados semeados e não precisa de nada;
- a **usar o sistema a sério** com os seus próprios dados → Docker (modo 3);
- a trabalhar **na página pública ou no VCF** → backend real (modo 2), que é leve e serve isso;
- a trabalhar **no painel contra o backend**, a verificar permissões, isolamento entre empresas, MFA ou
  convites, ou **antes de um deploy** → Docker (modo 3), que é a plataforma inteira ([docker.md](docker.md)).

## 1. API simulada: o painel completo

```sh
pnpm dev     # http://127.0.0.1:5173
```

É o modo desenhado para trabalhar no frontend (ADR-0009). O MSW responde a `/api/*` dentro do browser, com
dados semeados, e traz contas de demonstração para cada papel — estão em
[chaves-de-demonstracao.md](chaves-de-demonstracao.md). Para entrar como administrador é preciso adicionar a
chave TOTP a uma aplicação de autenticação; o `company_editor` e o `profile_owner` não têm MFA e entram só
com a palavra-passe.

Tudo o que está nessas contas é fictício (domínios `.test`) e só existe no browser.

## 2. Backend real: a página pública contra PostgreSQL

```sh
scripts/dev-local.sh              # base de dados + API em http://127.0.0.1:3000
API_MOCKING=false pnpm dev        # noutro terminal; o Vite passa /api para a API
```

O script cria um PostgreSQL local em `.dev/postgres` (fora do git), aplica todas as migrações, semeia uma
empresa com um perfil e dois cartões, compila a API e arranca-a. A ligação é com o papel `app_backend`,
como em produção: é esse papel que a RLS filtra.

O que dá para ver:

| Endereço | O que mostra |
|---|---|
| http://127.0.0.1:5173/c/DemoCartaoLocal0000001 | a página pública, como um visitante a vê |
| http://127.0.0.1:5173/c/DemoCartaoBloqueado001 | um cartão bloqueado: a mesma página neutra, com 404 (regra 4) |
| http://127.0.0.1:3000/api/public/cards/DemoCartaoLocal0000001/contact.vcf | o VCF gerado no servidor |

O perfil semeado tem um contacto marcado como privado (`privado@exemplo.test`). Ele **não** aparece na
página nem no VCF: é a vista `public_profiles` a filtrar, e é uma forma rápida de confirmar a regra 4.

Outros comandos:

```sh
scripts/dev-local.sh --recriar    # deita fora a base de dados local e recomeça
scripts/dev-local.sh --parar      # pára a base de dados (os dados ficam)
```

### Porque é que o login não funciona neste modo

A autenticação é feita pelo Supabase Auth, do lado do servidor (regra 1), e este modo não traz nenhum: o
`dev-local.sh` levanta só o PostgreSQL. Sem Auth não há sessão, e sem sessão não há painel.

Para o painel: o modo 1 (simulado) ou o **modo 3, em Docker**, que levanta o Supabase Auth a sério e onde
o login funciona — ver [docker.md](docker.md).

### `PUBLIC_APP_URL` tem de ser `127.0.0.1`, não `localhost`

O Vite serve em `127.0.0.1` (`vite.config.ts`), por isso é essa a origem que o browser põe no cabeçalho
`Origin`. O `CsrfGuard` compara o `Origin` com o `PUBLIC_APP_URL` (regra 7): com `localhost` configurado,
**todos** os POST são recusados com `origin_invalid` — incluindo os eventos de estatísticas, que falham em
silêncio para o visitante. O `.env.example` já diz `127.0.0.1`.

## 3. Docker: a plataforma inteira, com login

```sh
scripts/docker-local.sh           # http://127.0.0.1:8080
```

Levanta PostgreSQL, **Supabase Auth (GoTrue) a sério**, o backend e o frontend com a CSP de produção. É o
único modo onde se entra no painel contra o backend real: login, MFA, convites, RBAC e isolamento entre
empresas, tudo com a RLS a filtrar como em produção.

**Não semeia dados** (ADR-0031): da primeira vez pergunta o email e a palavra-passe do primeiro
administrador, e o resto cria-se na aplicação — a empresa, os convites, os perfis e os cartões. É a
plataforma como ela é no primeiro dia.

Os uploads e o email funcionam com os substitutos locais (ADR-0030), ou com o Supabase Storage e o Resend
verdadeiros se as chaves estiverem em `.docker/env`. As imagens (`docker/api.Dockerfile` e
`docker/web.Dockerfile`) são também o artefacto de deploy. Tudo em [docker.md](docker.md).

## 4. Testes

```sh
pnpm check                           # typecheck, lint e 593 testes unitários
scripts/test-migrations.sh           # migrações numa base de dados limpa
scripts/test-integration.sh          # 45 testes de integração (RLS, isolamento entre empresas)
pnpm --filter @nfc-business/web test:e2e   # 54 execuções, com a CSP de produção
```

Nenhum destes precisa de `.env`, de segredos nem de rede. Ver [ci.md](ci.md), secção 7.

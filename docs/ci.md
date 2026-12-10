# CI de segurança: operação

Decisão e justificação no [ADR-0020](adr/0020-ci-de-seguranca.md). O workflow é `.github/workflows/ci.yml` e os resultados aparecem no separador **Actions** do GitHub.

## 1. Configuração única no GitHub e no Render (dono do repositório)

1. **Proteger a `main`.** No GitHub, em **Settings > Branches**, crie uma regra para `main`:
   - ative «Require status checks to pass»;
   - marque os jobs do CI: *Segredos (gitleaks)*, *Tipos, lint, testes e builds*, *Ponta a ponta (Playwright)*, *Base de dados (migrações e testes de integração)*, *Vulnerabilidades em dependências*, *Análise estática (Semgrep)*, *Imagens Docker* e *SBOM (syft)*.
2. **Correções de segurança.** Em **Settings > Advanced Security**, ative *Dependabot alerts* e *Dependabot security updates*.
3. **Bloquear o deploy do backend com o CI vermelho.** No Render, no serviço do backend, vá a **Settings > Build & Deploy > Auto-Deploy** e escolha **After CI Checks Pass**.
4. **Bloquear o deploy do frontend com o CI vermelho (opcional).** O Vercel não espera pelo CI por defeito. Pode limitá-lo à produção com **Settings > Git > Ignored Build Step**, ou ligar a produção só depois do CI.

## 2. Hook de pre-commit (cada máquina)

1. Instale o gitleaks 8.30.1 a partir das [releases oficiais](https://github.com/gitleaks/gitleaks/releases/tag/v8.30.1). Confirme o SHA-256 no `gitleaks_8.30.1_checksums.txt` e ponha o executável no PATH.
2. No repositório, corra uma vez:

   ```sh
   git config core.hooksPath scripts/hooks
   ```

3. A partir daí, cada commit é analisado. Sem o gitleaks no PATH, o commit é recusado.

## 3. Quando o CI falha

| Job | O que fazer |
|-----|-------------|
| **Segredos** | Se o segredo for real: **revogue-o primeiro** no fornecedor (Supabase, Resend, ...), depois retire-o do código. Apagar o commit não chega, porque o segredo já saiu. Se for um dado fictício de teste: acrescente `// gitleaks:allow (razão)` na linha. |
| **Vulnerabilidades** | Atualize a dependência direta, ou use `overrides` em `pnpm-workspace.yaml`, sempre com uma versão com 7 ou mais dias. Prazos (regra 10): CISA KEV ou crítica exposta em 72 horas, alta em 14 dias, média em 30 dias. Se não houver correção, registe a exceção com prazo num ADR. |
| **Semgrep** | Corrija o código. Só quando for comprovadamente um falso positivo: `// nosemgrep: <regra> (razão)`. |
| **Tipos, lint, testes** | Como em local: `pnpm typecheck`, `pnpm lint` e `pnpm test`. |

## 4. Reproduzir em local

```sh
pnpm install --frozen-lockfile && pnpm typecheck && pnpm lint && pnpm test
scripts/test-migrations.sh        # migrações numa base de dados limpa
scripts/test-integration.sh       # RLS e isolamento entre empresas (secção 7)
pnpm --filter @nfc-business/web test:e2e
pnpm audit
gitleaks git --redact .
osv-scanner scan source --lockfile pnpm-lock.yaml
semgrep scan --metrics=off --config p/default --config p/typescript --config p/react \
  --config p/nodejsscan --config p/owasp-top-ten --config p/github-actions --config .semgrep/
```

## 5. Atualizar as ferramentas fixadas

As Actions são atualizadas pelo Dependabot, que muda o hash e o comentário da versão.

O gitleaks, o osv-scanner, o syft e a imagem do Semgrep atualizam-se à mão no topo do workflow, com versões de 7 ou mais dias:

| Ferramenta | O que mudar |
|------------|-------------|
| gitleaks | `*_VERSION` e `*_SHA256`, tirado do ficheiro de checksums da release |
| osv-scanner | `*_VERSION` e `*_SHA256`, tirado do ficheiro de checksums da release |
| syft | `syft-version` |
| Semgrep | o digest da imagem, tirado do Docker Hub |

## 6. Ainda por fazer

- **OWASP ZAP:** precisa de um ambiente de staging.
- **Um caso de integração:** a ida e volta por HTTPS ao Supabase Storage (`uploads.integration.test.ts`, segundo bloco) precisa da chave service_role — ver a secção 7.
- **Aprovação manual para produção:** precisa de um environment do GitHub com revisores, quando os deploys passarem pelo Actions.

## 7. Testes de integração contra a base de dados

Decisão e alternativas no [ADR-0028](adr/0028-testes-de-integracao-sem-supabase.md).

Os sete ficheiros `apps/api/src/**/*.integration.test.ts` só correm com `DB_INTEGRATION=1`; sem essa variável
são ignorados (`describe.runIf`), por isso o `pnpm test` normal não os vê. Testam o que não se consegue testar
sem base de dados: a RLS por empresa (regra 3) e o isolamento entre empresas (regra 2).

### Sem Supabase, em qualquer máquina (45 dos 46 testes)

```sh
scripts/test-integration.sh
```

Levanta um cluster PostgreSQL 17 temporário, aplica as migrações, corre os sete ficheiros e apaga tudo.
Não precisa de `.env`, de segredos nem de rede. Precisa do PostgreSQL 17 instalado (`brew install postgresql@17`
no macOS); o servidor do Homebrew é keg-only e o script procura-o sozinho.

Cobre: `database` (RLS, papel `app_backend`, `audit_logs` append-only, vista `public_cards`), `isolation`
(as oito tabelas por empresa, membros, empresas, uploads), `cards`, `profiles`, `contact-sending`, `panel` e a
máquina de estados dos `uploads`. É o **critério de saída da fase 2** do CLAUDE.md, e corre no job
*Base de dados* do CI em cada push.

Duas capacidades que o `app_backend` não tem — e não deve ter — vêm por um canal só dos testes
(`apps/api/src/test/integration.ts`):

| Capacidade | Com Supabase | No cluster local |
|------------|--------------|------------------|
| Criar linhas em `auth.users` (a chave estrangeira de `app.users`) | chave `service_role` | `TEST_ADMIN_DATABASE_URL`, ligação com o superutilizador definida pelo script |
| Guardar ficheiros | Supabase Storage | `fakeStorage()`, em memória |

A aplicação não ganha privilégios: o `DatabaseService` liga-se sempre como `app_backend`, e o script recusa
arrancar se a ligação dos testes não for com esse papel. A ligação é em claro porque é para 127.0.0.1 e fora de
produção; ver `sslOptions` em `apps/api/src/database/database.service.ts`.

**Nunca definir `TEST_ADMIN_DATABASE_URL` em produção.** Está fora do `envSchema` — a aplicação não a lê —, mas
é uma ligação privilegiada para quem a tiver.

### O caso que precisa do Supabase (o 46.º)

O segundo bloco de `uploads.integration.test.ts` publica uma imagem, busca-a pelo endereço público por HTTPS e
confirma que é a versão processada. Um Storage em memória não pode provar nada sobre o Storage do Supabase.
Com o `apps/api/.env` preenchido (`DATABASE_URL` e `SUPABASE_SERVICE_ROLE_KEY`):

```sh
DB_INTEGRATION=1 pnpm --filter @nfc-business/api test
```

Isto corre os sete ficheiros contra a base de dados do `.env`, e o `testAccounts()` passa a criar as contas no
Supabase Auth em vez do cluster local. Criam e apagam dados de teste (`co_it_*`, `co_itc_*`, `co_itp_*`,
`co_its_*`, `co_iso_*`) e uma imagem no bucket público; um teste interrompido a meio pode deixar lixo.

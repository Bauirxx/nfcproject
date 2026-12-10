# ADR-0028 — Testes de integração contra um PostgreSQL local, sem Supabase

- Estado: aceite
- Data: 2026-12-04
- Requisitos: CLAUDE.md regras 2 e 3; critério de saída da fase 2 («os testes de isolamento entre empresas passam»); tarefa T-BE-16
- Relacionado: ADR-0013 (ligação com `app_backend`), ADR-0017 (`service_role` isolada), ADR-0020 (CI de segurança)

## Contexto

Os testes que provam a regra 2 — a empresa A nunca vê recursos da empresa B — e a regra 3 — RLS ativa,
políticas só para `app_backend`, `audit_logs` append-only — não podem ser testes unitários: o que se está a
testar é o comportamento do PostgreSQL com as políticas aplicadas. Daí existirem sete ficheiros
`*.integration.test.ts` que só correm com `DB_INTEGRATION=1`.

O problema é que estavam fechados atrás do `DATABASE_URL` de um projeto Supabase real:

- **Nunca correram no CI.** O CI não tem (nem deve ter) credenciais de uma base de dados real, por isso o
  critério de saída da fase 2 não era verificado por nenhuma máquina — era uma afirmação baseada em
  execuções manuais numa máquina só.
- **Nem correm em qualquer máquina.** Ao retomar o trabalho noutro computador, sem o `.env`, 45 testes
  ficavam de fora e o isolamento entre empresas deixava de ser verificável até alguém pôr as credenciais
  no sítio. Ficou assim semanas.
- **Testar contra a base de dados de produção é mau.** Os testes criam e apagam empresas de teste. Correm
  em transações ou com limpeza no fim, mas um teste interrompido a meio deixa lixo numa base de dados a
  sério.

Nada disto é um problema de um teste em particular: é o acoplamento entre «testar a RLS» e «ter um projeto
Supabase».

## Decisão

Separar as duas coisas. **Os sete ficheiros passam a correr contra um cluster PostgreSQL temporário
local**, criado, migrado, usado e apagado por `scripts/test-integration.sh`. É o mesmo cluster descartável
que `scripts/test-migrations.sh` já usava, agora numa biblioteca partilhada
(`scripts/lib/postgres-temporario.sh`), com o substituto mínimo do Supabase (schema `auth`, `storage.buckets`
e os papéis `anon`/`authenticated`/`service_role`) e as migrações de `supabase/migrations/` aplicadas por ordem.

A ligação dos testes é com o papel **`app_backend`**, nunca com o superutilizador — o script verifica o
`current_user` antes de arrancar e falha se não for. Um teste de RLS a correr como superutilizador passaria
sem provar nada, e é um erro fácil de cometer com um cluster que se cria na hora.

O job «Base de dados» do CI, que já levantava um `postgres:17-alpine` fixado por digest para as migrações,
passa a correr também estes testes contra o mesmo serviço (`--url`). O critério de saída da fase 2 passa a
ser verificado em cada push.

### O canal administrativo dos testes

Cinco dos sete ficheiros só precisavam de PostgreSQL. Os outros dois pareciam precisar do Supabase, mas ao
olhar de perto o que lhes faltava eram **duas capacidades que o `app_backend` não tem — e não deve ter**:

1. **Criar linhas em `auth.users`**, porque `app.users.id` tem uma chave estrangeira para lá. O
   `isolation.integration.test.ts` chamava o Supabase Auth só para isto; o `SupabaseAdminService` já estava
   lá como duplo (`vi.fn`). Há até um teste que confirma que o `app_backend` **não** alcança o schema `auth`.
2. **Guardar ficheiros**, no `uploads.integration.test.ts`.

Contra o Supabase, as duas são a chave `service_role` (ADR-0017). Localmente, a primeira passa a ser uma
**segunda ligação, com o superutilizador, que só os testes recebem** (`TEST_ADMIN_DATABASE_URL`, definida
pelo script); a segunda, um Storage em memória. As duas estão atrás de uma interface em
`apps/api/src/test/integration.ts`, e `testAccounts()` escolhe o canal: havendo `service_role`, é contra o
Supabase que testa. **A aplicação não ganha privilégios em nenhum dos casos** — o `DatabaseService` continua
a ligar-se como `app_backend` pelo `DATABASE_URL`.

### O que fica genuinamente de fora

Um caso, e um só: **que o Supabase Storage guarda o objeto publicado e o serve por HTTPS**. O
`uploads.integration.test.ts` ficou com dois blocos — a máquina de estados e o processamento, que correm
sempre com o Storage em memória, e a ida e volta por HTTPS, que corre só com `service_role`. O bloco local
afirma sobre os **bytes reais que o sharp produziu** (WebP, 512 px, sem o EXIF que a imagem de origem
levava) e sobre a quarentena ter sido escrita e limpa, o que o teste antigo não verificava.

Isto é uma fronteira honesta: um Storage em memória não pode provar nada sobre o Storage do Supabase, e
nenhum dos dois blocos finge o contrário.

### Consequência no código: TLS

Um cluster local não tem TLS, e não poderia ter um certificado para `localhost` assinado pela CA do
Supabase. O `DatabaseService` exigia sempre `ssl: { rejectUnauthorized: true, ca: loadSupabaseCa() }`.
Passou a decidir em `sslOptions(databaseUrl, nodeEnv)`, com **duas condições que têm de se verificar ao
mesmo tempo** para ligar em claro:

1. o anfitrião é o próprio computador (`localhost`, `127.0.0.1`, `::1` — não um nome que *contenha*
   `localhost`), e
2. `NODE_ENV` não é `production`.

Um `DATABASE_URL` remoto nunca liga em claro, e em produção nem o loopback o faz. A verificação da cadeia
continua a nunca ser desligada: não há `rejectUnauthorized: false` em sítio nenhum. Quatro testes unitários
em `database.service.test.ts` fixam as quatro combinações.

## Alternativas consideradas

- **Dar ao CI as credenciais de um projeto Supabase de testes.** Era a alternativa óbvia e é o que muitos
  projetos fazem. Rejeitada por três razões: põe um segredo de base de dados nos GitHub Secrets, onde
  qualquer workflow comprometido o alcança (regra 10); torna o CI dependente da disponibilidade de um
  serviço externo; e implica manter e pagar um projeto a mais. O que estes cinco ficheiros testam é
  PostgreSQL, não Supabase — a dependência era acidental.
- **Gerar uma CA e um certificado para o cluster local**, para não mexer no `sslOptions`. Funciona, mas
  acrescenta geração de certificados e um caminho de ficheiro a cada execução, para proteger tráfego que
  não sai da máquina. Mais peças móveis a troco de nada.
- **`ssl: false` sempre que `NODE_ENV !== 'production'`.** Mais simples, e errado: em desenvolvimento liga-se
  ao Supabase a sério, e essa ligação passa pela Internet.
- **Testcontainers.** Mais limpo em abstrato, mas exige Docker na máquina de quem desenvolve e acrescenta
  uma dependência de peso; o `initdb` + `pg_ctl` que já existia resolve o mesmo em 30 linhas de shell.
- **Dar ao `app_backend` privilégios sobre `auth.users` para o teste poder criar contas.** Resolvia o
  problema e destruía o que o teste existe para provar: há um teste explícito a confirmar que o
  `app_backend` não alcança o schema `auth`. O canal administrativo tinha de ser separado da ligação da
  aplicação, como a `service_role` já é.
- **Correr o Supabase local (`supabase start`).** Dava Auth e Storage a sério. Exige Docker e sobe uma
  dúzia de contentores para um teste de 2 segundos; e os cinco ficheiros que só querem PostgreSQL passariam
  a pagar esse arranque. Fica como opção se algum dia houver mais do que um caso a precisar de Storage.
- **Reescrever os testes de isolamento como unitários com um `pg` falso.** Testaria o código a pedir as
  coisas certas, não a base de dados a recusá-las — exatamente a parte que a regra 3 põe na base de dados.

## Consequências

- O critério de saída da fase 2 passa a ser verificado automaticamente: **45 dos 46 testes de integração**,
  incluindo os casos de isolamento entre empresas de todos os módulos (cartões, perfis, painel, auditoria,
  membros, empresas, uploads) e as oito tabelas que o `isolation` percorre à procura de fugas da RLS.
- `scripts/test-integration.sh` corre em qualquer máquina com PostgreSQL 17 instalado, sem segredos e sem
  `.env`. Retomar o trabalho noutro computador deixa de perder estes testes.
- Existe um caminho de código em que a ligação à base de dados é em claro. Está limitado ao loopback fora
  de produção e coberto por testes, mas é um caminho que antes não existia. Quem alterar `sslOptions` tem
  de manter as duas condições: relaxar qualquer uma delas abre uma ligação em claro a sério.
- `scripts/test-migrations.sh` e `scripts/test-integration.sh` partilham o arranque do cluster. Uma
  alteração à biblioteca afeta os dois; os dois correm no mesmo job do CI, por isso quebra-se em conjunto.
- O caso de isolamento da reposição do MFA (T-BE-12), escrito a 2026-11-20 e nunca executado, **passou a
  correr**: era um dos que esperavam pelo `.env`.
- Existe uma variável de ambiente, `TEST_ADMIN_DATABASE_URL`, que dá uma ligação privilegiada a quem a
  definir. Está fora do `envSchema` (a aplicação não a lê), é definida só pelo script e nunca deve aparecer
  em produção. É o mesmo risco que a `service_role` já tinha, com a mesma mitigação: não está no código.
- Um teste a mais depende de um duplo. Se o `UploadsService` passar a usar outra função do
  `SupabaseAdminService`, o `fakeStorage` tem de acompanhar, senão o teste local passa a provar menos do que
  diz. É o preço de não ter Docker no circuito.
- O cluster local não tem `pg_cron`: a migração 0002 avisa e não agenda a anonimização. O teste «o
  `app_backend` não pode correr a anonimização» continua a valer (verifica a falta de privilégio, não o
  agendamento), mas o agendamento em si só se confirma no Supabase.

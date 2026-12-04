# ADR-0027 — Papel e empresa a partir de `app.users`: espelho primeiro, troca da fonte depois

- Estado: aceite (fase A feita; fase B planeada, não implementada)
- Data: 2026-12-04
- Requisitos: CLAUDE.md regras 2 e 3; tarefa T-BE-15
- Relacionado: ADR-0011 e ADR-0015 (sessão), ADR-0017 (service_role e convites), ADR-0023 (reposição do MFA)

## Contexto

Hoje o papel e a empresa da sessão vêm do `app_metadata` do Supabase Auth: o `mapSupabaseUser` lê-os do
utilizador que o Supabase devolve depois de validar o token. Isso cumpre a regra 2 na parte que importa
— **o papel e o `company_id` nunca vêm do cliente** —, porque o `app_metadata` só é escrito pelo
servidor e vem dentro de um token já validado.

A tabela `app.users` existe em paralelo, como espelho: é dela que saem as listas de membros e é nela que
o RLS por empresa se aplica. Haver duas cópias da mesma verdade traz dois problemas:

1. **Podem divergir.** Mudar o papel de um membro escreve no Supabase Auth e em `app.users`, e os dois
   não partilham transação: se a escrita no Supabase passar e a transação falhar depois, o papel que vale
   é o novo e a lista mostra o antigo. O convite já se protege disto (apaga a conta criada se o espelho
   falhar), a mudança de papel não tem como.
2. **O espelho pode estar incompleto.** As contas criadas antes de `app.users` existir — a conta
   `platform_admin` do dono, por exemplo — podem não ter lá linha nenhuma.

O ponto 2 é o que tornava perigoso trocar a fonte: se a autorização passasse a ler `app.users` e a
conta do dono não estivesse espelhada, ele ficava fora da sua própria plataforma no primeiro deploy, sem
forma de entrar para corrigir.

## Decisão

Fazer isto em duas fases, e **não** trocar a fonte na mesma alteração que prepara o terreno.

### Fase A (feita)

- **Migração `0006_espelho_de_users.sql`**: alinha `app.users` com o `app_metadata` — insere as contas
  que faltam e corrige as que divergem, sem tocar no `name` nem no `status` das linhas que já existem
  (são geridos pelo perfil e pelo convite). Um `company_id` que aponte para uma empresa inexistente fica
  a `null`, em vez de fazer a migração falhar na chave estrangeira.
- No fim, a migração **mostra um relatório** das contas que precisam de decisão humana: sem papel válido
  (não conseguem iniciar sessão, nem agora nem depois), com uma empresa que não existe, ou com um papel
  de empresa e nenhuma empresa. O relatório não se corrige sozinho de propósito: são casos em que só o
  dono sabe o que é correto.
- **`scripts/test-migrations.sh`**: aplica todas as migrações a um PostgreSQL 17 limpo e descartável,
  duas vezes, e verifica o resultado. Não havia teste nenhum às migrações.
- Nada no comportamento da aplicação muda nesta fase.

### Fase B (planeada)

Só depois de (a) o dono aplicar a 0006 e o relatório vir vazio ou resolvido, e (b) os 45 testes de
integração correrem contra o Supabase real. O desenho previsto:

1. Uma política de auto-leitura em `app.users`, para o backend poder ler a linha do utilizador antes de
   saber a que empresa pertence: `id = nullif(current_setting('app.user_id', true), '')::uuid`, com o
   `app.user_id` definido na transação a partir do `sub` do token já validado.
2. O papel e a empresa passam a sair dessa leitura; o `app_metadata` fica como espelho, para o RLS do
   Supabase Auth e para compatibilidade.
3. Uma conta sem linha em `app.users` **não** tem sessão (negar por defeito), com uma mensagem genérica.
4. Custo a medir: uma consulta por pedido autenticado, ou uma cache curta por token.

**Esta fase não se faz sem os testes de integração.** É o caminho de autenticação de toda a
plataforma; um erro aqui não dá 500, tranca o acesso.

## Alternativas consideradas

- **Trocar a fonte agora e corrigir depois se der problema.** O modo de falha é perder o acesso de
  administração à produção. Não há "corrigir depois" sem acesso.
- **Deixar como está.** O `app_metadata` cumpre a regra 2 e funciona. Mas mantém duas verdades, e a
  divergência silenciosa continua possível — foi por isso que a pendência ficou aberta.
- **Reconciliar no login** (o backend corrige o espelho a cada entrada). Resolve a divergência sem
  trocar a fonte, mas acrescenta uma escrita no caminho crítico do login por causa de um problema de
  consistência, e deixa o sistema com duas verdades para sempre. Se a fase B avançar, não é preciso.
- **Transação distribuída entre o Supabase Auth e o PostgreSQL.** Não existe. O que existe é ter uma só
  fonte da verdade, que é a fase B.

## Consequências

- **Um defeito real encontrado** ao montar o teste das migrações: a `0001_foundation.sql` **não era
  idempotente**. As políticas eram criadas com `create policy` sem `drop policy if exists`, e a segunda
  passagem falhava em `companies_read`. Ao recuperar de um restauro (`docs/backup.md`), a migração parava
  a meio.
- **Uma melhoria, que não era um defeito em produção.** As políticas da 0001 eram criadas sem cláusula
  `to`, o que em PostgreSQL significa `to public` — e uma política para `public` aplica-se também ao
  `anon` e ao `authenticated`. Passaram a dizer `to app_backend` explicitamente. **Não houve exposição:**
  a migração 0002 já as restringia, com `alter policy … to app_backend` nas suas primeiras linhas, e em
  produção as duas estão aplicadas. O que isto corrige é a 0001 depender da 0002 para ficar correta — o
  que importa num restauro parcial, ou se alguém aplicar só a 0001. Verificado a 2026-12-04 contra um
  cluster com a 0001 antiga: depois da 0002, nenhuma política ficava para `public`.
- O CI ganha o job `migrations` (~1 minuto), com a imagem `postgres:17-alpine` fixada por digest.
- O `app_backend` continua sem acesso ao schema `auth`: a 0006 corre como `postgres`/`service_role`, no
  SQL Editor.
- A Supabase avisa que o schema `auth` lhe pertence e pode mudar. As colunas que não são essenciais são
  lidas por `to_jsonb(u)->>'...'`, que devolve `null` se a coluna não existir, em vez de fazer a migração
  falhar; só `id`, `email` e `raw_app_meta_data` são usados diretamente.

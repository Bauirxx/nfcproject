# ADR-0027 — Papel e empresa a partir de `app.users`: espelho primeiro, troca da fonte depois

- Estado: aceite (fase A e fase B implementadas; o dono ainda tem de aplicar a 0006 e a 0007 em produção)
- Data: 2026-12-04 (fase A), 2026-12-09 (fase B)
- Requisitos: CLAUDE.md regras 2 e 3; tarefas T-BE-15 e T-BE-20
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

### Fase B (feita em 2026-12-09)

Depois de (a) a fase A estar aplicada em produção pelo dono — o que ainda não aconteceu a 2026-12-09 — e
(b) os 45 testes de integração correrem em qualquer máquina (T-BE-16, feito a 2026-12-04). O desenho:

1. **Política de auto-leitura em `app.users`** (migração 0007): `id = nullif(current_setting('app.user_id',
   true), '')::uuid`. SELECT-only, `to app_backend`. Soma-se à política `users_rw` existente (as políticas
   RLS são permissivas, logo a visibilidade final é a UNIÃO). O `app.user_id` é definido na transação pelo
   `DatabaseService` a partir do `sub` do token já validado pelo Supabase.
2. **O `SessionService.toSession` lê `app.users`** depois de o Supabase devolver a identidade: se houver
   linha, o papel, a empresa e o nome saem de lá (o `app_metadata` passou a ser o espelho). Sem linha,
   `toSession` devolve `null` — e todos os chamadores (`login`, `verify` do MFA, `confirm` do MFA e
   `account.updateAccount`) tratam isso como sessão negada.
3. **No login, a resposta é `invalid_credentials` genérico** — igual a uma palavra-passe errada —, e os
   cookies são apagados e a sessão revogada no Supabase. Os detalhes só aparecem na auditoria
   (`metadata.reason = 'no_mirror'`).
4. **Custo:** uma transação por pedido autenticado (a existente) com o `app.user_id` adicional, e uma
   leitura por linha em `app.users` por cada resolução de sessão. Não há cache por token: o pool do pg já
   dá a transação, e uma leitura por SELECT indexada pela chave primária é barata o suficiente.

**Ordem de deploy obrigatória, por causa da RLS:**

1. **Primeiro a migração 0007** (`supabase/aplicar-pendentes.sql` incluída). A política sozinha não muda
   comportamento nenhum — nada no sistema define `app.user_id` ainda.
2. **Só depois o código em produção.** Se o backend for deployado antes de a 0007 estar aplicada, a RLS de
   `users_rw` não devolve a linha (o `app.company_id` está vazio durante a resolução) e **todas as
   sessões são negadas**: login responde `invalid_credentials` apesar da palavra-passe estar certa. Em
   caso de erro, reverter o deploy ou aplicar a 0007 restaura o sistema.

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
- **Consequências da fase B (2026-12-09):**
  - Um bug subtil evitado: em divergências entre `app_metadata` e `app.users` (uma mudança de papel que
    escreveu num sítio e falhou no outro), o espelho ganha a partir daqui. Antes, qualquer uma podia
    ganhar sem aviso.
  - O `AuthIdentity` que o `mapSupabaseUser` devolve passou a ser uma fase intermédia: o `role` e o
    `companyId` dele são lidos para a auditoria do login falhado e para invalidar cedo os papéis
    desconhecidos, mas o que vai para a `SessionUser` é o da `app.users`.
  - **Testes:** `scripts/test-migrations.sh` ganhou uma secção que exercita a política nova (incluindo a
    mutação de controlo); `session.service.test.ts` cobre os três cenários novos (espelho divergente,
    sem espelho, papel inválido no espelho) e os `auth.controller.test.ts` / `mfa.controller.test.ts`
    cobrem o caminho de sessão negada por falta de espelho.
  - Fica **uma área em aberto para a fase 5**: se o Supabase dropar uma ligação a meio da resolução e o
    SessionService falhar a ler o espelho, a sessão é negada. Não há reconciliação silenciosa nem cache.
    É a escolha certa (pior é dar acesso com um papel errado ou cachear um papel caducado), mas convém
    saber: um picozinho de instabilidade do pool dá-se a ver como logins a falhar com
    `invalid_credentials`. O aviso vai para o logger como `warn` (`SessionService.readMirror`).

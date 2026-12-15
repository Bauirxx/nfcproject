-- NFC Business: migração 0013 (acesso delegado aos dados privados dos clientes, T-BE-27).
-- Aplicar no Supabase: SQL Editor -> colar -> Run (depois da 0012). Pode correr-se mais do que uma vez.
--
-- PORQUÊ:
--
-- Desde a migração 0001 que todas as políticas RLS das tabelas de cliente começam por
-- `current_setting('app.is_platform_admin', true) = 'true' or ...`. Isso dá ao operador da plataforma
-- acesso de leitura e escrita a **tudo** o que é de todos os clientes, ao nível da base de dados, sem
-- rasto nenhum. Hoje a matriz de permissões não lhe dá endpoints para o fazer — mas a proteção fica toda do
-- lado da aplicação, e o pedido de evolução é explícito: a administração global controla a prestação do
-- serviço, mas **não deve possuir acesso indiscriminado aos dados privados dos clientes**.
--
-- O QUE MUDA, E ONDE SE TRAÇA A LINHA:
--
-- Nem todos os dados de um cliente são privados no mesmo sentido, e fingir que são tornaria a plataforma
-- impossível de operar. A linha fica assim, e está no ADR-0036:
--
--   * **Dados privados** — `app.profiles` (contactos, biografia, fotografia) e `app.contact_shares`
--     (nome, email e telefone de terceiros que nunca usaram a plataforma). O operador deixa de lhes aceder
--     por ser operador: precisa de uma **delegação ativa** daquela organização.
--   * **Dados de operação** — `app.cards`, `app.analytics_events`, `app.audit_logs`, `app.companies`,
--     `app.company_services`. É o que foi vendido, se está a funcionar, quanto é usado e quem fez o quê.
--     Sem isto não há suporte, faturação nem prestação de contas. O operador continua a aceder.
--
-- Uma delegação tem âmbito (a organização), motivo escrito, validade e autor. Expira sozinha. Fica em
-- auditoria ao ser criada e ao ser revogada. É o contrário do acesso permanente e silencioso de hoje.
--
-- NÃO É DESTRUTIVA, MAS **MUDA COMPORTAMENTO** — é a primeira migração desta série que muda:
-- depois de aplicada, uma sessão de `platform_admin` deixa de ler `app.profiles` e `app.contact_shares` de
-- qualquer organização. Nenhum endpoint de hoje depende disso para o operador (a matriz de permissões não
-- lhe dá `profiles.view` nem `contact.send`), com uma exceção conhecida e tratada: o painel de estatísticas
-- do operador faz `left join app.profiles` para mostrar o nome do perfil de cada cartão. Depois desta
-- migração esse nome passa a vir vazio para o operador, e os cartões e os números continuam todos lá — que
-- é exatamente o comportamento pretendido. Está verificado nos dois lados.

-- ---------------------------------------------------------------------------
-- 1. Delegações
-- ---------------------------------------------------------------------------
create table if not exists app.access_grants (
  id           text primary key default ('ag_' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 10)),
  company_id   text not null references app.companies(id) on delete cascade,
  -- A quem é dado o acesso. Normalmente o próprio operador que o pede.
  grantee_id   uuid not null references app.users(id) on delete cascade,
  -- Emails desnormalizados, pelo mesmo motivo do número de série nas atribuições (ADR-0035): a organização
  -- tem de poder ver **quem** acedeu aos seus dados, e um `join app.users` não lhe serve — o operador não
  -- pertence à organização dela, por isso a RLS de `app.users` esconde-lhe a linha e a delegação
  -- desaparecia da lista. O facto que o cliente pode ver carrega o que ele pode ver.
  grantee_email     text not null,
  created_by_email  text,
  -- Motivo escrito, obrigatório: uma delegação sem motivo é um acesso permanente com outro nome.
  reason       text not null check (length(btrim(reason)) between 10 and 300),
  expires_at   timestamptz not null,
  revoked_at   timestamptz,
  created_by   uuid references app.users(id) on delete set null,
  created_at   timestamptz not null default now()
);
-- Instalações que já tenham a versão anterior desta tabela: acrescenta as colunas e preenche-as. Idempotente.
alter table app.access_grants add column if not exists grantee_email text;
alter table app.access_grants add column if not exists created_by_email text;
update app.access_grants g set grantee_email = u.email
  from app.users u where u.id = g.grantee_id and g.grantee_email is null;
update app.access_grants g set created_by_email = u.email
  from app.users u where u.id = g.created_by and g.created_by_email is null;
alter table app.access_grants alter column grantee_email set not null;

create index if not exists access_grants_company_idx on app.access_grants(company_id);
create index if not exists access_grants_grantee_idx on app.access_grants(grantee_id);

-- ---------------------------------------------------------------------------
-- 2. A função que as políticas passam a usar
-- ---------------------------------------------------------------------------
-- `stable` porque só lê; `security definer` **não**, de propósito: a função corre com os privilégios de quem
-- a chama e a própria tabela tem RLS, por isso a leitura passa pela política de leitura das delegações, que
-- deixa cada um ver as suas. `search_path` fixo para a função não depender do caminho do chamador.
create or replace function app.tem_delegacao(alvo text) returns boolean
language sql stable
set search_path = app, pg_catalog
as $$
  select exists (
    select 1 from app.access_grants g
     where g.company_id = alvo
       and g.grantee_id = nullif(current_setting('app.user_id', true), '')::uuid
       and g.revoked_at is null
       and g.expires_at > now()
  );
$$;

comment on function app.tem_delegacao(text) is
  'Verdadeiro se o utilizador da sessão tem uma delegação ativa sobre a organização (T-BE-27).';

-- ---------------------------------------------------------------------------
-- 3. RLS das próprias delegações
-- ---------------------------------------------------------------------------
alter table app.access_grants enable row level security;

-- Cada um vê as suas delegações; o operador vê todas (é ele que as concede e que presta contas por elas).
drop policy if exists access_grants_read on app.access_grants;
create policy access_grants_read on app.access_grants for select to app_backend
  using (
    current_setting('app.is_platform_admin', true) = 'true'
    or grantee_id = nullif(current_setting('app.user_id', true), '')::uuid
    or company_id = current_setting('app.company_id', true)
  );

-- Conceder e revogar é do operador. Um cliente não se concede acesso a si próprio nem o revoga ao operador
-- pela base de dados — a revogação a pedido do cliente passa pelo operador, que fica com o registo.
drop policy if exists access_grants_write on app.access_grants;
create policy access_grants_write on app.access_grants for all to app_backend
  using (current_setting('app.is_platform_admin', true) = 'true')
  with check (current_setting('app.is_platform_admin', true) = 'true');

-- ---------------------------------------------------------------------------
-- 4. As políticas dos dados privados deixam de bastar ao operador
-- ---------------------------------------------------------------------------
-- `app.profiles`: a própria organização, ou quem tem delegação ativa sobre ela.
drop policy if exists profiles_rw on app.profiles;
create policy profiles_rw on app.profiles for all to app_backend
  using (company_id = current_setting('app.company_id', true) or app.tem_delegacao(company_id))
  with check (company_id = current_setting('app.company_id', true) or app.tem_delegacao(company_id));

-- `app.contact_shares`: idem. São dados de terceiros que nunca usaram a plataforma (regra 5).
drop policy if exists contact_shares_rw on app.contact_shares;
create policy contact_shares_rw on app.contact_shares for all to app_backend
  using (company_id = current_setting('app.company_id', true) or app.tem_delegacao(company_id))
  with check (company_id = current_setting('app.company_id', true) or app.tem_delegacao(company_id));

-- As políticas de `app.cards`, `app.analytics_events`, `app.audit_logs`, `app.companies` e
-- `app.company_services` **não** mudam: são dados de operação (ver o cabeçalho e o ADR-0036).

-- ---------------------------------------------------------------------------
-- 5. Ações novas na lista fechada do `audit_logs` (regra 11)
-- ---------------------------------------------------------------------------
-- ATENÇÃO À ORDEM: cada migração reescreve a lista **inteira**. Aplicar sempre por ordem crescente.
alter table app.audit_logs drop constraint if exists audit_logs_action_check;
alter table app.audit_logs add constraint audit_logs_action_check check (action in (
  'auth.login', 'auth.login_failed', 'auth.logout', 'auth.mfa_enabled', 'auth.password_changed',
  'auth.sessions_revoked', 'company.created', 'company.updated', 'company.status_changed',
  'company.kind_changed', 'company.services_changed',
  'member.invited', 'member.role_changed', 'member.removed', 'member.mfa_reset',
  'card.created', 'card.updated', 'card.activated', 'card.deactivated', 'card.lost', 'card.blocked',
  'card.unit_linked', 'card.unit_unlinked',
  'inventory.lot_created', 'inventory.units_added', 'inventory.unit_assigned', 'inventory.unit_released',
  'access.granted', 'access.revoked',
  'profile.created', 'profile.updated', 'contact.sent'
));

-- ---------------------------------------------------------------------------
-- 6. Privilégios do app_backend
-- ---------------------------------------------------------------------------
grant select, insert, update, delete on app.access_grants to app_backend;
grant execute on function app.tem_delegacao(text) to app_backend;

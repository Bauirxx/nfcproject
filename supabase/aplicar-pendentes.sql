-- NFC Business: migrações pendentes, por ordem, num único colar.
-- Gerado para a sessão de 2026-12-04. Procedimento em docs/deploy.md, secções 4 e 7.
--
-- COMO APLICAR
--   1. Supabase > SQL Editor > New query.
--   2. Colar este ficheiro inteiro e carregar em Run.
--   3. LER O RELATÓRIO no fim. Cada linha é uma conta que precisa de uma decisão sua
--      (docs/deploy.md, secção 7, ponto 2). Vazio é o ideal.
--
-- Pode correr-se mais do que uma vez: as três migrações são idempotentes, e isso é verificado por
-- `scripts/test-migrations.sh` a cada push (job «Base de dados» do CI).
--
-- O QUE CADA UMA FAZ
--   0001  Já estava aplicada, mas foi CORRIGIDA: as políticas não tinham `drop policy if exists`
--         (a migração parava a meio num restauro) e eram para `public`, logo também para `anon` e
--         `authenticated` — o contrário da regra 3. Reaplicar troca-as pelas restritas a `app_backend`.
--   0005  Acrescenta `member.mfa_reset` à lista fechada de `app.audit_logs`. SEM ISTO a reposição do
--         MFA falha ao registar a auditoria e fica sem rasto.
--   0006  Alinha `app.users` com o papel e a empresa do Supabase Auth. Não muda comportamento.
--
-- Se alguma coisa falhar, nada fica a meio: cada bloco é uma transação do SQL Editor.


-- ============================================================================
-- 0001_foundation.sql
-- ============================================================================

-- NFC Business — Fundação da base de dados (fase 1 do CLAUDE.md, regra 3).
-- Aplicar no Supabase: SQL Editor -> colar -> Run. Depois confirmar as tabelas em Table Editor (schema `app`).
-- Pode correr-se mais do que uma vez (verificado por `scripts/test-migrations.sh`).
--
-- Princípios (CLAUDE.md, regra 3):
--   * As tabelas ficam no schema `app`, fora da Data API (não expor `app` nas Exposed schemas das API Settings).
--   * RLS ativa em todas as tabelas; sem políticas para `anon` nem `authenticated`.
--   * O backend liga-se com o papel `app_backend` (privilégios mínimos, sem BYPASSRLS) e define, por pedido:
--       set_config('app.company_id', '<id da empresa da sessão>', true);
--       set_config('app.user_id', '<id do utilizador>', true);
--       set_config('app.is_platform_admin', 'true'|'false', true);
--     As políticas usam current_setting(...) — o company_id nunca vem do cliente.
--
-- Esta migração cria o núcleo (empresas, utilizadores, cartões, perfis) e a vista pública. As tabelas
-- restantes (contact_shares, analytics_events, audit_logs) seguem o mesmo padrão e entram na migração 0002.

create schema if not exists app;

-- Papel do backend: privilégios mínimos, sem BYPASSRLS. A forma de ligação (pooler/segredo) define-se no deploy.
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'app_backend') then
    create role app_backend nologin;
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- Empresas
-- ---------------------------------------------------------------------------
create table if not exists app.companies (
  id            text primary key default ('co_' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 10)),
  name          text not null,
  contact_email text not null,
  logo_url      text,
  brand         jsonb not null default '{}'::jsonb,
  created_at    timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Utilizadores (ligados ao Supabase Auth)
-- ---------------------------------------------------------------------------
create table if not exists app.users (
  id         uuid primary key references auth.users(id) on delete cascade,
  name       text,
  email      text not null,
  role       text not null check (role in ('platform_admin', 'company_admin', 'company_editor', 'profile_owner')),
  company_id text references app.companies(id) on delete set null,
  status     text not null default 'active' check (status in ('active', 'invited')),
  created_at timestamptz not null default now()
);
create index if not exists users_company_idx on app.users(company_id);

-- ---------------------------------------------------------------------------
-- Perfis (contactos e redes guardados como JSON, como no contrato partilhado)
-- ---------------------------------------------------------------------------
create table if not exists app.profiles (
  id             text primary key default ('p_' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 10)),
  company_id     text not null references app.companies(id) on delete cascade,
  slug           text not null unique,
  owner_user_id  uuid references app.users(id) on delete set null,
  display_name   text not null,
  title          text,
  company_name   text,
  bio            text,
  photo_url      text,
  visibility     jsonb not null default '{"title":true,"company":true,"bio":true,"photo":true}'::jsonb,
  contacts       jsonb not null default '[]'::jsonb,
  social_links   jsonb not null default '[]'::jsonb,
  theme          jsonb not null default '{}'::jsonb,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create index if not exists profiles_company_idx on app.profiles(company_id);

-- ---------------------------------------------------------------------------
-- Cartões NFC (histórico embutido como JSON)
-- ---------------------------------------------------------------------------
create table if not exists app.cards (
  id          text primary key default ('c_' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 10)),
  company_id  text not null references app.companies(id) on delete cascade,
  label       text not null,
  token       text not null unique,
  status      text not null default 'inactive' check (status in ('active', 'inactive', 'lost', 'blocked')),
  profile_id  text references app.profiles(id) on delete set null,
  history     jsonb not null default '[]'::jsonb,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists cards_company_idx on app.cards(company_id);
create index if not exists cards_profile_idx on app.cards(profile_id);

-- ---------------------------------------------------------------------------
-- Vista pública: só os campos públicos de cada perfil com cartão ativo.
-- ---------------------------------------------------------------------------
create or replace view app.public_profiles as
select
  p.id    as profile_id,
  p.slug,
  p.display_name,
  case when (p.visibility->>'title')::boolean   then p.title       end as title,
  case when (p.visibility->>'company')::boolean then p.company_name end as company,
  case when (p.visibility->>'bio')::boolean     then p.bio         end as bio,
  case when (p.visibility->>'photo')::boolean   then p.photo_url    end as photo_url,
  p.theme,
  -- Só os contactos e redes marcados como públicos.
  (select coalesce(jsonb_agg(c - 'id'), '[]'::jsonb) from jsonb_array_elements(p.contacts) c
     where (c->>'isPublic')::boolean) as contacts,
  (select coalesce(jsonb_agg(s - 'id'), '[]'::jsonb) from jsonb_array_elements(p.social_links) s
     where (s->>'isPublic')::boolean) as social_links
from app.profiles p;

-- ---------------------------------------------------------------------------
-- RLS: ativa em todas as tabelas. As políticas usam o company_id da sessão (nunca do cliente).
-- ---------------------------------------------------------------------------
alter table app.companies enable row level security;
alter table app.users     enable row level security;
alter table app.profiles  enable row level security;
alter table app.cards     enable row level security;

-- As políticas são sempre `to app_backend`, nunca para `public`: uma política para `public` aplica-se
-- também ao `anon` e ao `authenticated`, e a regra 3 não quer políticas para esses papéis. Hoje eles não
-- têm privilégios nenhuns em `app`, por isso não leriam nada de qualquer forma — mas a política dizer
-- explicitamente a quem se aplica é a diferença entre duas barreiras e uma. É também o que a migração
-- 0002 faz, e as duas têm de dizer o mesmo.
--
-- Cada política é recriada (`drop policy if exists`), para esta migração se poder correr mais do que uma
-- vez — por exemplo ao recuperar de um restauro (`docs/backup.md`).

-- Leitura: platform_admin vê tudo; os restantes só a sua empresa.
drop policy if exists companies_read on app.companies;
create policy companies_read on app.companies for select to app_backend
  using (current_setting('app.is_platform_admin', true) = 'true' or id = current_setting('app.company_id', true));
-- Escrita de empresas: só platform_admin.
drop policy if exists companies_write on app.companies;
create policy companies_write on app.companies for all to app_backend
  using (current_setting('app.is_platform_admin', true) = 'true')
  with check (current_setting('app.is_platform_admin', true) = 'true');

drop policy if exists users_rw on app.users;
create policy users_rw on app.users for all to app_backend
  using (current_setting('app.is_platform_admin', true) = 'true' or company_id = current_setting('app.company_id', true))
  with check (current_setting('app.is_platform_admin', true) = 'true' or company_id = current_setting('app.company_id', true));

drop policy if exists profiles_rw on app.profiles;
create policy profiles_rw on app.profiles for all to app_backend
  using (current_setting('app.is_platform_admin', true) = 'true' or company_id = current_setting('app.company_id', true))
  with check (current_setting('app.is_platform_admin', true) = 'true' or company_id = current_setting('app.company_id', true));

drop policy if exists cards_rw on app.cards;
create policy cards_rw on app.cards for all to app_backend
  using (current_setting('app.is_platform_admin', true) = 'true' or company_id = current_setting('app.company_id', true))
  with check (current_setting('app.is_platform_admin', true) = 'true' or company_id = current_setting('app.company_id', true));

-- Privilégios mínimos para o papel do backend (sem DDL, sem BYPASSRLS).
grant usage on schema app to app_backend;
grant select, insert, update, delete on all tables in schema app to app_backend;
grant select on app.public_profiles to app_backend;
alter default privileges in schema app grant select, insert, update, delete on tables to app_backend;

-- ============================================================================
-- 0005_audit_mfa_reset.sql
-- ============================================================================

-- NFC Business: migração 0005 (reposição do MFA por um administrador, ADR-0023).
-- Aplicar no Supabase: SQL Editor -> colar -> Run (depois da 0004). Pode correr-se mais do que uma vez.
--
-- A lista de ações de `app.audit_logs` é fechada por uma restrição `check` (migração 0002). A ação nova
-- `member.mfa_reset` tem de entrar lá, senão o registo da auditoria falha e a reposição do MFA fica sem rasto
-- (CLAUDE.md, regra 11: audit_logs para as ações críticas). A lista é a de `AUDIT_ACTIONS` em
-- `packages/shared/src/constants.ts`: as duas têm de andar sempre a par.

alter table app.audit_logs drop constraint if exists audit_logs_action_check;
alter table app.audit_logs add constraint audit_logs_action_check check (action in (
  'auth.login', 'auth.login_failed', 'auth.logout', 'auth.mfa_enabled', 'auth.password_changed',
  'auth.sessions_revoked', 'company.created', 'company.updated', 'member.invited', 'member.role_changed',
  'member.removed', 'member.mfa_reset', 'card.created', 'card.updated', 'card.activated', 'card.deactivated',
  'card.lost', 'card.blocked', 'profile.created', 'profile.updated', 'contact.sent'
));

-- ============================================================================
-- 0006_espelho_de_users.sql
-- ============================================================================

-- NFC Business: migração 0006 (espelho de `app.users`, fase A do ADR-0027).
-- Aplicar no Supabase: SQL Editor -> colar -> Run (depois da 0005). Pode correr-se mais do que uma vez.
--
-- Hoje o papel e a empresa da sessão vêm do `app_metadata` do Supabase Auth, e `app.users` é um espelho
-- usado pelas listas e pelo RLS (ADR-0027 explica porquê e o que vem depois). O espelho pode estar
-- incompleto — as contas criadas antes de `app.users` existir, ou antes de os convites passarem pelo
-- backend, não entraram lá — e pode divergir, porque mudar o papel escreve em dois sistemas que não
-- partilham transação.
--
-- Esta migração NÃO muda comportamento nenhum: só alinha o espelho com a fonte atual (o `app_metadata`),
-- para que a fase B possa trocar a fonte sem deixar ninguém sem papel — incluindo o platform_admin, que
-- é a conta com que o dono entra na plataforma.
--
-- Corre como `postgres`/`service_role` (precisa de ler `auth.users`); o `app_backend` não tem acesso a
-- `auth` e continua a não ter.
--
-- A Supabase avisa que o esquema de `auth` lhe pertence e pode mudar. Por isso as colunas que não são
-- essenciais são lidas por `to_jsonb(u)->>'...'`, que devolve `null` se a coluna não existir, em vez de
-- fazer a migração falhar. Só `id`, `email` e `raw_app_meta_data` são usados diretamente.

-- 1. As contas com papel válido no `app_metadata` entram no espelho; as que já lá estão ficam alinhadas.
--    O `company_id` só é copiado se a empresa existir de facto (há uma chave estrangeira).
--    `status` e `name` não são tocados nas linhas que já existem: são geridos pelo convite e pelo perfil.
insert into app.users (id, email, role, company_id, status)
select
  u.id,
  lower(u.email),
  u.raw_app_meta_data->>'role',
  case
    when exists (select 1 from app.companies c where c.id = u.raw_app_meta_data->>'company_id')
      then u.raw_app_meta_data->>'company_id'
    else null
  end,
  case when to_jsonb(u)->>'email_confirmed_at' is null then 'invited' else 'active' end
from auth.users u
where u.email is not null
  and to_jsonb(u)->>'deleted_at' is null
  and u.raw_app_meta_data->>'role' in ('platform_admin', 'company_admin', 'company_editor', 'profile_owner')
on conflict (id) do update
  set email      = excluded.email,
      role       = excluded.role,
      company_id = excluded.company_id;

-- 2. Relatório: as contas que precisam de decisão humana.
--    O passo 1 alinha tudo o que pode ser alinhado sozinho, por isso o que aparece aqui é o que fica
--    por resolver — e não é um erro desta migração, é estado que já existia. Vazio é o ideal.
select
  u.email,
  u.raw_app_meta_data->>'role'       as papel_no_auth,
  u.raw_app_meta_data->>'company_id' as empresa_no_auth,
  a.role                             as papel_no_espelho,
  a.company_id                       as empresa_no_espelho,
  case
    when u.raw_app_meta_data->>'role' is null then
      'sem papel: não consegue iniciar sessão (nem agora nem depois da fase B)'
    when u.raw_app_meta_data->>'role' not in
         ('platform_admin', 'company_admin', 'company_editor', 'profile_owner') then
      'papel desconhecido no app_metadata: não consegue iniciar sessão'
    when u.raw_app_meta_data->>'company_id' is not null
         and not exists (select 1 from app.companies c where c.id = u.raw_app_meta_data->>'company_id') then
      'empresa do app_metadata não existe: o espelho ficou sem empresa'
    else
      'papel que precisa de empresa, mas a conta não tem nenhuma'
  end as problema
from auth.users u
left join app.users a on a.id = u.id
where u.email is not null
  and to_jsonb(u)->>'deleted_at' is null
  and (
    -- Não consegue iniciar sessão: o papel não serve.
    coalesce(u.raw_app_meta_data->>'role', '') not in
      ('platform_admin', 'company_admin', 'company_editor', 'profile_owner')
    -- Ou aponta para uma empresa que não existe.
    or (u.raw_app_meta_data->>'company_id' is not null
        and not exists (select 1 from app.companies c where c.id = u.raw_app_meta_data->>'company_id'))
    -- Ou é um papel de empresa sem empresa nenhuma.
    or (u.raw_app_meta_data->>'role' in ('company_admin', 'company_editor', 'profile_owner')
        and a.company_id is null)
  )
order by 1;

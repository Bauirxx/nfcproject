-- NFC Business: migrações pendentes, por ordem, num único colar.
-- Atualizado em 2026-12-15 para incluir a fase B do ADR-0027 (migração 0007), a 0008 (privilégios
-- mínimos do app_backend), a 0009 (desativar empresas, T-BE-21), a 0010 (empresas e clientes
-- particulares, T-BE-24) e a 0011 (serviços contratados, T-BE-25). Procedimento em docs/deploy.md.
--
-- COMO APLICAR
--   1. Supabase > SQL Editor > New query.
--   2. Colar este ficheiro inteiro e carregar em Run.
--   3. LER O RELATÓRIO no fim da 0006. Cada linha é uma conta que precisa de uma decisão sua
--      (docs/deploy.md, secção 7, ponto 2). Vazio é o ideal.
--
-- Pode correr-se mais do que uma vez: as oito migrações são idempotentes, e isso é verificado por
-- `scripts/test-migrations.sh` a cada push (job «Base de dados» do CI).
--
-- O QUE CADA UMA FAZ
--   0001  Já estava aplicada, mas foi CORRIGIDA: as políticas não tinham `drop policy if exists`
--         (a migração parava a meio num restauro) e eram para `public`, logo também para `anon` e
--         `authenticated` — o contrário da regra 3. Reaplicar troca-as pelas restritas a `app_backend`.
--   0005  Acrescenta `member.mfa_reset` à lista fechada de `app.audit_logs`. SEM ISTO a reposição do
--         MFA falha ao registar a auditoria e fica sem rasto.
--   0006  Alinha `app.users` com o papel e a empresa do Supabase Auth (ADR-0027, fase A). Não muda
--         comportamento. Mostra um relatório no fim; se houver linhas, cada uma precisa de uma decisão sua.
--   0007  Acrescenta a política `users_self_read` em `app.users` (ADR-0027, fase B). Sozinha não muda
--         comportamento nenhum — mas uma vez aplicada E o backend com o código da fase B em produção, o
--         papel e a empresa da sessão passam a sair de `app.users` em vez do `app_metadata`.
--   0008  Repõe os privilégios mínimos do `app_backend`: `audit_logs` só select+insert (regra 11),
--         `public_cards`/`public_profiles` só leitura, `uploads` sem delete, `email_suppressions` sem
--         update. Rede de segurança: a 0001 faz um `grant` amplo que as 0002/0003 restringem, e esta
--         migração é a que mantém o estado correto se a 0001 for reaplicada sozinha.
--   0009  Adiciona `status` em `app.companies` (`active` por omissão, `inactive` suspende a empresa),
--         filtra `public_cards` por empresas ativas, cria a política `companies_self_read` (necessária
--         para o `SessionService` ler o estado da empresa na resolução da sessão) e acrescenta
--         `company.status_changed` à lista fechada do `audit_logs`. T-BE-21.
--   0010  Adiciona `kind` em `app.companies` (`company` por omissão, `individual` para clientes
--         particulares) e acrescenta `company.kind_changed` à lista fechada do `audit_logs`. NÃO É
--         DESTRUTIVA: as organizações já criadas ficam `company`, que é o que são, e nenhuma política,
--         vista ou token é tocado. T-BE-24, ADR-0033.
--   0011  Cria o catálogo `app.services` e os contratos `app.company_services`, e acrescenta
--         `company.services_changed` à lista fechada do `audit_logs`. A permissão efetiva do backend
--         passa a ser papel ∩ serviços contratados. NÃO É DESTRUTIVA E NÃO MUDA COMPORTAMENTO: contrata
--         todos os serviços a todas as organizações que já existem, por isso, depois de aplicar, toda a
--         gente pode exatamente o que podia antes. T-BE-25, ADR-0034.
--
-- A ORDEM ENTRE A 0009, A 0010 E A 0011 IMPORTA: cada uma reescreve a lista fechada de ações do
-- `audit_logs` inteira. Aplicar uma delas depois de uma posterior tira as ações da posterior, e o registo
-- dessas ações passa a ser recusado pela base de dados. Correr este ficheiro inteiro, por ordem, repõe
-- tudo.
--
-- A 0011 TEM DE SER APLICADA ANTES DE O CÓDIGO DA T-BE-25 ESTAR EM PRODUÇÃO. Com o código novo e sem a
-- migração, o `SessionService` não encontra `app.company_services`, a sessão fica sem serviços e — porque
-- a permissão efetiva é a interseção — o painel fica vazio para todos os clientes. Pela ordem certa
-- (migração primeiro, deploy depois) não há momento nenhum em que isso aconteça.
--
-- ORDEM IMPORTANTE: aplique este SQL ANTES de o pull request da fase B entrar em `main`. O backend
-- da fase B precisa da política `users_self_read` para ler a linha do próprio utilizador na resolução
-- da sessão; sem ela, cada login é recusado com `invalid_credentials` apesar da palavra-passe estar certa.
-- Depois da 0009 aplicada, membros de uma empresa com `status = 'inactive'` deixam de conseguir iniciar
-- sessão e os cartões dessa empresa passam a devolver 404 — reative pondo `status = 'active'`.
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

-- ============================================================================
-- 0007_app_users_fonte_do_papel.sql
-- ============================================================================

-- NFC Business: migração 0007 (fase B do ADR-0027 — o papel e a empresa passam a sair de `app.users`).
-- Aplicar no Supabase: SQL Editor -> colar -> Run (depois da 0006). Pode correr-se mais do que uma vez.
--
-- Fase A (migração 0006) alinhou `app.users` com o `app_metadata`: todas as contas que podem iniciar sessão
-- têm agora linha aqui, e o relatório indica as que precisam de decisão humana. Enquanto esse relatório não
-- vier vazio ou resolvido, NÃO aplicar esta migração: ela ativa o canal pelo qual o backend lê o papel, e
-- uma conta sem linha fica sem sessão.
--
-- O que esta migração acrescenta é UMA política de auto-leitura em `app.users` que deixa o backend ler a
-- linha do próprio utilizador antes de saber a que empresa pertence — é isso que torna possível trocar a
-- fonte do papel para o espelho. O `app.user_id` da sessão é definido na transação pelo `DatabaseService`
-- (`set_config('app.user_id', $1, true)`) a partir do `sub` do token já validado pelo Supabase.
--
-- NÃO há mudanças de schema nem novas tabelas. A política `users_rw` existente continua a permitir ler os
-- restantes membros da própria empresa; a política nova é SELECT-only e só devolve a linha do próprio.
-- Como as políticas RLS são permissivas por omissão, a visibilidade total é a UNIÃO das duas.
--
-- A policy é recriada (`drop policy if exists`) para esta migração se poder correr mais do que uma vez.

drop policy if exists users_self_read on app.users;
create policy users_self_read on app.users for select to app_backend
  using (id = nullif(current_setting('app.user_id', true), '')::uuid);

-- ============================================================================
-- 0008_privilegios_do_app_backend.sql
-- ============================================================================

-- NFC Business: migração 0008 (repor privilégios mínimos do `app_backend`, regras 3 e 11).
-- Aplicar no Supabase: SQL Editor -> colar -> Run (depois da 0007). Pode correr-se mais do que uma vez.
--
-- PORQUÊ ESTA MIGRAÇÃO:
--
-- A 0001 contém `grant select, insert, update, delete on all tables in schema app to app_backend`,
-- para que a aplicação consiga ler e escrever logo após criar as tabelas iniciais. As migrações 0002
-- e 0003 depois **revogam** alguns desses privilégios, para:
--   * `audit_logs` ser append-only (regra 11): só select+insert, sem update/delete/truncate;
--   * as vistas `public_cards` e `public_profiles` serem só de leitura;
--   * `email_suppressions` não aceitar update nem truncate;
--   * `uploads` não aceitar delete nem truncate (a quarentena limpa-se pelo Storage).
--
-- O problema: **reaplicar a 0001 sem reaplicar a 0002/0003 anula os revokes**. Foi o que aconteceu a
-- 2026-12-09 quando `aplicar-pendentes.sql` incluiu a 0001 corrigida mas não as seguintes.
--
-- Esta migração centraliza o estado correto. É idempotente (os `revoke` falham silenciosamente se o
-- privilégio já não existir, os `grant` idem se já existir), e serve de rede de segurança: a seguir
-- a ela, o estado é sempre o correto. O `test-migrations.sh` exercita-a (secção 10).

-- 1. `audit_logs` — append-only (regra 11). Só select e insert.
revoke update, delete, truncate on app.audit_logs from app_backend;
grant  select, insert            on app.audit_logs to   app_backend;

-- 2. Vistas públicas — só leitura.
revoke insert, update, delete, truncate on app.public_profiles, app.public_cards from app_backend;
grant  select                            on app.public_profiles, app.public_cards to   app_backend;

-- 3. `email_suppressions` — select, insert e delete (cancelamento pode voltar atrás). Sem update nem truncate.
revoke update, truncate on app.email_suppressions from app_backend;
grant  select, insert, delete on app.email_suppressions to app_backend;

-- 4. `uploads` — select, insert, update (muda o status). Delete nunca pela aplicação (ADR-0018).
revoke delete, truncate on app.uploads from app_backend;
grant  select, insert, update on app.uploads to app_backend;

-- 5. A função de anonimização corre com os privilégios do dono (SECURITY DEFINER) e nunca é chamada pela
--    aplicação: só pelo pg_cron. Garantir que o app_backend não a pode invocar.
revoke all on function app.anonymize_old_contact_shares() from public, anon, authenticated, app_backend;


-- ============================================================================
-- 0009_company_status.sql
-- ============================================================================

-- NFC Business: migração 0009 (desativar empresas, T-BE-21).
-- O `status` em `app.companies` controla se os membros entram e se os cartões respondem. Reversível.

-- 1. Coluna `status`.
alter table app.companies
  add column if not exists status text not null default 'active'
    check (status in ('active', 'inactive'));

create index if not exists companies_status_idx on app.companies(status) where status = 'inactive';

-- 2. Vista pública: cartões ativos de empresas ativas.
drop view if exists app.public_cards;
create or replace view app.public_cards as
select
  c.id          as card_id,
  c.token,
  c.company_id,
  pp.profile_id,
  pp.slug,
  pp.display_name,
  pp.title,
  pp.company,
  pp.bio,
  pp.photo_url,
  pp.theme,
  pp.contacts,
  pp.social_links
from app.cards c
join app.companies co on co.id = c.company_id
join app.public_profiles pp on pp.profile_id = c.profile_id
where c.status = 'active' and co.status = 'active';

revoke insert, update, delete, truncate on app.public_cards from app_backend;
grant  select                            on app.public_cards to   app_backend;

-- 3. Auto-leitura da empresa do próprio utilizador: o `SessionService` precisa de ler o `status` da
-- empresa durante o `readMirror`, que corre com `app.user_id` setado e `app.company_id = null`.
drop policy if exists companies_self_read on app.companies;
create policy companies_self_read on app.companies for select to app_backend
  using (
    id in (
      select company_id from app.users
      where id = nullif(current_setting('app.user_id', true), '')::uuid
    )
  );

-- 4. Nova ação na lista fechada do `audit_logs` (regra 11).
alter table app.audit_logs drop constraint if exists audit_logs_action_check;
alter table app.audit_logs add constraint audit_logs_action_check check (action in (
  'auth.login', 'auth.login_failed', 'auth.logout', 'auth.mfa_enabled', 'auth.password_changed',
  'auth.sessions_revoked', 'company.created', 'company.updated', 'company.status_changed',
  'member.invited', 'member.role_changed', 'member.removed', 'member.mfa_reset',
  'card.created', 'card.updated', 'card.activated', 'card.deactivated', 'card.lost', 'card.blocked',
  'profile.created', 'profile.updated', 'contact.sent'
));


-- ============================================================================
-- 0010_organizacoes_e_particulares.sql
-- ============================================================================

-- NFC Business: migração 0010 (empresas e particulares no mesmo modelo, T-BE-24).
-- Aplicar no Supabase: SQL Editor -> colar -> Run (depois da 0009). Pode correr-se mais do que uma vez.
--
-- PORQUÊ:
--
-- A serigrafia vende cartões a empresas **e a particulares**. Até aqui só havia empresas: um cliente
-- particular não cabia no modelo sem se fingir de empresa de um só membro, sem o sistema saber que o era.
--
-- A alternativa era uma tabela separada para particulares. Foi rejeitada: `company_id` é a única fronteira
-- de isolamento de toda a aplicação (regra 2 e políticas RLS da 0001). Uma segunda tabela de titulares
-- obrigaria a um segundo caminho de autorização em cada endpoint, e é exatamente aí que nascem as fugas
-- entre inquilinos. Um particular passa a ser **uma organização de um**: a mesma linha em `app.companies`,
-- as mesmas políticas, os mesmos testes de isolamento, com uma coluna que diz o que a organização é.
--
-- Semântica do `kind`:
--   * `company`    — pessoa coletiva (valor por omissão: é o que todas as organizações existentes são);
--   * `individual` — cliente particular. Tem **exatamente um membro**, o próprio. O backend recusa o
--                    convite de um segundo membro com 409 `individual_single_member`.
--
-- NÃO DESTRUTIVA: nenhuma linha muda de comportamento. `kind` é `company` por omissão, que é o que as
-- organizações já criadas são, e nenhuma política RLS nem a vista pública são tocadas. Os cartões já
-- vendidos e em circulação não são afetados: esta migração não toca em `app.cards` nem nos tokens.

-- 1. Coluna `kind`. `if not exists` cobre reaplicações.
alter table app.companies
  add column if not exists kind text not null default 'company'
    check (kind in ('company', 'individual'));

-- Index parcial: os particulares são a minoria esperada e é por eles que se filtra na administração.
create index if not exists companies_kind_idx on app.companies(kind) where kind = 'individual';

-- 2. Nova ação na lista fechada do `audit_logs` (regra 11). Mudar o que uma organização é não se confunde
-- com uma edição qualquer de nome ou de cor: fica com ação própria e os dois valores nos metadados.
alter table app.audit_logs drop constraint if exists audit_logs_action_check;
alter table app.audit_logs add constraint audit_logs_action_check check (action in (
  'auth.login', 'auth.login_failed', 'auth.logout', 'auth.mfa_enabled', 'auth.password_changed',
  'auth.sessions_revoked', 'company.created', 'company.updated', 'company.status_changed',
  'company.kind_changed',
  'member.invited', 'member.role_changed', 'member.removed', 'member.mfa_reset',
  'card.created', 'card.updated', 'card.activated', 'card.deactivated', 'card.lost', 'card.blocked',
  'profile.created', 'profile.updated', 'contact.sent'
));


-- ============================================================================
-- 0011_servicos_contratados.sql
-- ============================================================================

-- NFC Business: migração 0011 (serviços contratados por organização, T-BE-25).
-- Aplicar no Supabase: SQL Editor -> colar -> Run (depois da 0010). Pode correr-se mais do que uma vez.
--
-- PORQUÊ:
--
-- A matriz de permissões está compilada no bundle: o que cada papel pode fazer é uma constante em
-- `packages/shared/src/permissions.ts`. Isso chega para papéis, que são os mesmos em toda a plataforma,
-- mas não chega para **serviços**: nem todos os clientes contratam o mesmo, e quem contrata só os perfis
-- digitais não deve ver estatísticas nem personalização. Hoje, dar ou tirar um serviço a um cliente
-- obrigaria a alterar código e a fazer deploy.
--
-- Esta migração separa as duas coisas:
--   * o **papel** continua em código, porque é a mesma regra para todos (RBAC, regra 2);
--   * os **serviços contratados** passam a ser dados, por organização.
-- A permissão efetiva passa a ser a interseção: papel ∩ serviços contratados. A verificação continua a ser
-- do servidor (`requirePermission`), a partir da sessão — nunca do cliente.
--
-- O que é configurável sem código: que cliente tem que serviço. Criar um serviço novo continua a precisar
-- de código, porque a funcionalidade em si é código; o que esta migração elimina é o deploy para mudar o
-- contrato de um cliente.
--
-- NÃO É DESTRUTIVA E NÃO MUDA COMPORTAMENTO: o ponto 4 contrata todos os serviços por omissão a todas as
-- organizações que já existem, por isso, depois de aplicar, toda a gente pode exatamente o que podia antes.
-- A ativação é gradual: o `platform_admin` tira a um cliente o serviço que ele não contratou, quando quiser.
--
-- A página pública não depende disto. Tirar um serviço a um cliente nunca apaga dados nem desliga cartões
-- em circulação: restringe o painel. Suspender um cliente continua a ser o `status` da 0009.

-- ---------------------------------------------------------------------------
-- 1. Catálogo de serviços
-- ---------------------------------------------------------------------------
-- Tabela e não `check` constraint: um serviço novo é um `insert`, não uma reescrita de constraint. A lista
-- fechada de ações do `audit_logs` mostra o custo da outra abordagem (ver o ponto 5 e o ADR-0033).
-- Sem nome nem descrição: os textos são do i18n, como todos os outros rótulos da aplicação. Aqui fica só o
-- que a base de dados precisa de saber — que o serviço existe e se entra por omissão numa organização nova.
create table if not exists app.services (
  slug               text primary key,
  default_contracted boolean not null default true,
  created_at         timestamptz not null default now()
);

-- Serviços da versão 1, alinhados com `SERVICES` em packages/shared/src/constants.ts.
-- `on conflict do nothing` preserva o que o operador já tenha mudado no `default_contracted`.
insert into app.services (slug, default_contracted) values
  ('profiles', true),
  ('cards', true),
  ('contact_sharing', true),
  ('analytics', true),
  ('themes', true)
on conflict (slug) do nothing;

-- ---------------------------------------------------------------------------
-- 2. Serviços contratados por organização
-- ---------------------------------------------------------------------------
create table if not exists app.company_services (
  company_id    text not null references app.companies(id) on delete cascade,
  service       text not null references app.services(slug),
  contracted_at timestamptz not null default now(),
  primary key (company_id, service)
);

create index if not exists company_services_company_idx on app.company_services(company_id);

-- ---------------------------------------------------------------------------
-- 3. RLS (regra 3): ativa, políticas sempre `to app_backend`, nunca `anon` nem `authenticated`
-- ---------------------------------------------------------------------------
alter table app.services         enable row level security;
alter table app.company_services enable row level security;

-- O catálogo não é dados de cliente: qualquer sessão o pode ler (é a lista do que a plataforma vende).
-- Escrever é só do operador da plataforma.
drop policy if exists services_read on app.services;
create policy services_read on app.services for select to app_backend using (true);

drop policy if exists services_write on app.services;
create policy services_write on app.services for all to app_backend
  using (current_setting('app.is_platform_admin', true) = 'true')
  with check (current_setting('app.is_platform_admin', true) = 'true');

-- Os contratos são dados da organização: cada uma vê os seus, o platform_admin vê todos.
drop policy if exists company_services_read on app.company_services;
create policy company_services_read on app.company_services for select to app_backend
  using (
    current_setting('app.is_platform_admin', true) = 'true'
    or company_id = current_setting('app.company_id', true)
  );

-- Quem contrata é o operador da plataforma, nunca o próprio cliente: um company_admin que pudesse escrever
-- aqui contratava-se a si mesmo os serviços que não paga, e a interseção deixava de valer alguma coisa.
drop policy if exists company_services_write on app.company_services;
create policy company_services_write on app.company_services for all to app_backend
  using (current_setting('app.is_platform_admin', true) = 'true')
  with check (current_setting('app.is_platform_admin', true) = 'true');

-- Auto-leitura, simétrica à `companies_self_read` da 0009: o `SessionService` lê os serviços da sessão
-- durante o `readMirror`, que corre com `app.user_id` setado e `app.company_id = null`. Sem esta política a
-- sessão viria sempre sem serviços e, como a permissão efetiva é a interseção, o painel ficava vazio para
-- toda a gente. Só SELECT: a escrita continua restrita ao `platform_admin`.
drop policy if exists company_services_self_read on app.company_services;
create policy company_services_self_read on app.company_services for select to app_backend
  using (
    company_id in (
      select company_id from app.users
      where id = nullif(current_setting('app.user_id', true), '')::uuid
    )
  );

-- ---------------------------------------------------------------------------
-- 4. Retrocompatibilidade: as organizações que já existem contratam tudo o que entra por omissão
-- ---------------------------------------------------------------------------
-- É isto que torna a migração não destrutiva. Sem este passo, aplicar a 0011 esvaziava o painel de todos os
-- clientes em produção.
--
-- O `not exists` é deliberado e não é o mesmo que `on conflict do nothing`: só contrata a quem **ainda não
-- tem contrato nenhum**. Sem ele, reaplicar a migração devolveria a um cliente o serviço que o operador lhe
-- tinha tirado à mão, porque um par removido é indistinguível de um par que falta. Fica por cobrir um único
-- caso — a organização a quem foram tirados todos os serviços volta aos valores por omissão numa
-- reaplicação —, que é indistinguível de nunca ter sido preenchida. Verificado em
-- `scripts/test-migrations.sh` (secção 13).
insert into app.company_services (company_id, service)
select c.id, s.slug
  from app.companies c
  cross join app.services s
 where s.default_contracted
   and not exists (select 1 from app.company_services cs where cs.company_id = c.id)
on conflict (company_id, service) do nothing;

-- ---------------------------------------------------------------------------
-- 5. Nova ação na lista fechada do `audit_logs` (regra 11)
-- ---------------------------------------------------------------------------
-- ATENÇÃO À ORDEM: cada migração reescreve a lista **inteira**, por isso aplicar uma migração anterior
-- depois desta remove as ações acrescentadas aqui e a base de dados passa a recusar o registo dessas ações.
-- Aplicar sempre por ordem crescente (ver o cabeçalho de supabase/aplicar-pendentes.sql).
alter table app.audit_logs drop constraint if exists audit_logs_action_check;
alter table app.audit_logs add constraint audit_logs_action_check check (action in (
  'auth.login', 'auth.login_failed', 'auth.logout', 'auth.mfa_enabled', 'auth.password_changed',
  'auth.sessions_revoked', 'company.created', 'company.updated', 'company.status_changed',
  'company.kind_changed', 'company.services_changed',
  'member.invited', 'member.role_changed', 'member.removed', 'member.mfa_reset',
  'card.created', 'card.updated', 'card.activated', 'card.deactivated', 'card.lost', 'card.blocked',
  'profile.created', 'profile.updated', 'contact.sent'
));

-- ---------------------------------------------------------------------------
-- 6. Privilégios do app_backend nas tabelas novas
-- ---------------------------------------------------------------------------
-- O `alter default privileges` da 0001 só vale para tabelas criadas pelo mesmo papel que o executou, por
-- isso os grants repetem-se aqui, explícitos (mesmo critério da 0008).
grant select, insert, update, delete on app.company_services to app_backend;
grant select, insert, update, delete on app.services         to app_backend;

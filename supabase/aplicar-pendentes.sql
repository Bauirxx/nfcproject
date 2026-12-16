-- NFC Business: migrações pendentes, por ordem, num único colar.
-- Atualizado em 2026-12-16 para incluir a fase B do ADR-0027 (migração 0007), a 0008 (privilégios
-- mínimos do app_backend), a 0009 (desativar empresas, T-BE-21), a 0010 (empresas e clientes
-- particulares, T-BE-24), a 0011 (serviços contratados, T-BE-25), a 0012 (inventário de cartões
-- físicos, T-BE-26), a 0013 (acesso delegado, T-BE-27), a 0014 (modo de redirecionamento, T-BE-29),
-- a 0015 (captação de contactos, T-BE-30), a 0016 (domínios próprios, T-BE-31) e a 0017 (faturação e
-- pagamentos, T-BE-32). Procedimento em docs/deploy.md.
--
-- COMO APLICAR
--   1. Supabase > SQL Editor > New query.
--   2. Colar este ficheiro inteiro e carregar em Run.
--   3. LER O RELATÓRIO no fim da 0006. Cada linha é uma conta que precisa de uma decisão sua
--      (docs/deploy.md, secção 7, ponto 2). Vazio é o ideal.
--
-- Pode correr-se mais do que uma vez: todas as migrações são idempotentes, e isso é verificado por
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
--   0012  Cria o inventário de cartões físicos: `app.card_lots` (lotes comprados), `app.card_units`
--         (unidades com número de série) e `app.card_assignments` (que unidade foi para que organização e
--         a que cartão dela está ligada), com dois índices únicos parciais a garantir a atribuição única.
--         NÃO É DESTRUTIVA: não toca em `app.cards`, nos perfis, na vista pública nem em nenhum token —
--         os cartões já vendidos continuam iguais, apenas sem unidade física associada. T-BE-26, ADR-0035.
--   0013  Cria `app.access_grants` e a função `app.tem_delegacao`, e troca as políticas de `app.profiles` e
--         `app.contact_shares` para exigirem delegação ativa em vez de bastar ser operador da plataforma.
--         É A ÚNICA DESTA SÉRIE QUE MUDA COMPORTAMENTO: depois de aplicada, uma sessão de `platform_admin`
--         deixa de ler os perfis e os envios de contacto dos clientes (o nome do perfil desaparece do
--         painel de estatísticas do operador; os cartões e os números continuam todos lá). Os dados de
--         operação — cartões, estatísticas, auditoria, organizações e contratos — não mudam. T-BE-27,
--         ADR-0036.
--   0014  Acrescenta `mode` e `redirect_url` em `app.cards` e cria `app.redirect_domains` (lista de
--         domínios de destino aprovados pela plataforma). NÃO É DESTRUTIVA E NÃO MUDA COMPORTAMENTO: todos
--         os cartões ficam em `mode = 'profile'`, que é o que já faziam, e nenhum token é tocado — os
--         cartões em circulação continuam a apontar para o mesmo endereço. T-BE-29, ADR-0037.
--   0015  Acrescenta `lead_form` em `app.profiles`, cria `app.leads`, acrescenta o serviço `leads` (NÃO
--         contratado por omissão: nenhuma organização o ganha sem o pedir), acrescenta `lead_submitted` à
--         lista fechada dos eventos e recria as duas vistas públicas para passarem o `lead_form`. NÃO É
--         DESTRUTIVA: o interruptor nasce desligado em todos os perfis, por isso nada muda na página
--         pública enquanto ninguém o ligar. T-BE-30, ADR-0038.
--   0016  Cria `app.custom_domains` e a vista `app.public_hosts` (só domínios verificados de organizações
--         ativas), e acrescenta o serviço `custom_domain`, também não contratado por omissão. NÃO É
--         DESTRUTIVA: o domínio próprio é uma porta adicional para a mesma página pública — o endereço
--         gravado no chip não muda. T-BE-31, ADR-0039.
--   0017  Cria `app.invoices` e `app.payments` (o que foi faturado e o que foi pago, em centavos inteiros,
--         com o método e a referência da transação). NÃO É DESTRUTIVA e não corta serviço nenhum: uma
--         fatura por pagar não desativa cartões nem esconde perfis. T-BE-32, ADR-0040.
--
-- A ORDEM ENTRE A 0009 E A 0017 IMPORTA: cada uma reescreve a lista fechada de ações do `audit_logs`
-- inteira. Aplicar uma delas depois de uma posterior tira as ações da posterior, e o registo dessas ações
-- passa a ser recusado pela base de dados. Correr este ficheiro inteiro, por ordem, repõe tudo. O mesmo
-- vale para as duas vistas públicas, que a 0014 e a 0015 recriam: reaplicar só a 0001 ou a 0002 por cima
-- da versão atual falha, porque `create or replace view` não pode retirar colunas.
--
-- DA 0012 À 0017, TODAS TÊM DE SER APLICADAS ANTES DO DEPLOY DO CÓDIGO DAS TAREFAS CORRESPONDENTES, pelo
-- mesmo motivo da 0011: sem as tabelas e as colunas, os endpoints novos (inventário, acessos,
-- redirecionamentos, contactos recebidos, domínios próprios e faturação) respondem com erro. A 0015 e a
-- 0016 criam serviços **não contratados por omissão**: depois de aplicadas, nenhum cliente ganha nada até
-- o operador contratar o serviço — é essa a razão de não mudarem comportamento ao serem aplicadas. A 0013 muda
-- comportamento ao ser aplicada (ver acima), e é reversível devolvendo às políticas de `app.profiles` e
-- `app.contact_shares` a forma antiga (`is_platform_admin or company_id = ...`), que está no ADR-0036.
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

-- ===========================================================================
-- 0012_inventario_de_cartoes.sql
-- ===========================================================================
-- NFC Business: migração 0012 (inventário de cartões: lotes, números de série e atribuição única, T-BE-26).
-- Aplicar no Supabase: SQL Editor -> colar -> Run (depois da 0011). Pode correr-se mais do que uma vez.
--
-- PORQUÊ:
--
-- A serigrafia compra cartões em lote, grava os chips e vende-os. Até aqui a plataforma só conhecia o
-- **cartão lógico** (`app.cards`): um token, um perfil, uma empresa. Não havia nada que representasse o
-- **cartão físico** — o plástico com um número de série, comprado num lote, de um fornecedor, com um modelo
-- de chip. Sem isso não há como responder a «este cartão é de que lote?», «este lote já foi todo vendido?»
-- ou «este plástico já esteve com outro titular?».
--
-- O MODELO, E PORQUE NÃO É O ÓBVIO:
--
-- A tentação é pôr o número de série em `app.cards` e acabar. Não serve: uma unidade física existe **antes**
-- de ser vendida, e `app.cards.company_id` é `not null` de propósito — é a única fronteira de isolamento da
-- aplicação (regra 2). Tornar essa coluna anulável para caber stock por vender enfraquecia todas as
-- políticas RLS e todos os testes de isolamento de uma vez.
--
-- Por isso são três tabelas, com donos diferentes:
--
--   * `app.card_lots`  — lotes comprados. São da **plataforma**, não de nenhum cliente.
--   * `app.card_units` — unidades físicas de um lote, cada uma com o seu número de série. Também da
--                        plataforma. Uma unidade em stock não pertence a ninguém.
--   * `app.card_assignments` — a ponte: que unidade foi para que organização e, dentro dela, a que cartão
--                        lógico está ligada. É a única das três que o cliente vê, e só as suas linhas.
--
-- ATRIBUIÇÃO ÚNICA, GARANTIDA PELA BASE DE DADOS:
--
-- Dois índices únicos parciais, e não verificações no código:
--   * uma unidade física tem no máximo **uma** atribuição aberta (`released_at is null`);
--   * um cartão lógico tem no máximo **uma** unidade física ligada ao mesmo tempo.
-- Uma condição de corrida entre dois pedidos simultâneos não consegue furar um índice único; consegue sempre
-- furar um `select` seguido de `insert`.
--
-- DUAS FASES, PORQUE SÃO DOIS ATOS DIFERENTES:
--
--   1. A plataforma **atribui** uma unidade a uma organização (a venda). `card_id` fica nulo.
--   2. O cliente **liga** essa unidade a um dos seus cartões, dentro do painel dele.
--
-- É assim e não «a plataforma atribui diretamente ao cartão do cliente» por causa da exigência do pedido: a
-- administração global controla a prestação do serviço, mas não deve ter acesso indiscriminado aos dados
-- privados dos clientes. O operador não vê — nem precisa de ver — a lista de cartões lógicos de um cliente.
--
-- O número de série e a referência do lote ficam **desnormalizados** na atribuição. Não é descuido: é o que
-- permite ao cliente ver o passaporte do seu cartão sem um segundo caminho de autorização a ler tabelas da
-- plataforma. A atribuição é o facto que o cliente pode ver, e carrega o que ele pode ver.
--
-- NÃO É DESTRUTIVA: não toca em `app.cards`, `app.profiles`, na vista pública nem em nenhum token. Os cartões
-- já vendidos continuam a funcionar exatamente como antes — simplesmente ainda não têm unidade física
-- associada, e o passaporte deles di-lo em vez de falhar.

-- ---------------------------------------------------------------------------
-- 1. Lotes comprados
-- ---------------------------------------------------------------------------
create table if not exists app.card_lots (
  id          text primary key default ('lot_' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 10)),
  reference   text not null unique,
  supplier    text not null,
  chip_model  text not null,
  received_at date,
  notes       text,
  created_at  timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- 2. Unidades físicas
-- ---------------------------------------------------------------------------
-- `stock`    — comprada, por vender;
-- `assigned` — atribuída a uma organização (tem atribuição aberta);
-- `returned` — devolvida pelo cliente, de volta ao armazém;
-- `damaged`  — inutilizada (chip queimado, plástico partido);
-- `retired`  — fora de serviço de forma definitiva.
create table if not exists app.card_units (
  id         text primary key default ('u_' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 10)),
  lot_id     text not null references app.card_lots(id) on delete cascade,
  serial     text not null,
  status     text not null default 'stock'
               check (status in ('stock', 'assigned', 'returned', 'damaged', 'retired')),
  notes      text,
  created_at timestamptz not null default now(),
  -- O número de série é único **dentro do lote**: fornecedores diferentes repetem numerações.
  unique (lot_id, serial)
);
create index if not exists card_units_lot_idx on app.card_units(lot_id);
create index if not exists card_units_status_idx on app.card_units(status) where status = 'stock';

-- ---------------------------------------------------------------------------
-- 3. Atribuições (a ponte, e o passaporte)
-- ---------------------------------------------------------------------------
create table if not exists app.card_assignments (
  id            text primary key default ('as_' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 10)),
  unit_id       text not null references app.card_units(id) on delete cascade,
  company_id    text not null references app.companies(id) on delete cascade,
  -- Nulo entre a venda e o momento em que o cliente liga a unidade a um cartão seu.
  card_id       text references app.cards(id) on delete set null,
  -- Desnormalizados de propósito (ver o cabeçalho): é o que o cliente pode ver do inventário.
  serial        text not null,
  lot_reference text not null,
  assigned_at   timestamptz not null default now(),
  released_at   timestamptz,
  note          text
);
create index if not exists card_assignments_company_idx on app.card_assignments(company_id);
create index if not exists card_assignments_card_idx on app.card_assignments(card_id);
create index if not exists card_assignments_unit_idx on app.card_assignments(unit_id);

-- A atribuição única, garantida pela base de dados e não pelo código.
create unique index if not exists card_assignments_unit_ativa
  on app.card_assignments(unit_id) where released_at is null;
create unique index if not exists card_assignments_card_ativo
  on app.card_assignments(card_id) where released_at is null and card_id is not null;

-- ---------------------------------------------------------------------------
-- 4. RLS (regra 3): ativa, políticas sempre `to app_backend`
-- ---------------------------------------------------------------------------
alter table app.card_lots        enable row level security;
alter table app.card_units       enable row level security;
alter table app.card_assignments enable row level security;

-- Lotes e unidades são inventário da plataforma: nenhum cliente os lê, nem o seu.
drop policy if exists card_lots_rw on app.card_lots;
create policy card_lots_rw on app.card_lots for all to app_backend
  using (current_setting('app.is_platform_admin', true) = 'true')
  with check (current_setting('app.is_platform_admin', true) = 'true');

drop policy if exists card_units_rw on app.card_units;
create policy card_units_rw on app.card_units for all to app_backend
  using (current_setting('app.is_platform_admin', true) = 'true')
  with check (current_setting('app.is_platform_admin', true) = 'true');

-- Atribuições: o cliente vê as suas (é o inventário físico dele), o operador vê todas (é o registo da venda).
drop policy if exists card_assignments_read on app.card_assignments;
create policy card_assignments_read on app.card_assignments for select to app_backend
  using (
    current_setting('app.is_platform_admin', true) = 'true'
    or company_id = current_setting('app.company_id', true)
  );

-- Criar e apagar atribuições é da plataforma: é ela que vende e que recebe devoluções.
drop policy if exists card_assignments_insert on app.card_assignments;
create policy card_assignments_insert on app.card_assignments for insert to app_backend
  with check (current_setting('app.is_platform_admin', true) = 'true');

drop policy if exists card_assignments_delete on app.card_assignments;
create policy card_assignments_delete on app.card_assignments for delete to app_backend
  using (current_setting('app.is_platform_admin', true) = 'true');

-- Alterar: o operador (fechar a atribuição) e o cliente, na sua própria linha (ligar a unidade a um cartão).
-- A RLS dá o âmbito da **linha**; qual das colunas pode mudar é da API, que só escreve `card_id` no caminho
-- do cliente. RLS não exprime restrições por coluna, e fingir que exprime seria pior do que dizê-lo aqui.
drop policy if exists card_assignments_update on app.card_assignments;
create policy card_assignments_update on app.card_assignments for update to app_backend
  using (
    current_setting('app.is_platform_admin', true) = 'true'
    or company_id = current_setting('app.company_id', true)
  )
  with check (
    current_setting('app.is_platform_admin', true) = 'true'
    or company_id = current_setting('app.company_id', true)
  );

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
  'profile.created', 'profile.updated', 'contact.sent'
));

-- ---------------------------------------------------------------------------
-- 6. Privilégios do app_backend
-- ---------------------------------------------------------------------------
grant select, insert, update, delete on app.card_lots        to app_backend;
grant select, insert, update, delete on app.card_units       to app_backend;
grant select, insert, update, delete on app.card_assignments to app_backend;

-- ===========================================================================
-- 0013_acesso_delegado.sql
-- ===========================================================================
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


-- ===========================================================================
-- 0014_modo_de_redirecionamento.sql
-- ===========================================================================

-- NFC Business: migração 0014 (modo de redirecionamento do cartão, T-BE-29).
-- Aplicar no Supabase: SQL Editor -> colar -> Run (depois da 0013). Pode correr-se mais do que uma vez.
--
-- PORQUÊ:
--
-- Há clientes que já têm sítio próprio, loja ou um catálogo, e querem que o cartão leve lá o visitante em
-- vez de mostrar a página de perfil. Regravar o chip não é opção (ADR-0026: o token é o endereço gravado e
-- o chip é bloqueado depois de gravado), por isso o desvio tem de acontecer **do lado da plataforma**: o
-- mesmo token, a mesma página pública, outro destino.
--
-- AS DUAS DECISÕES DIFÍCEIS (ADR-0037):
--
--   1. **Lista de domínios permitidos.** Um campo de URL livre num cartão que qualquer pessoa abre com o
--      telemóvel transforma a plataforma num encaminhador para phishing: o endereço impresso no plástico é
--      de confiança, o destino não. Por isso o destino tem de pertencer a um domínio que o operador da
--      plataforma aprovou (`app.redirect_domains`), do mesmo modo que as redes sociais só aceitam domínios
--      conhecidos (regra 4). A lista é da plataforma, não do cliente.
--   2. **O que acontece quando o destino morre.** O cartão **não** responde com um 302. A página pública
--      continua a ser servida pela plataforma e mostra para onde vai, com o nome de quem o cartão
--      identifica, e encaminha a seguir. Se o destino tiver morrido, o visitante fica na mesma com o
--      contacto à frente, em vez de um erro do navegador num domínio que não é nosso. É também o que evita
--      que a plataforma seja um encaminhador cego (o destino aparece sempre antes de se lá ir).
--
-- Por isso mesmo, **um cartão em modo de redirecionamento continua a precisar de perfil**: é ele o destino
-- de reserva, e é dele que sai o nome mostrado enquanto se encaminha. A vista `app.public_cards` continua a
-- fazer `join` ao perfil, sem alteração nenhuma a essa regra.
--
-- NÃO É DESTRUTIVA e não muda comportamento nenhum ao ser aplicada: as colunas nascem com
-- `mode = 'profile'`, que é exatamente o que todos os cartões fazem hoje. Um cartão só muda de modo quando
-- alguém o pedir explicitamente pela API.

-- ---------------------------------------------------------------------------
-- 1. Domínios de destino aprovados pela plataforma
-- ---------------------------------------------------------------------------
create table if not exists app.redirect_domains (
  id          text primary key default ('rd_' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 10)),
  -- Guardado em minúsculas e sem ponto final; o `app.cards.redirect_url` é validado contra esta lista.
  domain      text not null unique check (domain = lower(btrim(domain)) and domain like '%.%' and length(domain) between 4 and 253),
  note        text check (length(btrim(note)) <= 200),
  created_by  uuid references app.users(id) on delete set null,
  created_at  timestamptz not null default now()
);

alter table app.redirect_domains enable row level security;

-- Como o catálogo de serviços da 0011: a lista do que é permitido não é dado de cliente nenhum, e o
-- cliente precisa de a ler para saber o que pode escrever no formulário. Escrever é só do operador.
drop policy if exists redirect_domains_read on app.redirect_domains;
create policy redirect_domains_read on app.redirect_domains for select to app_backend using (true);

drop policy if exists redirect_domains_write on app.redirect_domains;
create policy redirect_domains_write on app.redirect_domains for all to app_backend
  using (current_setting('app.is_platform_admin', true) = 'true')
  with check (current_setting('app.is_platform_admin', true) = 'true');

-- ---------------------------------------------------------------------------
-- 2. Modo e destino no cartão
-- ---------------------------------------------------------------------------
alter table app.cards add column if not exists mode text not null default 'profile';
alter table app.cards add column if not exists redirect_url text;

-- Recriadas em vez de `add constraint if not exists` (que não existe no PostgreSQL): assim a migração é
-- idempotente e a definição fica sempre a mesma, mesmo que uma versão anterior tenha deixado outra.
alter table app.cards drop constraint if exists cards_mode_check;
alter table app.cards add constraint cards_mode_check check (mode in ('profile', 'redirect'));

-- Um cartão em modo de redirecionamento tem de ter destino. O contrário é permitido de propósito: guardar o
-- destino de um cartão que voltou ao perfil poupa ao cliente reescrevê-lo quando quiser voltar atrás.
alter table app.cards drop constraint if exists cards_redirect_coerente;
alter table app.cards add constraint cards_redirect_coerente
  check (mode = 'profile' or (redirect_url is not null and redirect_url <> ''));

-- ---------------------------------------------------------------------------
-- 3. A vista pública passa o modo e o destino
-- ---------------------------------------------------------------------------
-- Recriada por inteiro (a 0009 é a versão anterior). Continua a filtrar cartões ativos de empresas ativas,
-- e continua a fazer `join` ao perfil: o perfil é o destino de reserva do modo de redirecionamento.
drop view if exists app.public_cards;
create or replace view app.public_cards as
select
  c.id          as card_id,
  c.token,
  c.company_id,
  c.mode,
  c.redirect_url,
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

-- ---------------------------------------------------------------------------
-- 4. Ações novas na lista fechada do `audit_logs` (regra 11)
-- ---------------------------------------------------------------------------
-- ATENÇÃO À ORDEM: cada migração reescreve a lista **inteira**. Aplicar sempre por ordem crescente.
alter table app.audit_logs drop constraint if exists audit_logs_action_check;
alter table app.audit_logs add constraint audit_logs_action_check check (action in (
  'auth.login', 'auth.login_failed', 'auth.logout', 'auth.mfa_enabled', 'auth.password_changed',
  'auth.sessions_revoked', 'company.created', 'company.updated', 'company.status_changed',
  'company.kind_changed', 'company.services_changed',
  'member.invited', 'member.role_changed', 'member.removed', 'member.mfa_reset',
  'card.created', 'card.updated', 'card.activated', 'card.deactivated', 'card.lost', 'card.blocked',
  'card.unit_linked', 'card.unit_unlinked', 'card.redirect_set', 'card.redirect_cleared',
  'inventory.lot_created', 'inventory.units_added', 'inventory.unit_assigned', 'inventory.unit_released',
  'access.granted', 'access.revoked',
  'redirect.domain_added', 'redirect.domain_removed',
  'profile.created', 'profile.updated', 'contact.sent'
));

-- ---------------------------------------------------------------------------
-- 5. Privilégios do app_backend
-- ---------------------------------------------------------------------------
grant select, insert, update, delete on app.redirect_domains to app_backend;


-- ===========================================================================
-- 0015_captacao_de_contactos.sql
-- ===========================================================================

-- NFC Business: migração 0015 (captação de contactos na página pública, T-BE-30).
-- Aplicar no Supabase: SQL Editor -> colar -> Run (depois da 0014). Pode correr-se mais do que uma vez.
--
-- PORQUÊ:
--
-- Até aqui a página pública é só de leitura: o visitante vê o cartão, guarda o VCF e clica nos contactos. O
-- que falta é o sentido inverso — o visitante deixar o **seu** contacto a quem lhe deu o cartão. É o pedido
-- de «formulários públicos de captação de contactos», e é a única funcionalidade desta série que faz uma
-- pessoa sem sessão **escrever** numa tabela de cliente.
--
-- AS DECISÕES (ADR-0038):
--
--   1. **Escrita anónima, mas nunca sem destino conhecido.** Não há política RLS nova para `anon` nem para
--      `authenticated` (regra 3). A inserção é feita pelo `app_backend` com o contexto da organização
--      **resolvida no servidor a partir do token do cartão**, exatamente como já acontece nos eventos
--      públicos (`app.analytics_events`). O visitante nunca escolhe a que organização escreve.
--   2. **Dois interruptores, não um.** O formulário só aparece se a organização tiver o serviço `leads`
--      contratado (ADR-0034) **e** o perfil tiver o formulário ligado. O primeiro é um contrato comercial, o
--      segundo é a vontade de quem é dono do cartão. A vista pública calcula os dois: a página pública não
--      decide nada por si.
--   3. **São dados privados**, no sentido do ADR-0036: um contacto que uma pessoa deixou a um fornecedor
--      não é dado de operação da plataforma. A política segue a de `app.contact_shares` — a própria
--      organização, ou quem tiver delegação ativa sobre ela. O operador não os lê por ser operador.
--   4. **Retenção.** Os contactos são apagados ao fim de 365 dias, pela mesma mecânica da anonimização dos
--      envios (função `security definer` + `pg_cron`). Não é anonimização: um contacto sem email nem
--      telefone não é nada, e guardar o nome sozinho não serve a ninguém.
--
-- NÃO É DESTRUTIVA e não muda comportamento: o serviço `leads` nasce com `default_contracted = false`, e
-- `app.profiles.lead_form` nasce `false`. Nenhum cartão em circulação passa a mostrar formulário nenhum.

-- ---------------------------------------------------------------------------
-- 1. O serviço contratável
-- ---------------------------------------------------------------------------
-- `false`, ao contrário dos cinco da 0011: é um serviço acrescentado depois, e ninguém o contratou ainda.
insert into app.services (slug, default_contracted) values ('leads', false)
on conflict (slug) do nothing;

-- ---------------------------------------------------------------------------
-- 2. O interruptor do perfil
-- ---------------------------------------------------------------------------
alter table app.profiles add column if not exists lead_form boolean not null default false;

-- ---------------------------------------------------------------------------
-- 3. Contactos recebidos
-- ---------------------------------------------------------------------------
create table if not exists app.leads (
  id          text primary key default ('ld_' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 12)),
  company_id  text not null references app.companies(id) on delete cascade,
  profile_id  text not null references app.profiles(id) on delete cascade,
  -- O cartão por onde entrou, quando se sabe. `set null` para o contacto sobreviver ao cartão.
  card_id     text references app.cards(id) on delete set null,
  name        text not null check (length(btrim(name)) between 2 and 80),
  email       text check (length(email) between 3 and 254),
  phone       text check (phone ~ '^\+[1-9][0-9]{7,14}$'),
  message     text check (length(message) <= 500),
  status      text not null default 'new' check (status in ('new', 'read', 'archived')),
  -- Hash com sal diário, como nos eventos (regra 6): serve para limitar abuso, não para identificar ninguém.
  ip_hash     text check (ip_hash ~ '^[0-9a-f]{64}$'),
  created_at  timestamptz not null default now(),
  -- Um contacto sem forma de contactar não é um contacto.
  constraint leads_tem_contacto check (email is not null or phone is not null)
);

create index if not exists leads_company_idx on app.leads(company_id, created_at desc);
create index if not exists leads_profile_idx on app.leads(profile_id, created_at desc);
-- Suporta o limite por cartão e por dia, verificado no servidor antes de inserir.
create index if not exists leads_card_recent_idx on app.leads(card_id, created_at desc);

alter table app.leads enable row level security;

-- Dados privados (ADR-0036): a própria organização, ou quem tiver delegação ativa sobre ela.
drop policy if exists leads_rw on app.leads;
create policy leads_rw on app.leads for all to app_backend
  using (company_id = current_setting('app.company_id', true) or app.tem_delegacao(company_id))
  with check (company_id = current_setting('app.company_id', true) or app.tem_delegacao(company_id));

-- ---------------------------------------------------------------------------
-- 4. A vista pública diz se o formulário aparece
-- ---------------------------------------------------------------------------
-- `lead_form` é a conjunção das duas condições: o serviço contratado pela organização e o interruptor do
-- perfil. Calculada aqui, num sítio só, e não na aplicação: a página pública lê a vista e mais nada.
drop view if exists app.public_cards;
drop view if exists app.public_profiles;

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
  (select coalesce(jsonb_agg(c - 'id'), '[]'::jsonb) from jsonb_array_elements(p.contacts) c
     where (c->>'isPublic')::boolean) as contacts,
  (select coalesce(jsonb_agg(s - 'id'), '[]'::jsonb) from jsonb_array_elements(p.social_links) s
     where (s->>'isPublic')::boolean) as social_links,
  -- T-BE-30: o formulário só aparece com o serviço contratado **e** o interruptor do perfil ligado.
  (p.lead_form and exists (
     select 1 from app.company_services cs where cs.company_id = p.company_id and cs.service = 'leads'
   )) as lead_form
from app.profiles p;

create or replace view app.public_cards as
select
  c.id          as card_id,
  c.token,
  c.company_id,
  c.mode,
  c.redirect_url,
  pp.profile_id,
  pp.slug,
  pp.display_name,
  pp.title,
  pp.company,
  pp.bio,
  pp.photo_url,
  pp.theme,
  pp.contacts,
  pp.social_links,
  pp.lead_form
from app.cards c
join app.companies co on co.id = c.company_id
join app.public_profiles pp on pp.profile_id = c.profile_id
where c.status = 'active' and co.status = 'active';

revoke insert, update, delete, truncate on app.public_profiles, app.public_cards from app_backend;
grant  select                            on app.public_profiles, app.public_cards to   app_backend;

-- ---------------------------------------------------------------------------
-- 5. O evento entra na lista fechada das estatísticas (regra 6)
-- ---------------------------------------------------------------------------
-- ATENÇÃO À ORDEM, outra vez: o `check` do `type` é reescrito por inteiro. `lead_submitted` é registado
-- **só pelo backend**, como o `contact_sent`: não entra em `PUBLIC_EVENT_TYPES` e `POST /api/public/events`
-- continua a recusá-lo.
alter table app.analytics_events drop constraint if exists analytics_events_type_check;
alter table app.analytics_events add constraint analytics_events_type_check check (type in (
  'view', 'whatsapp_click', 'email_click', 'vcf_download', 'contact_sent', 'lead_submitted'
));

-- ---------------------------------------------------------------------------
-- 6. Ações novas na lista fechada do `audit_logs` (regra 11)
-- ---------------------------------------------------------------------------
-- A submissão em si **não** vai para a auditoria: o autor é anónimo, a linha em `app.leads` já é o registo, e
-- um formulário público a escrever na auditoria é um canal de ruído servido ao primeiro robô que passe. O
-- que fica registado é o que o cliente faz com o contacto depois.
alter table app.audit_logs drop constraint if exists audit_logs_action_check;
alter table app.audit_logs add constraint audit_logs_action_check check (action in (
  'auth.login', 'auth.login_failed', 'auth.logout', 'auth.mfa_enabled', 'auth.password_changed',
  'auth.sessions_revoked', 'company.created', 'company.updated', 'company.status_changed',
  'company.kind_changed', 'company.services_changed',
  'member.invited', 'member.role_changed', 'member.removed', 'member.mfa_reset',
  'card.created', 'card.updated', 'card.activated', 'card.deactivated', 'card.lost', 'card.blocked',
  'card.unit_linked', 'card.unit_unlinked', 'card.redirect_set', 'card.redirect_cleared',
  'inventory.lot_created', 'inventory.units_added', 'inventory.unit_assigned', 'inventory.unit_released',
  'access.granted', 'access.revoked',
  'redirect.domain_added', 'redirect.domain_removed',
  'lead.status_changed', 'lead.deleted',
  'profile.created', 'profile.updated', 'contact.sent'
));

-- ---------------------------------------------------------------------------
-- 7. Retenção: 365 dias
-- ---------------------------------------------------------------------------
-- Como a anonimização dos envios (0002): corre com os privilégios do dono, a partir do pg_cron, e o
-- `app_backend` não lhe pode chamar. Aqui é `delete` e não anonimização — um contacto sem email nem telefone
-- não é um contacto, e guardar o nome sozinho não serve a ninguém.
create or replace function app.delete_old_leads() returns integer
language sql security definer set search_path = app, pg_temp as $$
  with removed as (
    delete from app.leads where created_at < now() - interval '365 days' returning 1
  )
  select count(*)::integer from removed;
$$;
revoke all on function app.delete_old_leads() from public, anon, authenticated, app_backend;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    execute $cron$select cron.schedule('delete-old-leads', '15 3 * * *',
                                       'select app.delete_old_leads()')$cron$;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 8. Privilégios do app_backend
-- ---------------------------------------------------------------------------
grant select, insert, update, delete on app.leads to app_backend;


-- ===========================================================================
-- 0016_dominios_proprios.sql
-- ===========================================================================

-- NFC Business: migração 0016 (domínio próprio por cliente, T-BE-31).
-- Aplicar no Supabase: SQL Editor -> colar -> Run (depois da 0015). Pode correr-se mais do que uma vez.
--
-- PORQUÊ:
--
-- O pedido de evolução fala de «domínio próprio» e de «mini-site» por cliente. O conflito com o ADR-0026 é
-- real e não se resolve com um campo: o endereço gravado no chip é `<origem>/c/<token>` e **não se
-- regrava**. Um domínio próprio não pode, por isso, substituir o endereço do cartão.
--
-- A DECISÃO (ADR-0039): o domínio próprio é uma **porta adicional**, não um endereço novo do cartão.
-- `cartoes.exemplo.co.mz` serve a mesma página pública do mesmo perfil; o chip continua a apontar para o
-- domínio da plataforma, e os cartões em circulação não mudam. Nada no `app.cards` é tocado.
--
-- E a verificação de posse é obrigatória: sem ela, qualquer cliente registava `www.banco.co.mz` e a
-- plataforma passava a servir conteúdo em nome de terceiros. A posse prova-se por um registo TXT em
-- `_nfc-business.<domínio>` com o segredo gerado aqui — o mesmo método que qualquer fornecedor sério usa.
--
-- NÃO É DESTRUTIVA e não muda comportamento: tabela nova, serviço novo não contratado por omissão, e
-- nenhuma alteração a tabelas ou vistas existentes.

-- ---------------------------------------------------------------------------
-- 1. O serviço contratável
-- ---------------------------------------------------------------------------
insert into app.services (slug, default_contracted) values ('custom_domain', false)
on conflict (slug) do nothing;

-- ---------------------------------------------------------------------------
-- 2. Domínios
-- ---------------------------------------------------------------------------
create table if not exists app.custom_domains (
  id            text primary key default ('dom_' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 10)),
  company_id    text not null references app.companies(id) on delete cascade,
  -- O perfil que o domínio mostra. `cascade`: sem perfil não há nada para servir.
  profile_id    text not null references app.profiles(id) on delete cascade,
  -- Único em toda a plataforma, e em minúsculas: um domínio só pode servir um perfil.
  hostname      text not null unique
                  check (hostname = lower(btrim(hostname)) and hostname like '%.%' and length(hostname) between 4 and 253),
  -- Segredo do registo TXT. Não é credencial de acesso a nada: só prova que quem o pôs no DNS manda no
  -- domínio. Fica visível ao cliente de propósito — é ele que o tem de publicar.
  --
  -- 32 caracteres hexadecimais a partir de um `gen_random_uuid()` (122 bits aleatórios), como os ids desta
  -- base de dados. **Não** `gen_random_bytes`: isso é do pgcrypto, e esta migração não tem de depender de uma
  -- extensão que o cluster de teste não tem — não ganharia segurança nenhuma com isso.
  verification  text not null default replace(gen_random_uuid()::text, '-', ''),
  status        text not null default 'pending' check (status in ('pending', 'verified', 'failed')),
  verified_at   timestamptz,
  checked_at    timestamptz,
  created_by    uuid references app.users(id) on delete set null,
  created_at    timestamptz not null default now()
);

create index if not exists custom_domains_company_idx on app.custom_domains(company_id);
-- A resolução pública procura pelo nome e só aceita verificados.
create index if not exists custom_domains_verified_idx on app.custom_domains(hostname) where status = 'verified';

alter table app.custom_domains enable row level security;

-- Dados de operação, não dados privados (ADR-0036): é o que foi vendido e se está a funcionar. A própria
-- organização lê e escreve os seus; o operador lê e escreve todos, porque é ele que configura o alojamento.
drop policy if exists custom_domains_rw on app.custom_domains;
create policy custom_domains_rw on app.custom_domains for all to app_backend
  using (
    current_setting('app.is_platform_admin', true) = 'true'
    or company_id = current_setting('app.company_id', true)
  )
  with check (
    current_setting('app.is_platform_admin', true) = 'true'
    or company_id = current_setting('app.company_id', true)
  );

-- ---------------------------------------------------------------------------
-- 3. Resolução pública: domínio -> endereço do perfil
-- ---------------------------------------------------------------------------
-- Uma vista, e não um `select` na tabela a partir da aplicação: a rota pública corre **sem contexto** (como
-- a `public_cards`), e assim o que é visível sem sessão fica definido num sítio só. Devolve apenas o
-- `slug` — nenhum id, nenhum estado, nada da organização.
create or replace view app.public_hosts as
select d.hostname, p.slug
  from app.custom_domains d
  join app.profiles p on p.id = d.profile_id
  join app.companies c on c.id = d.company_id
 where d.status = 'verified' and c.status = 'active';

revoke insert, update, delete, truncate on app.public_hosts from app_backend;
grant  select                            on app.public_hosts to   app_backend;

-- ---------------------------------------------------------------------------
-- 4. Ações novas na lista fechada do `audit_logs` (regra 11)
-- ---------------------------------------------------------------------------
-- ATENÇÃO À ORDEM: a lista é reescrita por inteiro. Aplicar sempre por ordem crescente.
alter table app.audit_logs drop constraint if exists audit_logs_action_check;
alter table app.audit_logs add constraint audit_logs_action_check check (action in (
  'auth.login', 'auth.login_failed', 'auth.logout', 'auth.mfa_enabled', 'auth.password_changed',
  'auth.sessions_revoked', 'company.created', 'company.updated', 'company.status_changed',
  'company.kind_changed', 'company.services_changed',
  'member.invited', 'member.role_changed', 'member.removed', 'member.mfa_reset',
  'card.created', 'card.updated', 'card.activated', 'card.deactivated', 'card.lost', 'card.blocked',
  'card.unit_linked', 'card.unit_unlinked', 'card.redirect_set', 'card.redirect_cleared',
  'inventory.lot_created', 'inventory.units_added', 'inventory.unit_assigned', 'inventory.unit_released',
  'access.granted', 'access.revoked',
  'redirect.domain_added', 'redirect.domain_removed',
  'lead.status_changed', 'lead.deleted',
  'domain.added', 'domain.verified', 'domain.removed',
  'profile.created', 'profile.updated', 'contact.sent'
));

-- ---------------------------------------------------------------------------
-- 5. Privilégios do app_backend
-- ---------------------------------------------------------------------------
grant select, insert, update, delete on app.custom_domains to app_backend;


-- ===========================================================================
-- 0017_faturacao_e_pagamentos.sql
-- ===========================================================================

-- NFC Business: migração 0017 (faturação e pagamentos, T-BE-32).
-- Aplicar no Supabase: SQL Editor -> colar -> Run (depois da 0016). Pode correr-se mais do que uma vez.
--
-- PORQUÊ:
--
-- O pedido de evolução pede «pagamentos locais (M-Pesa, e-Mola)». Nenhum dos dois tem API pública
-- documentada que se possa assumir sem contrato: inventar um cliente HTTP para um fornecedor que ainda não
-- foi contratado seria exatamente o que o referencial proíbe — interface fictícia sem regra de negócio por
-- trás.
--
-- A DECISÃO (ADR-0040): implementar a parte que é mesmo da plataforma e que existe com ou sem integração —
-- **o que foi faturado, a quem, e o que foi pago**. O pagamento em si acontece onde já acontece hoje (o
-- cliente transfere por M-Pesa, e-Mola ou banco) e o operador **regista a confirmação** com o método e a
-- referência. Quando houver contrato com um fornecedor, entra um adaptador que cria o mesmo registo
-- automaticamente: o modelo de dados não muda, e é por isso que esta decisão não é um remendo.
--
-- O que **não** se faz aqui, de propósito: cortar serviço por falta de pagamento. Desligar cartões em
-- circulação por uma fatura em atraso é destrutivo e é uma decisão de negócio, não um efeito automático de
-- uma tabela. Os serviços contratados (ADR-0034) continuam a ser mudados à mão pelo operador.
--
-- NÃO É DESTRUTIVA: duas tabelas novas e nada tocado.

-- ---------------------------------------------------------------------------
-- 1. Faturas
-- ---------------------------------------------------------------------------
create table if not exists app.invoices (
  id            text primary key default ('inv_' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 10)),
  company_id    text not null references app.companies(id) on delete restrict,
  -- Número visível ao cliente. Único em toda a plataforma; gerado pela aplicação.
  reference     text not null unique check (length(btrim(reference)) between 3 and 40),
  description   text not null check (length(btrim(description)) between 3 and 200),
  -- **Em centavos, inteiro.** Nunca `numeric` nem `float`: dinheiro em vírgula flutuante é um defeito à
  -- espera de acontecer, e o arredondamento tem de ser decidido por quem fatura, não pelo motor.
  amount_cents  bigint not null check (amount_cents > 0),
  currency      text not null default 'MZN' check (currency = 'MZN'),
  status        text not null default 'issued' check (status in ('issued', 'paid', 'cancelled')),
  due_date      date,
  issued_at     timestamptz not null default now(),
  paid_at       timestamptz,
  note          text check (length(note) <= 300),
  created_by    uuid references app.users(id) on delete set null,
  created_at    timestamptz not null default now()
);

create index if not exists invoices_company_idx on app.invoices(company_id, issued_at desc);
create index if not exists invoices_status_idx on app.invoices(status) where status = 'issued';

-- `restrict` e não `cascade` no `company_id`: uma fatura é um registo contabilístico, e apagar o cliente não
-- a pode apagar. Na prática, um cliente com faturas não se apaga — desativa-se (T-BE-21).

-- ---------------------------------------------------------------------------
-- 2. Pagamentos
-- ---------------------------------------------------------------------------
create table if not exists app.payments (
  id            text primary key default ('pay_' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 10)),
  invoice_id    text not null references app.invoices(id) on delete restrict,
  company_id    text not null references app.companies(id) on delete restrict,
  -- Os métodos locais estão aqui como **registo**, não como integração: é o operador que confirma, hoje.
  method        text not null check (method in ('mpesa', 'emola', 'transfer', 'cash')),
  -- Referência da transação no fornecedor (o código do SMS do M-Pesa, por exemplo). Prova de que foi pago.
  reference     text check (length(btrim(reference)) <= 60),
  amount_cents  bigint not null check (amount_cents > 0),
  paid_at       timestamptz not null default now(),
  note          text check (length(note) <= 300),
  created_by    uuid references app.users(id) on delete set null,
  created_at    timestamptz not null default now()
);

create index if not exists payments_invoice_idx on app.payments(invoice_id);
create index if not exists payments_company_idx on app.payments(company_id, paid_at desc);

-- ---------------------------------------------------------------------------
-- 3. RLS (regra 3)
-- ---------------------------------------------------------------------------
alter table app.invoices enable row level security;
alter table app.payments enable row level security;

-- Dados de operação (ADR-0036): o operador acede porque sem isso não há faturação nenhuma. **A própria
-- organização lê os seus**, e isso não é cortesia: um cliente que não vê o que lhe foi faturado não pode
-- contestar nada.
drop policy if exists invoices_read on app.invoices;
create policy invoices_read on app.invoices for select to app_backend
  using (
    current_setting('app.is_platform_admin', true) = 'true'
    or company_id = current_setting('app.company_id', true)
  );

-- Emitir, cancelar e marcar como paga é só do operador. Um cliente que pudesse escrever aqui dava-se por
-- pago a si próprio.
drop policy if exists invoices_write on app.invoices;
create policy invoices_write on app.invoices for all to app_backend
  using (current_setting('app.is_platform_admin', true) = 'true')
  with check (current_setting('app.is_platform_admin', true) = 'true');

drop policy if exists payments_read on app.payments;
create policy payments_read on app.payments for select to app_backend
  using (
    current_setting('app.is_platform_admin', true) = 'true'
    or company_id = current_setting('app.company_id', true)
  );

drop policy if exists payments_write on app.payments;
create policy payments_write on app.payments for all to app_backend
  using (current_setting('app.is_platform_admin', true) = 'true')
  with check (current_setting('app.is_platform_admin', true) = 'true');

-- ---------------------------------------------------------------------------
-- 4. Ações novas na lista fechada do `audit_logs` (regra 11)
-- ---------------------------------------------------------------------------
-- ATENÇÃO À ORDEM: a lista é reescrita por inteiro. Aplicar sempre por ordem crescente.
alter table app.audit_logs drop constraint if exists audit_logs_action_check;
alter table app.audit_logs add constraint audit_logs_action_check check (action in (
  'auth.login', 'auth.login_failed', 'auth.logout', 'auth.mfa_enabled', 'auth.password_changed',
  'auth.sessions_revoked', 'company.created', 'company.updated', 'company.status_changed',
  'company.kind_changed', 'company.services_changed',
  'member.invited', 'member.role_changed', 'member.removed', 'member.mfa_reset',
  'card.created', 'card.updated', 'card.activated', 'card.deactivated', 'card.lost', 'card.blocked',
  'card.unit_linked', 'card.unit_unlinked', 'card.redirect_set', 'card.redirect_cleared',
  'inventory.lot_created', 'inventory.units_added', 'inventory.unit_assigned', 'inventory.unit_released',
  'access.granted', 'access.revoked',
  'redirect.domain_added', 'redirect.domain_removed',
  'lead.status_changed', 'lead.deleted',
  'domain.added', 'domain.verified', 'domain.removed',
  'invoice.issued', 'invoice.cancelled', 'payment.recorded',
  'profile.created', 'profile.updated', 'contact.sent'
));

-- ---------------------------------------------------------------------------
-- 5. Privilégios do app_backend
-- ---------------------------------------------------------------------------
grant select, insert, update, delete on app.invoices, app.payments to app_backend;

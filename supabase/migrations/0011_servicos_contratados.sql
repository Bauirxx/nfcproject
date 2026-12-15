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

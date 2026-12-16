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

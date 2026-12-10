-- NFC Business: migração 0009 (desativar empresas, T-BE-21).
-- Aplicar no Supabase: SQL Editor -> colar -> Run (depois da 0008). Pode correr-se mais do que uma vez.
--
-- PORQUÊ:
--
-- O `platform_admin` não tinha como desativar uma empresa — nem apagar (uma empresa com histórico não se
-- apaga por causa do gatilho append-only de `app.audit_logs`) nem suspender temporariamente. Esta
-- migração acrescenta o estado `status` em `app.companies`, alinha a vista pública para esconder os
-- cartões de empresas inativas, e inclui `company.status_changed` na lista fechada de ações do audit_logs.
--
-- Semântica do `status`:
--   * `active`    — tudo funciona como hoje (valor por omissão);
--   * `inactive`  — empresa suspensa: nenhum membro consegue iniciar sessão (o `SessionService` recusa),
--                   os cartões devolvem a mesma página neutra 404 (`public_cards` filtra), e a empresa
--                   continua visível ao `platform_admin` para ser reativada. Dados são preservados.
--
-- A desativação é reversível. Apagar uma empresa continua a não ser possível pela API.

-- 1. Coluna `status`. `if not exists` cobre reaplicações.
alter table app.companies
  add column if not exists status text not null default 'active'
    check (status in ('active', 'inactive'));

create index if not exists companies_status_idx on app.companies(status) where status = 'inactive';

-- 2. Vista pública: cartões ativos **de empresas ativas**. Recria a vista: o `public_cards` depende dela.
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

-- Privilégios da vista: igual à 0002/0008 (a 0008 corre a seguir e normaliza, mas repete-se aqui).
revoke insert, update, delete, truncate on app.public_cards from app_backend;
grant  select                            on app.public_cards to   app_backend;

-- 3. Auto-leitura da empresa do próprio utilizador: o `SessionService` precisa de ler o `status` da
-- empresa durante o `readMirror`, que corre com `app.user_id` setado e `app.company_id = null`. Sem esta
-- política, o LEFT JOIN em `app.companies` devolve sempre `null` e todos os membros perdiam a sessão.
-- Simétrica à `users_self_read` da 0007 e só SELECT: a escrita continua restrita a `platform_admin`.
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

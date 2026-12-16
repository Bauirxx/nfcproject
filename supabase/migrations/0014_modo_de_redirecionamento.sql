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

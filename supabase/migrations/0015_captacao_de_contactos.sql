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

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

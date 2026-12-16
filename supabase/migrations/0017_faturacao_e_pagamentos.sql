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

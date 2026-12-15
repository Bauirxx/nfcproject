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

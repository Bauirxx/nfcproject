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

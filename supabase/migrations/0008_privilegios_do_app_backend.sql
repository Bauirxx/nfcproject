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

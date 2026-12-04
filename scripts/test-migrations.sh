#!/usr/bin/env bash
# Aplica as migrações de `supabase/migrations/` a uma base de dados PostgreSQL limpa e verifica o
# resultado. Nenhuma base de dados real é tocada: por omissão levanta um cluster temporário e apaga-o
# no fim.
#
#   scripts/test-migrations.sh                      # cluster temporário local (precisa do PostgreSQL 17)
#   scripts/test-migrations.sh --url "postgresql://…"  # usa um servidor já a correr (CI)
#
# O cluster temporário e o substituto mínimo do Supabase estão em `scripts/lib/postgres-temporario.sh`,
# partilhados com `scripts/test-integration.sh`.
# Os backticks nos textos em português são pontuação, não substituição de comandos.
# shellcheck disable=SC2016
set -euo pipefail

cd "$(dirname "$0")/.."
# shellcheck source=scripts/lib/postgres-temporario.sh
. scripts/lib/postgres-temporario.sh

MIGRATIONS=supabase/migrations
URL=''

while [ $# -gt 0 ]; do
  case "$1" in
    --url) URL="${2:?--url precisa de uma string de ligação}"; shift 2 ;;
    -h|--help) sed -n '2,9p' "$0"; exit 0 ;;
    *) echo "Opção desconhecida: $1" >&2; exit 2 ;;
  esac
done

if [ -z "$URL" ]; then
  pg_temporario_arrancar 55432
  URL="$PG_URL"
fi

run() { psql "$URL" -v ON_ERROR_STOP=1 -q -f "$1"; }
sql() { psql "$URL" -v ON_ERROR_STOP=1 -tAq -c "$1"; }

FAIL=0
check() {
  if [ "$2" = "$3" ]; then
    printf '  \033[32mOK\033[0m   %s\n' "$1"
  else
    FAIL=$((FAIL + 1))
    printf '  \033[31mFALHA\033[0m %s\n        esperado: %s\n        obtido:   %s\n' "$1" "$3" "$2"
  fi
}

echo
echo '1. Substituto mínimo do Supabase'
pg_supabase_substituto "$URL"
echo '  pronto'

echo
echo '2. Migrações por ordem'
for migration in "$MIGRATIONS"/*.sql; do
  printf '  %-45s' "$(basename "$migration")"
  if run "$migration" >/dev/null 2>&1; then
    printf '\033[32mOK\033[0m\n'
  else
    printf '\033[31mFALHA\033[0m\n'
    run "$migration" 2>&1 | grep -i error | head -3 | sed 's/^/        /'
    FAIL=$((FAIL + 1))
  fi
done

echo
echo '3. Correr tudo outra vez: as migrações têm de ser idempotentes'
for migration in "$MIGRATIONS"/*.sql; do
  run "$migration" >/dev/null 2>&1 || { echo "  FALHA na segunda passagem: $(basename "$migration")"; FAIL=$((FAIL + 1)); }
done
echo '  pronto'

echo
echo '4. Regra 3: RLS ativa em todas as tabelas do schema `app`'
NO_RLS="$(sql "select coalesce(string_agg(relname, ', '), '-') from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'app' and c.relkind = 'r' and not c.relrowsecurity")"
check 'nenhuma tabela sem RLS' "$NO_RLS" '-'

echo
echo '5. Regra 3: as políticas são só para o backend'
BAD_POLICIES="$(sql "select coalesce(string_agg(policyname, ', '), '-') from pg_policies
  where schemaname = 'app' and roles::text[] && array['anon', 'authenticated']")"
check 'nenhuma política para anon/authenticated' "$BAD_POLICIES" '-'
# Uma política para `public` aplica-se a todos os papéis, incluindo anon e authenticated.
PUBLIC_POLICIES="$(sql "select coalesce(string_agg(policyname, ', '), '-') from pg_policies
  where schemaname = 'app' and roles::text[] && array['public']")"
check 'nenhuma política para `public` (seria para todos)' "$PUBLIC_POLICIES" '-'

echo
echo '6. Regra 3: o papel do backend não ignora o RLS'
check 'app_backend sem BYPASSRLS' "$(sql "select rolbypassrls from pg_roles where rolname = 'app_backend'")" 'f'
check 'app_backend sem SUPERUSER' "$(sql "select rolsuper from pg_roles where rolname = 'app_backend'")" 'f'
check 'app_backend sem criar bases de dados' "$(sql "select rolcreatedb from pg_roles where rolname = 'app_backend'")" 'f'

echo
echo '7. Espelho de `app.users` (migração 0006): casos reais'
psql "$URL" -v ON_ERROR_STOP=1 -q <<'SQL'
delete from app.users;
delete from auth.users;
delete from app.companies where id in ('co_t_a', 'co_t_b');
insert into app.companies (id, name, contact_email) values
  ('co_t_a', 'Empresa A', 'a@exemplo.test'), ('co_t_b', 'Empresa B', 'b@exemplo.test');
insert into auth.users (id, email, raw_app_meta_data, email_confirmed_at) values
  -- 1. platform_admin sem espelho: é a conta do dono, e é o caso que trancaria o acesso.
  ('00000000-0000-0000-0000-00000000ee01', 'Dono@Exemplo.test', '{"role":"platform_admin"}', now()),
  -- 2. company_admin sem espelho.
  ('00000000-0000-0000-0000-00000000ee02', 'admin@a.test', '{"role":"company_admin","company_id":"co_t_a"}', now()),
  -- 3. espelho com papel divergente (uma mudança de papel que falhou a meio).
  ('00000000-0000-0000-0000-00000000ee03', 'editor@a.test', '{"role":"company_editor","company_id":"co_t_a"}', now()),
  -- 4. app_metadata a apontar para uma empresa que não existe.
  ('00000000-0000-0000-0000-00000000ee04', 'orfao@x.test', '{"role":"company_editor","company_id":"co_apagada"}', now()),
  -- 6. sem papel válido: não deve ser espelhado.
  ('00000000-0000-0000-0000-00000000ee06', 'sem-papel@x.test', '{}', now());
-- 5. convite ainda não aceite.
insert into auth.users (id, email, raw_app_meta_data) values
  ('00000000-0000-0000-0000-00000000ee05', 'convidado@b.test', '{"role":"profile_owner","company_id":"co_t_b"}');
-- 7. conta apagada (soft delete): não deve ser espelhada.
insert into auth.users (id, email, raw_app_meta_data, email_confirmed_at, deleted_at) values
  ('00000000-0000-0000-0000-00000000ee07', 'apagado@a.test', '{"role":"company_admin","company_id":"co_t_a"}', now(), now());
insert into app.users (id, email, role, company_id, status, name) values
  ('00000000-0000-0000-0000-00000000ee03', 'editor@a.test', 'profile_owner', 'co_t_a', 'active', 'Nome editado');
SQL
run "$MIGRATIONS/0006_espelho_de_users.sql" >/dev/null

check 'o platform_admin passou a ter espelho (sem empresa)' \
  "$(sql "select role || '/' || coalesce(company_id, 'sem-empresa') from app.users where id = '00000000-0000-0000-0000-00000000ee01'")" \
  'platform_admin/sem-empresa'
check 'o email foi normalizado para minúsculas' \
  "$(sql "select email from app.users where id = '00000000-0000-0000-0000-00000000ee01'")" 'dono@exemplo.test'
check 'o company_admin foi espelhado com a empresa' \
  "$(sql "select role || '/' || company_id from app.users where id = '00000000-0000-0000-0000-00000000ee02'")" \
  'company_admin/co_t_a'
check 'o papel divergente foi corrigido' \
  "$(sql "select role from app.users where id = '00000000-0000-0000-0000-00000000ee03'")" 'company_editor'
check 'o nome já editado não foi perdido' \
  "$(sql "select name from app.users where id = '00000000-0000-0000-0000-00000000ee03'")" 'Nome editado'
check 'uma empresa inexistente não viola a chave estrangeira: fica sem empresa' \
  "$(sql "select coalesce(company_id, 'sem-empresa') from app.users where id = '00000000-0000-0000-0000-00000000ee04'")" \
  'sem-empresa'
check 'um convite por aceitar fica com status `invited`' \
  "$(sql "select status from app.users where id = '00000000-0000-0000-0000-00000000ee05'")" 'invited'
check 'uma conta sem papel válido não é espelhada' \
  "$(sql "select count(*) from app.users where id = '00000000-0000-0000-0000-00000000ee06'")" '0'
check 'uma conta apagada não é espelhada' \
  "$(sql "select count(*) from app.users where id = '00000000-0000-0000-0000-00000000ee07'")" '0'
check 'o relatório final aponta as duas contas que precisam de decisão humana' \
  "$(sql "select count(*) from auth.users u left join app.users a on a.id = u.id
     where u.email is not null and to_jsonb(u)->>'deleted_at' is null
       and (coalesce(u.raw_app_meta_data->>'role', '') not in ('platform_admin','company_admin','company_editor','profile_owner')
            or (u.raw_app_meta_data->>'company_id' is not null
                and not exists (select 1 from app.companies c where c.id = u.raw_app_meta_data->>'company_id'))
            or (u.raw_app_meta_data->>'role' in ('company_admin','company_editor','profile_owner') and a.company_id is null))")" \
  '2'

echo
echo '8. Correr a 0006 outra vez não muda nada'
BEFORE="$(sql "select md5(string_agg(id::text || role || coalesce(company_id, '') || coalesce(name, ''), '|' order by id)) from app.users")"
run "$MIGRATIONS/0006_espelho_de_users.sql" >/dev/null
check 'o espelho ficou igual' \
  "$(sql "select md5(string_agg(id::text || role || coalesce(company_id, '') || coalesce(name, ''), '|' order by id)) from app.users")" \
  "$BEFORE"

echo
if [ "$FAIL" -eq 0 ]; then
  echo 'Todas as verificações passaram.'
else
  echo "$FAIL verificação(ões) falharam."
fi
[ "$FAIL" -eq 0 ]

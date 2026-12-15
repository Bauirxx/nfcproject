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
echo '9. Fase B do ADR-0027 (migração 0007): auto-leitura de app.users por app.user_id'
# As verificações têm de correr como `app_backend`, o papel que a aplicação usa: só esse papel passa pela
# RLS (regra 3). Com o superutilizador, a RLS é ignorada e o teste passaria sem provar nada.
if [[ "$URL" =~ ^(postgres(ql)?://)([^/@]*@)?(.*)$ ]]; then
  BACKEND_URL="${BASH_REMATCH[1]}app_backend:${PG_BACKEND_PASSWORD}@${BASH_REMATCH[4]}"
else
  echo "Não consegui reescrever o utilizador em $URL para o teste da fase B." >&2
  FAIL=$((FAIL + 1))
  BACKEND_URL="$URL"
fi
backend_sql() { psql "$BACKEND_URL" -v ON_ERROR_STOP=1 -tAq -c "$1"; }

check 'a política users_self_read existe e é SELECT-only' \
  "$(sql "select cmd from pg_policies where schemaname = 'app' and policyname = 'users_self_read'")" \
  'SELECT'
check 'current_user dos testes da fase B' "$(backend_sql 'select current_user')" 'app_backend'

# No contexto do próprio (user_id posto, sem company_id): só a própria linha é visível.
VISIBLE_SELF="$(backend_sql "
  begin;
  select set_config('app.user_id', '00000000-0000-0000-0000-00000000ee01', true);
  select coalesce(string_agg(id::text, ','), '-') from app.users;
  commit;" | tail -1)"
check 'app.user_id posto: só a própria linha é lida (ADR-0027)' \
  "$VISIBLE_SELF" '00000000-0000-0000-0000-00000000ee01'

# Sem contexto nenhum (user_id vazio → nullif → null), zero linhas.
VISIBLE_NONE="$(backend_sql 'select count(*) from app.users')"
check 'sem app.user_id posto, nenhuma linha é lida' "$VISIBLE_NONE" '0'

# Mutação: tirar a política faz o primeiro caso falhar — garante que é esta política que decide.
psql "$URL" -v ON_ERROR_STOP=1 -q -c 'drop policy if exists users_self_read on app.users' >/dev/null
VISIBLE_SELF_NOPOL="$(backend_sql "
  begin;
  select set_config('app.user_id', '00000000-0000-0000-0000-00000000ee01', true);
  select coalesce(string_agg(id::text, ','), '-') from app.users;
  commit;" | tail -1)"
check 'sem a política, nem o próprio se lê (mutação de controlo)' "$VISIBLE_SELF_NOPOL" '-'
# Reaplica a 0007 (as migrações são idempotentes).
run "$MIGRATIONS/0007_app_users_fonte_do_papel.sql" >/dev/null

echo
echo '10. Privilégios finais do app_backend (regras 3 e 11; migração 0008)'
priv_of() { sql "select has_table_privilege('app_backend', 'app.$1', '$2')"; }
# 10.1 `audit_logs` só select+insert (regra 11 append-only).
check 'audit_logs select'          "$(priv_of audit_logs select)"            't'
check 'audit_logs insert'          "$(priv_of audit_logs insert)"            't'
check 'audit_logs sem update'      "$(priv_of audit_logs update)"            'f'
check 'audit_logs sem delete'      "$(priv_of audit_logs delete)"            'f'
# 10.2 As vistas públicas são só de leitura.
check 'public_cards select'        "$(priv_of public_cards select)"          't'
check 'public_cards sem insert'    "$(priv_of public_cards insert)"          'f'
check 'public_cards sem update'    "$(priv_of public_cards update)"          'f'
check 'public_cards sem delete'    "$(priv_of public_cards delete)"          'f'
check 'public_profiles select'     "$(priv_of public_profiles select)"       't'
check 'public_profiles sem insert' "$(priv_of public_profiles insert)"       'f'
# 10.3 `uploads` sem delete (ADR-0018).
check 'uploads sem delete'         "$(priv_of uploads delete)"               'f'
# 10.4 `email_suppressions` sem update.
check 'email_suppressions sem update' "$(priv_of email_suppressions update)" 'f'
# 10.5 Mutação de controlo: conceder update em audit_logs e confirmar que a verificação apanha.
psql "$URL" -v ON_ERROR_STOP=1 -q -c 'grant update on app.audit_logs to app_backend' >/dev/null
check 'mutação: update concedido é apanhado' "$(priv_of audit_logs update)" 't'
# E a 0008 repõe o estado correto.
run "$MIGRATIONS/0008_privilegios_do_app_backend.sql" >/dev/null
check '0008 repõe audit_logs sem update' "$(priv_of audit_logs update)" 'f'

echo
echo '11. Desativar empresas (migração 0009; T-BE-21)'
# 11.1 A coluna existe, com a check e o default certos.
check 'app.companies.status existe' \
  "$(sql "select data_type from information_schema.columns where table_schema='app' and table_name='companies' and column_name='status'")" \
  'text'
check 'app.companies.status default = active' \
  "$(sql "select column_default from information_schema.columns where table_schema='app' and table_name='companies' and column_name='status'")" \
  "'active'::text"
# A check constraint tem de existir e aceitar só active/inactive.
check 'status aceita active e inactive' \
  "$(sql "select count(*) from pg_constraint where conrelid = 'app.companies'::regclass and pg_get_constraintdef(oid) like '%status = ANY%active%inactive%'")" \
  '1'
# 11.2 public_cards passou a filtrar empresas inativas.
check 'public_cards filtra empresas inativas' \
  "$(sql "select pg_get_viewdef('app.public_cards', true) like '%co.status = ''active''%'")" \
  't'
# 11.3 A nova ação está na lista fechada de audit_logs.
check 'audit_logs aceita company.status_changed' \
  "$(sql "select position('company.status_changed' in pg_get_constraintdef(oid))::int > 0 from pg_constraint where conrelid = 'app.audit_logs'::regclass and conname = 'audit_logs_action_check'")" \
  't'
# 11.4 Política companies_self_read: SELECT-only e deixa o próprio ler a sua empresa.
check 'companies_self_read existe e é SELECT' \
  "$(sql "select cmd from pg_policies where schemaname='app' and policyname='companies_self_read'")" \
  'SELECT'
# Prepara um utilizador com empresa para testar a política. O app.users tem FK para auth.users.
psql "$URL" -v ON_ERROR_STOP=1 -q <<'SQL' >/dev/null
delete from app.users where id = '00000000-0000-0000-0000-00000000ff09';
delete from auth.users where id = '00000000-0000-0000-0000-00000000ff09';
delete from app.companies where id = 'co_t_ff09';
insert into app.companies (id, name, contact_email, status)
  values ('co_t_ff09', 'Empresa FF09', 'ff09@exemplo.test', 'active');
insert into auth.users (id, email, raw_app_meta_data, email_confirmed_at)
  values ('00000000-0000-0000-0000-00000000ff09', 'u-ff09@exemplo.test',
          '{"role":"company_admin","company_id":"co_t_ff09"}', now());
insert into app.users (id, email, role, company_id, status, name)
  values ('00000000-0000-0000-0000-00000000ff09', 'u-ff09@exemplo.test', 'company_admin', 'co_t_ff09', 'active', 'U FF09');
SQL
SELF_COMPANY="$(backend_sql "
  begin;
  select set_config('app.user_id', '00000000-0000-0000-0000-00000000ff09', true);
  select coalesce(string_agg(id, ','), '-') from app.companies where id = 'co_t_ff09';
  commit;" | tail -1)"
check 'app.user_id posto: a própria empresa é visível ao backend' "$SELF_COMPANY" 'co_t_ff09'
# Mutação de controlo: sem a política, zero linhas (a `companies_read` exige app.company_id).
psql "$URL" -v ON_ERROR_STOP=1 -q -c 'drop policy if exists companies_self_read on app.companies' >/dev/null
SELF_NOPOL="$(backend_sql "
  begin;
  select set_config('app.user_id', '00000000-0000-0000-0000-00000000ff09', true);
  select coalesce(string_agg(id, ','), '-') from app.companies where id = 'co_t_ff09';
  commit;" | tail -1)"
check 'sem a política, nem a própria empresa é lida (mutação de controlo)' "$SELF_NOPOL" '-'
# Reaplica a 0009 (idempotente).
run "$MIGRATIONS/0009_company_status.sql" >/dev/null

echo
echo '12. Empresas e particulares (migração 0010; T-BE-24)'
# 12.1 A coluna existe, com o default e a check certos.
check 'app.companies.kind existe' \
  "$(sql "select data_type from information_schema.columns where table_schema='app' and table_name='companies' and column_name='kind'")" \
  'text'
check 'app.companies.kind default = company' \
  "$(sql "select column_default from information_schema.columns where table_schema='app' and table_name='companies' and column_name='kind'")" \
  "'company'::text"
check 'kind aceita company e individual' \
  "$(sql "select count(*) from pg_constraint where conrelid = 'app.companies'::regclass and pg_get_constraintdef(oid) like '%kind = ANY%company%individual%'")" \
  '1'
# 12.2 NÃO DESTRUTIVA: uma linha criada antes da 0010 fica `company`, não fica nula nem muda de estado.
psql "$URL" -v ON_ERROR_STOP=1 -q <<'SQL' >/dev/null
delete from app.companies where id = 'co_t_ki01';
insert into app.companies (id, name, contact_email) values ('co_t_ki01', 'Antiga', 'ki01@exemplo.test');
SQL
check 'organização criada sem indicar o tipo fica company' \
  "$(sql "select kind || '/' || status from app.companies where id = 'co_t_ki01'")" \
  'company/active'
# 12.3 Um valor fora da lista é recusado pela base de dados, não só pelo Zod.
check 'kind fora da lista é recusado' \
  "$(psql "$URL" -tAq -c "update app.companies set kind = 'cooperativa' where id = 'co_t_ki01'" 2>&1 | grep -c 'violates check constraint')" \
  '1'
check 'e a linha ficou como estava' "$(sql "select kind from app.companies where id = 'co_t_ki01'")" 'company'
check 'individual é aceite' \
  "$(sql "update app.companies set kind = 'individual' where id = 'co_t_ki01' returning kind")" \
  'individual'
psql "$URL" -v ON_ERROR_STOP=1 -q -c "delete from app.companies where id = 'co_t_ki01'" >/dev/null
# 12.4 A nova ação na lista fechada de `audit_logs` — e a armadilha da ordem, que esta verificação
# apanhou. Cada migração reescreve a lista inteira, e a secção 11 acabou de reaplicar a 0009 sozinha: a
# ação da 0010 desapareceu com ela. Reaplicar as migrações POR ORDEM repõe tudo (secção 3); reaplicar uma
# antiga sozinha não — é o mesmo que a 0008 faz aos privilégios. Fica verificado nos dois sentidos.
acao_na_lista() {
  sql "select position('$1' in pg_get_constraintdef(oid))::int > 0 from pg_constraint
       where conrelid = 'app.audit_logs'::regclass and conname = 'audit_logs_action_check'"
}
check 'reaplicar só a 0009 tira company.kind_changed da lista (armadilha da ordem)' "$(acao_na_lista company.kind_changed)" 'f'
run "$MIGRATIONS/0010_organizacoes_e_particulares.sql" >/dev/null
check 'reaplicar a 0010 repõe company.kind_changed' "$(acao_na_lista company.kind_changed)" 't'
check 'e company.status_changed continua na lista' "$(acao_na_lista company.status_changed)" 't'
check 'e member.mfa_reset, da 0005, também' "$(acao_na_lista member.mfa_reset)" 't'
# 12.5 A vista pública não foi tocada: os cartões já em circulação respondem como antes.
check 'public_cards continua a filtrar por cartão e empresa ativos' \
  "$(sql "select pg_get_viewdef('app.public_cards', true) like '%c.status = ''active''%co.status = ''active''%'")" \
  't'

echo
echo '13. Serviços contratados (migração 0011; T-BE-25)'
# 13.1 Catálogo e contratos existem, com as chaves certas.
check 'app.services existe com os 5 serviços da versão 1' \
  "$(sql "select count(*) from app.services where slug in ('profiles','cards','contact_sharing','analytics','themes')")" \
  '5'
check 'todos entram por omissão numa organização nova' \
  "$(sql "select count(*) from app.services where default_contracted")" '5'
check 'app.company_services tem chave primária composta' \
  "$(sql "select count(*) from pg_constraint where conrelid = 'app.company_services'::regclass and contype = 'p'")" \
  '1'
check 'um serviço fora do catálogo é recusado pela chave estrangeira' \
  "$(psql "$URL" -tAq -c "insert into app.company_services (company_id, service) select id, 'inventado' from app.companies limit 1" 2>&1 | grep -c 'violates foreign key constraint')" \
  '1'

# 13.2 RLS ativa nas duas tabelas e políticas só para app_backend (regra 3).
check 'RLS ativa em app.services e app.company_services' \
  "$(sql "select count(*) from pg_class where relnamespace = 'app'::regnamespace and relname in ('services','company_services') and relrowsecurity")" \
  '2'
check 'nenhuma política das tabelas novas aponta a anon ou authenticated' \
  "$(sql "select count(*) from pg_policies p
          where p.schemaname = 'app' and p.tablename in ('services','company_services')
            and (p.roles::text like '%anon%' or p.roles::text like '%authenticated%' or p.roles::text = '{public}')")" \
  '0'

# 13.3 NÃO DESTRUTIVA: uma organização criada antes da 0011 fica com tudo contratado ao reaplicar.
psql "$URL" -v ON_ERROR_STOP=1 -q <<'SQL' >/dev/null
delete from app.company_services where company_id = 'co_t_sv11';
delete from app.companies where id = 'co_t_sv11';
insert into app.companies (id, name, contact_email) values ('co_t_sv11', 'Antiga SV11', 'sv11@exemplo.test');
SQL
run "$MIGRATIONS/0011_servicos_contratados.sql" >/dev/null
check 'organização anterior à 0011 fica com todos os serviços' \
  "$(sql "select count(*) from app.company_services where company_id = 'co_t_sv11'")" '5'

# 13.4 Reaplicar não devolve um serviço que o operador tirou à mão: é o `not exists` do ponto 4.
psql "$URL" -v ON_ERROR_STOP=1 -q \
  -c "delete from app.company_services where company_id = 'co_t_sv11' and service = 'analytics'" >/dev/null
run "$MIGRATIONS/0011_servicos_contratados.sql" >/dev/null
check 'reaplicar não repõe o serviço retirado ao cliente' \
  "$(sql "select count(*) from app.company_services where company_id = 'co_t_sv11' and service = 'analytics'")" \
  '0'
check 'e os restantes continuam contratados' \
  "$(sql "select count(*) from app.company_services where company_id = 'co_t_sv11'")" '4'

# 13.5 Isolamento: o backend com o contexto de outra empresa não lê estes contratos.
OUTRA="$(backend_sql "
  begin;
  select set_config('app.company_id', 'co_t_outra', true);
  select coalesce(string_agg(service, ','), '-') from app.company_services where company_id = 'co_t_sv11';
  commit;" | tail -1)"
check 'contratos de outra organização não são lidos' "$OUTRA" '-'
PROPRIA="$(backend_sql "
  begin;
  select set_config('app.company_id', 'co_t_sv11', true);
  select count(*)::text from app.company_services where company_id = 'co_t_sv11';
  commit;" | tail -1)"
check 'os próprios contratos são lidos com o company_id da sessão' "$PROPRIA" '4'

# 13.6 Auto-leitura pelo `app.user_id`, que é como o SessionService lê (sem app.company_id).
psql "$URL" -v ON_ERROR_STOP=1 -q <<'SQL' >/dev/null
delete from app.users where id = '00000000-0000-0000-0000-00000000ee11';
delete from auth.users where id = '00000000-0000-0000-0000-00000000ee11';
insert into auth.users (id, email, raw_app_meta_data, email_confirmed_at)
  values ('00000000-0000-0000-0000-00000000ee11', 'u-ee11@exemplo.test',
          '{"role":"company_admin","company_id":"co_t_sv11"}', now());
insert into app.users (id, email, role, company_id, status, name)
  values ('00000000-0000-0000-0000-00000000ee11', 'u-ee11@exemplo.test', 'company_admin', 'co_t_sv11', 'active', 'U EE11');
SQL
SELF_SERVICES="$(backend_sql "
  begin;
  select set_config('app.user_id', '00000000-0000-0000-0000-00000000ee11', true);
  select count(*)::text from app.company_services where company_id = 'co_t_sv11';
  commit;" | tail -1)"
check 'app.user_id posto: a sessão lê os serviços da sua organização' "$SELF_SERVICES" '4'
# Mutação de controlo: sem a política de auto-leitura, a sessão ficava sem serviços — e, como a permissão
# efetiva é papel ∩ serviços, o painel ficava vazio para toda a gente.
psql "$URL" -v ON_ERROR_STOP=1 -q -c 'drop policy if exists company_services_self_read on app.company_services' >/dev/null
SELF_NOPOL11="$(backend_sql "
  begin;
  select set_config('app.user_id', '00000000-0000-0000-0000-00000000ee11', true);
  select count(*)::text from app.company_services where company_id = 'co_t_sv11';
  commit;" | tail -1)"
check 'sem a política, a sessão não lê serviço nenhum (mutação de controlo)' "$SELF_NOPOL11" '0'
run "$MIGRATIONS/0011_servicos_contratados.sql" >/dev/null

# 13.7 A ação nova na lista fechada, e a armadilha da ordem outra vez: a secção 12 reaplicou a 0010, que
# reescreveu a lista sem `company.services_changed`. Reaplicar a 0011 por ordem repõe-na.
check 'reaplicar a 0011 repõe company.services_changed' "$(acao_na_lista company.services_changed)" 't'
check 'e company.kind_changed, da 0010, continua na lista' "$(acao_na_lista company.kind_changed)" 't'

# 13.8 Nada do que já estava foi tocado: os cartões em circulação respondem como antes.
check 'public_cards continua igual depois da 0011' \
  "$(sql "select pg_get_viewdef('app.public_cards', true) like '%c.status = ''active''%co.status = ''active''%'")" \
  't'
psql "$URL" -v ON_ERROR_STOP=1 -q <<'SQL' >/dev/null
delete from app.users where id = '00000000-0000-0000-0000-00000000ee11';
delete from auth.users where id = '00000000-0000-0000-0000-00000000ee11';
delete from app.company_services where company_id = 'co_t_sv11';
delete from app.companies where id = 'co_t_sv11';
SQL

echo
if [ "$FAIL" -eq 0 ]; then
  echo 'Todas as verificações passaram.'
else
  echo "$FAIL verificação(ões) falharam."
fi
[ "$FAIL" -eq 0 ]

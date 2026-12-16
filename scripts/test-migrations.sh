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
# As vistas públicas são deixadas cair antes da segunda passagem, pela dependente primeiro. Não é um remendo:
# `create or replace view` **não pode retirar colunas**, e as vistas foram crescendo (a 0014 acrescentou
# `mode` e `redirect_url`, a 0015 acrescentou `lead_form`). Reaplicar a 0001 por cima da vista atual falharia
# — e é precisamente por isso que a regra é aplicar sempre por ordem crescente, desde a primeira: nesta
# passagem a 0001 recria a vista antiga e as migrações seguintes voltam a pô-la na forma atual.
psql "$URL" -v ON_ERROR_STOP=1 -q -c 'drop view if exists app.public_hosts' >/dev/null 2>&1 || true
psql "$URL" -v ON_ERROR_STOP=1 -q -c 'drop view if exists app.public_cards' >/dev/null
psql "$URL" -v ON_ERROR_STOP=1 -q -c 'drop view if exists app.public_profiles' >/dev/null
for migration in "$MIGRATIONS"/*.sql; do
  run "$migration" >/dev/null 2>&1 || { echo "  FALHA na segunda passagem: $(basename "$migration")"; FAIL=$((FAIL + 1)); }
done
echo '  pronto'
# E no fim as vistas estão na forma atual, não na da 0001.
check 'depois da segunda passagem, public_profiles volta a ter o lead_form' \
  "$(sql "select count(*)::text from information_schema.columns
          where table_schema = 'app' and table_name = 'public_profiles' and column_name = 'lead_form'")" '1'
check 'e public_cards volta a ter o modo' \
  "$(sql "select count(*)::text from information_schema.columns
          where table_schema = 'app' and table_name = 'public_cards' and column_name = 'mode'")" '1'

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
echo '14. Inventário de cartões físicos (migração 0012; T-BE-26)'
# 14.1 As três tabelas existem, com RLS ativa e políticas só para o backend (regra 3).
check 'as três tabelas do inventário existem' \
  "$(sql "select count(*) from information_schema.tables where table_schema='app' and table_name in ('card_lots','card_units','card_assignments')")" \
  '3'
check 'RLS ativa nas três' \
  "$(sql "select count(*) from pg_class where relnamespace = 'app'::regnamespace and relname in ('card_lots','card_units','card_assignments') and relrowsecurity")" \
  '3'
check 'nenhuma política do inventário aponta a anon ou authenticated' \
  "$(sql "select count(*) from pg_policies where schemaname='app' and tablename in ('card_lots','card_units','card_assignments')
          and (roles::text like '%anon%' or roles::text like '%authenticated%' or roles::text = '{public}')")" \
  '0'

# 14.2 Dados de teste: um lote com duas unidades, duas organizações e um cartão de cada uma.
psql "$URL" -v ON_ERROR_STOP=1 -q <<'SQL' >/dev/null
delete from app.card_assignments where serial like 'T-INV-%';
delete from app.card_units where serial like 'T-INV-%';
delete from app.card_lots where reference = 'L-T-INV';
delete from app.cards where id in ('c_t_inv_a', 'c_t_inv_b');
delete from app.companies where id in ('co_t_inv_a', 'co_t_inv_b');
insert into app.companies (id, name, contact_email) values
  ('co_t_inv_a', 'Inv A', 'inv-a@exemplo.test'),
  ('co_t_inv_b', 'Inv B', 'inv-b@exemplo.test');
insert into app.cards (id, company_id, label, token, status) values
  ('c_t_inv_a', 'co_t_inv_a', 'Cartao A', 'TINVAAAAAAAAAAAAAAAAAA', 'active'),
  ('c_t_inv_b', 'co_t_inv_b', 'Cartao B', 'TINVBBBBBBBBBBBBBBBBBB', 'active');
insert into app.card_lots (id, reference, supplier, chip_model)
  values ('lot_t_inv', 'L-T-INV', 'Fornecedor T', 'NTAG215');
insert into app.card_units (id, lot_id, serial) values
  ('u_t_inv_1', 'lot_t_inv', 'T-INV-1'),
  ('u_t_inv_2', 'lot_t_inv', 'T-INV-2');
SQL
check 'o número de série é único dentro do lote' \
  "$(psql "$URL" -tAq -c "insert into app.card_units (lot_id, serial) values ('lot_t_inv', 'T-INV-1')" 2>&1 | grep -c 'duplicate key value')" \
  '1'
check 'e repete-se noutro lote sem problema' \
  "$(sql "with l as (insert into app.card_lots (reference, supplier, chip_model) values ('L-T-INV-2','F','NTAG213') returning id)
          insert into app.card_units (lot_id, serial) select id, 'T-INV-1' from l returning serial")" \
  'T-INV-1'

# 14.3 O que esta migração existe para garantir: a atribuição única, pela base de dados.
psql "$URL" -v ON_ERROR_STOP=1 -q -c "insert into app.card_assignments (id, unit_id, company_id, serial, lot_reference)
  values ('as_t_inv_1', 'u_t_inv_1', 'co_t_inv_a', 'T-INV-1', 'L-T-INV')" >/dev/null
check 'uma unidade não fica atribuída a duas organizações ao mesmo tempo' \
  "$(psql "$URL" -tAq -c "insert into app.card_assignments (unit_id, company_id, serial, lot_reference)
      values ('u_t_inv_1', 'co_t_inv_b', 'T-INV-1', 'L-T-INV')" 2>&1 | grep -c 'card_assignments_unit_ativa')" \
  '1'
psql "$URL" -v ON_ERROR_STOP=1 -q -c "update app.card_assignments set card_id = 'c_t_inv_a' where id = 'as_t_inv_1'" >/dev/null
psql "$URL" -v ON_ERROR_STOP=1 -q -c "insert into app.card_assignments (id, unit_id, company_id, serial, lot_reference)
  values ('as_t_inv_2', 'u_t_inv_2', 'co_t_inv_a', 'T-INV-2', 'L-T-INV')" >/dev/null
check 'um cartão não carrega duas unidades físicas ao mesmo tempo' \
  "$(psql "$URL" -tAq -c "update app.card_assignments set card_id = 'c_t_inv_a' where id = 'as_t_inv_2'" 2>&1 | grep -c 'card_assignments_card_ativo')" \
  '1'
# Fechada a atribuição, a mesma unidade volta a poder ser vendida — é o `where released_at is null`.
psql "$URL" -v ON_ERROR_STOP=1 -q -c "update app.card_assignments set released_at = now(), card_id = null where id = 'as_t_inv_1'" >/dev/null
check 'depois de devolvida, a unidade pode ser atribuída outra vez' \
  "$(sql "insert into app.card_assignments (unit_id, company_id, serial, lot_reference)
          values ('u_t_inv_1', 'co_t_inv_b', 'T-INV-1', 'L-T-INV') returning company_id")" \
  'co_t_inv_b'

# 14.4 Isolamento pela RLS, como o backend a usa.
LOTES_CLIENTE="$(backend_sql "
  begin;
  select set_config('app.company_id', 'co_t_inv_a', true);
  select count(*)::text from app.card_lots;
  commit;" | tail -1)"
check 'um cliente não lê os lotes da plataforma' "$LOTES_CLIENTE" '0'
UNIDADES_CLIENTE="$(backend_sql "
  begin;
  select set_config('app.company_id', 'co_t_inv_a', true);
  select count(*)::text from app.card_units;
  commit;" | tail -1)"
check 'nem as unidades, mesmo as que lhe foram vendidas' "$UNIDADES_CLIENTE" '0'
# A atribuição fechada da T-INV-1 continua a ser história da Inv A; a aberta dessa mesma unidade é agora da
# Inv B. A Inv A tem de ver a primeira e nunca a segunda.
ATRIB_A="$(backend_sql "
  begin;
  select set_config('app.company_id', 'co_t_inv_a', true);
  select coalesce(string_agg(serial, ',' order by serial), '-') from app.card_assignments where released_at is null;
  commit;" | tail -1)"
check 'mas lê as suas atribuições abertas' "$ATRIB_A" 'T-INV-2'
ATRIB_A_HIST="$(backend_sql "
  begin;
  select set_config('app.company_id', 'co_t_inv_a', true);
  select count(*)::text from app.card_assignments where released_at is not null;
  commit;" | tail -1)"
check 'e o seu histórico, que não desaparece ao devolver' "$ATRIB_A_HIST" '1'
ATRIB_A_ALHEIAS="$(backend_sql "
  begin;
  select set_config('app.company_id', 'co_t_inv_a', true);
  select count(*)::text from app.card_assignments where company_id <> 'co_t_inv_a';
  commit;" | tail -1)"
check 'e não lê nenhuma atribuição de outra organização' "$ATRIB_A_ALHEIAS" '0'
# Criar atribuições é da plataforma: o cliente não se vende unidades a si próprio.
# Sem ON_ERROR_STOP de propósito: aqui espera-se que o comando falhe, e com `pipefail` um psql que sai com
# erro derrubava o próprio teste.
backend_falha() { psql "$BACKEND_URL" -tAq -c "$1" 2>&1; }
CLIENTE_INSERE="$(backend_falha "
  begin;
  select set_config('app.company_id', 'co_t_inv_a', true);
  insert into app.card_assignments (unit_id, company_id, serial, lot_reference)
    values ('u_t_inv_2', 'co_t_inv_a', 'T-INV-X', 'L-T-INV');
  commit;" | grep -c 'row-level security' || true)"
check 'o cliente não cria atribuições (RLS de insert)' "$CLIENTE_INSERE" '1'
# E o operador lê tudo: é o registo da venda.
ATRIB_PLATAFORMA="$(backend_sql "
  begin;
  select set_config('app.is_platform_admin', 'true', true);
  select count(*)::text from app.card_assignments where lot_reference = 'L-T-INV';
  commit;" | tail -1)"
check 'o operador lê as atribuições das duas organizações' "$ATRIB_PLATAFORMA" '3'

# 14.5 A armadilha da ordem outra vez: a secção 13 reaplicou a 0011, que reescreveu a lista sem as ações
# do inventário. Reaplicar a 0012 por ordem repõe-nas.
check 'reaplicar só a 0011 tirou inventory.lot_created da lista' "$(acao_na_lista inventory.lot_created)" 'f'
run "$MIGRATIONS/0012_inventario_de_cartoes.sql" >/dev/null
check 'reaplicar a 0012 repõe inventory.lot_created' "$(acao_na_lista inventory.lot_created)" 't'
check 'e card.unit_linked também' "$(acao_na_lista card.unit_linked)" 't'
check 'e company.services_changed, da 0011, continua lá' "$(acao_na_lista company.services_changed)" 't'

# 14.6 NÃO DESTRUTIVA: `app.cards` e a vista pública ficaram como estavam.
check 'app.cards.company_id continua obrigatório (fronteira de isolamento intacta)' \
  "$(sql "select is_nullable from information_schema.columns where table_schema='app' and table_name='cards' and column_name='company_id'")" \
  'NO'
check 'public_cards continua igual depois da 0012' \
  "$(sql "select pg_get_viewdef('app.public_cards', true) like '%c.status = ''active''%co.status = ''active''%'")" \
  't'
check 'um cartão sem unidade física continua a existir e a responder' \
  "$(sql "select count(*) from app.cards c where c.id = 'c_t_inv_b' and not exists (select 1 from app.card_assignments a where a.card_id = c.id)")" \
  '1'

echo
echo '15. Acesso delegado aos dados privados (migração 0013; T-BE-27)'
# 15.1 A tabela, a função e o motivo obrigatório.
check 'app.access_grants existe com RLS ativa' \
  "$(sql "select relrowsecurity from pg_class where relnamespace = 'app'::regnamespace and relname = 'access_grants'")" \
  't'
check 'a função app.tem_delegacao existe e é stable' \
  "$(sql "select provolatile from pg_proc where pronamespace = 'app'::regnamespace and proname = 'tem_delegacao'")" \
  's'
check 'a função não é security definer (corre com os privilégios de quem chama)' \
  "$(sql "select prosecdef from pg_proc where pronamespace = 'app'::regnamespace and proname = 'tem_delegacao'")" \
  'f'

psql "$URL" -v ON_ERROR_STOP=1 -q <<'SQL' >/dev/null
delete from app.access_grants where company_id = 'co_t_inv_a';
delete from app.profiles where id = 'p_t_del';
delete from app.users where id = '00000000-0000-0000-0000-0000000dde01';
delete from auth.users where id = '00000000-0000-0000-0000-0000000dde01';
insert into auth.users (id, email, raw_app_meta_data, email_confirmed_at)
  values ('00000000-0000-0000-0000-0000000dde01', 'operador-del@exemplo.test',
          '{"role":"platform_admin"}', now());
insert into app.users (id, email, role, company_id, status, name)
  values ('00000000-0000-0000-0000-0000000dde01', 'operador-del@exemplo.test', 'platform_admin', null, 'active', 'Operador Del');
insert into app.profiles (id, company_id, display_name, slug)
  values ('p_t_del', 'co_t_inv_a', 'Perfil Privado', 'perfil-privado-del');
SQL
check 'um motivo com menos de 10 caracteres é recusado pela base de dados' \
  "$(psql "$URL" -tAq -c "insert into app.access_grants (company_id, grantee_id, grantee_email, reason, expires_at)
      values ('co_t_inv_a', '00000000-0000-0000-0000-0000000dde01', 'operador-del@exemplo.test', 'suporte', now() + interval '1 hour')" 2>&1 | grep -c 'violates check constraint')" \
  '1'

# 15.2 O comportamento que muda: sem delegação, o operador deixa de ler os dados privados.
SEM_DELEG="$(backend_sql "
  begin;
  select set_config('app.is_platform_admin', 'true', true);
  select set_config('app.user_id', '00000000-0000-0000-0000-0000000dde01', true);
  select count(*)::text from app.profiles where company_id = 'co_t_inv_a';
  commit;" | tail -1)"
check 'sem delegação, o operador não lê os perfis de um cliente' "$SEM_DELEG" '0'
psql "$URL" -v ON_ERROR_STOP=1 -q -c "insert into app.access_grants
    (id, company_id, grantee_id, grantee_email, created_by_email, reason, expires_at, created_by)
  values ('ag_t_del_1', 'co_t_inv_a', '00000000-0000-0000-0000-0000000dde01',
          'operador-del@exemplo.test', 'operador-del@exemplo.test',
          'Investigar o perfil duplicado comunicado no pedido 412.', now() + interval '2 hours',
          '00000000-0000-0000-0000-0000000dde01')" >/dev/null
COM_DELEG="$(backend_sql "
  begin;
  select set_config('app.is_platform_admin', 'true', true);
  select set_config('app.user_id', '00000000-0000-0000-0000-0000000dde01', true);
  select count(*)::text from app.profiles where company_id = 'co_t_inv_a';
  commit;" | tail -1)"
check 'com delegação ativa, lê' "$COM_DELEG" '1'
# Expirada e revogada não são delegações: é o que distingue isto de um acesso permanente.
psql "$URL" -v ON_ERROR_STOP=1 -q -c "update app.access_grants set expires_at = now() - interval '1 minute' where id = 'ag_t_del_1'" >/dev/null
EXPIRADA="$(backend_sql "
  begin;
  select set_config('app.is_platform_admin', 'true', true);
  select set_config('app.user_id', '00000000-0000-0000-0000-0000000dde01', true);
  select count(*)::text from app.profiles where company_id = 'co_t_inv_a';
  commit;" | tail -1)"
check 'uma delegação expirada não dá acesso' "$EXPIRADA" '0'
psql "$URL" -v ON_ERROR_STOP=1 -q -c "update app.access_grants set expires_at = now() + interval '2 hours', revoked_at = now() where id = 'ag_t_del_1'" >/dev/null
REVOGADA="$(backend_sql "
  begin;
  select set_config('app.is_platform_admin', 'true', true);
  select set_config('app.user_id', '00000000-0000-0000-0000-0000000dde01', true);
  select count(*)::text from app.profiles where company_id = 'co_t_inv_a';
  commit;" | tail -1)"
check 'uma delegação revogada também não' "$REVOGADA" '0'
# E a delegação é de uma organização, não de todas.
psql "$URL" -v ON_ERROR_STOP=1 -q -c "update app.access_grants set revoked_at = null where id = 'ag_t_del_1'" >/dev/null
psql "$URL" -v ON_ERROR_STOP=1 -q <<'SQL' >/dev/null
delete from app.profiles where id = 'p_t_del_b';
insert into app.profiles (id, company_id, display_name, slug)
  values ('p_t_del_b', 'co_t_inv_b', 'Perfil B', 'perfil-b-del');
SQL
AMBITO="$(backend_sql "
  begin;
  select set_config('app.is_platform_admin', 'true', true);
  select set_config('app.user_id', '00000000-0000-0000-0000-0000000dde01', true);
  select coalesce(string_agg(company_id, ','), '-') from app.profiles where id in ('p_t_del', 'p_t_del_b');
  commit;" | tail -1)"
check 'a delegação dá acesso só à organização indicada' "$AMBITO" 'co_t_inv_a'

# A organização lê o email de quem acedeu a partir da própria delegação — sem isto, um `join app.users`
# escondia-lhe o operador (ele não é da organização dela) e a delegação desaparecia da lista.
EMAIL_VISTO="$(backend_sql "
  begin;
  select set_config('app.company_id', 'co_t_inv_a', true);
  select coalesce(string_agg(grantee_email, ','), '-') from app.access_grants where company_id = 'co_t_inv_a';
  commit;" | tail -1)"
check 'a organização lê o email de quem lhe acedeu, sem ler a tabela de contas' "$EMAIL_VISTO" 'operador-del@exemplo.test'
CONTAS_VISTAS="$(backend_sql "
  begin;
  select set_config('app.company_id', 'co_t_inv_a', true);
  select count(*)::text from app.users where id = '00000000-0000-0000-0000-0000000dde01';
  commit;" | tail -1)"
check 'e continua a não ver a conta do operador (é por isso que o email está desnormalizado)' "$CONTAS_VISTAS" '0'

# 15.3 O cliente continua a ler os seus dados como antes — a delegação não substituiu a regra normal.
CLIENTE_PROPRIO="$(backend_sql "
  begin;
  select set_config('app.company_id', 'co_t_inv_a', true);
  select count(*)::text from app.profiles where company_id = 'co_t_inv_a';
  commit;" | tail -1)"
check 'o cliente continua a ler os seus próprios perfis' "$CLIENTE_PROPRIO" '1'
CLIENTE_ALHEIO="$(backend_sql "
  begin;
  select set_config('app.company_id', 'co_t_inv_a', true);
  select count(*)::text from app.profiles where company_id = 'co_t_inv_b';
  commit;" | tail -1)"
check 'e não lê os de outra organização' "$CLIENTE_ALHEIO" '0'

# 15.4 Dados de operação: o operador mantém o acesso (senão não há suporte nem faturação).
OPERACAO="$(backend_sql "
  begin;
  select set_config('app.is_platform_admin', 'true', true);
  select count(*)::text from app.cards where company_id in ('co_t_inv_a', 'co_t_inv_b');
  commit;" | tail -1)"
check 'o operador continua a ver os cartões vendidos (dados de operação)' "$OPERACAO" '2'

# 15.5 Transparência: a organização vê as delegações sobre si, e o cliente não se concede acesso nenhum.
VE_DELEGACAO="$(backend_sql "
  begin;
  select set_config('app.company_id', 'co_t_inv_a', true);
  select count(*)::text from app.access_grants where company_id = 'co_t_inv_a';
  commit;" | tail -1)"
check 'o cliente vê as delegações sobre os seus dados' "$VE_DELEGACAO" '1'
CLIENTE_CONCEDE="$(backend_falha "
  begin;
  select set_config('app.company_id', 'co_t_inv_a', true);
  insert into app.access_grants (company_id, grantee_id, grantee_email, reason, expires_at)
    values ('co_t_inv_a', '00000000-0000-0000-0000-0000000dde01', 'operador-del@exemplo.test',
            'Motivo qualquer bastante longo.', now() + interval '1 hour');
  commit;" | grep -c 'row-level security' || true)"
check 'o cliente não concede delegações (RLS de escrita)' "$CLIENTE_CONCEDE" '1'

# 15.6 Mutação de controlo: sem a função na política, o operador voltaria a ler tudo — é a política que decide.
psql "$URL" -v ON_ERROR_STOP=1 -q <<'SQL' >/dev/null
drop policy if exists profiles_rw on app.profiles;
create policy profiles_rw on app.profiles for all to app_backend
  using (current_setting('app.is_platform_admin', true) = 'true' or company_id = current_setting('app.company_id', true))
  with check (current_setting('app.is_platform_admin', true) = 'true' or company_id = current_setting('app.company_id', true));
SQL
MUTACAO="$(backend_sql "
  begin;
  select set_config('app.is_platform_admin', 'true', true);
  select count(*)::text from app.profiles where company_id = 'co_t_inv_b';
  commit;" | tail -1)"
check 'mutação: com a política antiga o operador lê tudo (é esta política que decide)' "$MUTACAO" '1'
run "$MIGRATIONS/0013_acesso_delegado.sql" >/dev/null
DEPOIS="$(backend_sql "
  begin;
  select set_config('app.is_platform_admin', 'true', true);
  select count(*)::text from app.profiles where company_id = 'co_t_inv_b';
  commit;" | tail -1)"
check 'e a 0013 repõe o acesso delegado' "$DEPOIS" '0'

# 15.7 Lista fechada e vista pública: as ações novas entram, e nada do que estava foi tocado.
check 'access.granted está na lista' "$(acao_na_lista access.granted)" 't'
check 'access.revoked também' "$(acao_na_lista access.revoked)" 't'
check 'e inventory.unit_assigned, da 0012, continua lá' "$(acao_na_lista inventory.unit_assigned)" 't'
# `lead_form` entrou com a 0015 (T-BE-30) e é o único campo novo: diz se o formulário aparece, e nada mais.
check 'public_profiles continua a expor só os campos públicos' \
  "$(sql "select string_agg(column_name, ',' order by column_name) from information_schema.columns
          where table_schema = 'app' and table_name = 'public_profiles'")" \
  'bio,company,contacts,display_name,lead_form,photo_url,profile_id,slug,social_links,theme,title'
# A página pública não depende da delegação: a vista corre com os privilégios do dono.
check 'a vista pública não é afetada pela nova política (security_invoker desligado)' \
  "$(sql "select coalesce((select option_value from pg_options_to_table(c.reloptions) where option_name = 'security_invoker'), 'off')
          from pg_class c where c.relnamespace = 'app'::regnamespace and c.relname = 'public_profiles'")" \
  'off'

psql "$URL" -v ON_ERROR_STOP=1 -q <<'SQL' >/dev/null
delete from app.access_grants where company_id in ('co_t_inv_a', 'co_t_inv_b');
delete from app.profiles where id in ('p_t_del', 'p_t_del_b');
delete from app.users where id = '00000000-0000-0000-0000-0000000dde01';
delete from auth.users where id = '00000000-0000-0000-0000-0000000dde01';
delete from app.card_assignments where lot_reference like 'L-T-INV%';
delete from app.card_units where lot_id in (select id from app.card_lots where reference like 'L-T-INV%');
delete from app.card_lots where reference like 'L-T-INV%';
delete from app.cards where id in ('c_t_inv_a', 'c_t_inv_b');
delete from app.companies where id in ('co_t_inv_a', 'co_t_inv_b');
SQL

echo
echo '16. Modo de redirecionamento do cartão (migração 0014; T-BE-29)'
# A armadilha da ordem outra vez: a secção 15 reaplicou a 0013, que reescreveu a lista de ações sem as da
# 0014. Reaplicar por ordem crescente repõe-nas — é esta a razão de as secções seguintes fazerem o mesmo.
check 'reaplicar só a 0013 tirou card.redirect_set da lista' "$(acao_na_lista card.redirect_set)" 'f'
run "$MIGRATIONS/0014_modo_de_redirecionamento.sql" >/dev/null
check 'reaplicar a 0014 repõe card.redirect_set' "$(acao_na_lista card.redirect_set)" 't'

# 16.1 Compatibilidade com os cartões já gravados: nenhum token muda e todos ficam em modo perfil.
psql "$URL" -v ON_ERROR_STOP=1 -q <<'SQL' >/dev/null
delete from app.cards where id in ('c_t_red_a');
delete from app.companies where id = 'co_t_red';
insert into app.companies (id, name, contact_email) values ('co_t_red', 'Cliente Redir', 'r@exemplo.test');
insert into app.cards (id, company_id, label, token, status)
  values ('c_t_red_a', 'co_t_red', 'Cartão em circulação', 'AAAAAAAAAAAAAAAAAAAAAA', 'active');
SQL
check 'um cartão criado sem modo fica em modo perfil' \
  "$(sql "select mode from app.cards where id = 'c_t_red_a'")" 'profile'
check 'e sem destino nenhum' \
  "$(sql "select redirect_url is null from app.cards where id = 'c_t_red_a'")" 't'

# 16.2 O estado incoerente não entra: modo de redirecionamento exige destino.
check 'modo redirect sem destino é recusado pela base de dados' \
  "$(psql "$URL" -q -c "update app.cards set mode = 'redirect' where id = 'c_t_red_a'" 2>&1 |
     grep -c 'cards_redirect_coerente' || true)" '1'
# O contrário é permitido de propósito: guardar o destino poupa reescrevê-lo ao voltar atrás.
check 'modo perfil com destino guardado é permitido' \
  "$(sql "update app.cards set redirect_url = 'https://exemplo.co.mz/loja' where id = 'c_t_red_a';
          select mode from app.cards where id = 'c_t_red_a'")" 'profile'
check 'e daí já passa a redirect' \
  "$(sql "update app.cards set mode = 'redirect' where id = 'c_t_red_a';
          select mode from app.cards where id = 'c_t_red_a'")" 'redirect'
check 'o token do cartão não foi tocado por nada disto' \
  "$(sql "select token from app.cards where id = 'c_t_red_a'")" 'AAAAAAAAAAAAAAAAAAAAAA'

# 16.3 A vista pública passa o modo e o destino, e continua a filtrar o que filtrava.
check 'public_cards expõe o modo e o destino' \
  "$(sql "select string_agg(column_name, ',' order by column_name) from information_schema.columns
          where table_schema = 'app' and table_name = 'public_cards'
            and column_name in ('mode', 'redirect_url')")" \
  'mode,redirect_url'
check 'e continua a filtrar por cartão e empresa ativos' \
  "$(sql "select pg_get_viewdef('app.public_cards', true) like '%c.status = ''active''%co.status = ''active''%'")" \
  't'

# 16.4 A lista de domínios aprovados é da plataforma: o cliente lê, não escreve.
check 'redirect_domains existe com RLS' \
  "$(sql "select relrowsecurity from pg_class where relnamespace = 'app'::regnamespace and relname = 'redirect_domains'")" \
  't'
check 'a escrita na lista é só da plataforma' \
  "$(sql "select count(*)::text from pg_policies where schemaname = 'app' and tablename = 'redirect_domains'
            and cmd <> 'SELECT' and qual like '%is_platform_admin%'")" '1'
check 'card.redirect_set está na lista fechada' "$(acao_na_lista card.redirect_set)" 't'
check 'redirect.domain_added também' "$(acao_na_lista redirect.domain_added)" 't'

echo
echo '17. Captação de contactos (migração 0015; T-BE-30)'
run "$MIGRATIONS/0015_captacao_de_contactos.sql" >/dev/null
# 17.1 O serviço nasce não contratado: ninguém o ganha sem o pedir.
check 'o serviço leads não é contratado por omissão' \
  "$(sql "select default_contracted from app.services where slug = 'leads'")" 'f'
check 'e a organização criada antes da 0015 não o tem' \
  "$(sql "select count(*)::text from app.company_services where company_id = 'co_t_red' and service = 'leads'")" '0'
# 17.2 Um contacto sem email nem telefone não é um contacto.
psql "$URL" -v ON_ERROR_STOP=1 -q <<'SQL' >/dev/null
delete from app.leads where company_id = 'co_t_red';
delete from app.profiles where id = 'p_t_lead';
insert into app.profiles (id, company_id, slug, display_name)
  values ('p_t_lead', 'co_t_red', 'perfil-lead', 'Perfil Lead');
SQL
check 'um contacto sem email nem telefone é recusado' \
  "$(psql "$URL" -q -c "insert into app.leads (company_id, profile_id, name) values ('co_t_red', 'p_t_lead', 'Sem Contacto')" 2>&1 |
     grep -c 'leads_tem_contacto' || true)" '1'
check 'com email é aceite' \
  "$(sql "insert into app.leads (company_id, profile_id, name, email)
            values ('co_t_red', 'p_t_lead', 'Com Email', 'cliente@exemplo.test');
          select status from app.leads where company_id = 'co_t_red'")" 'new'

# 17.3 O formulário só aparece onde o serviço está contratado: a vista cruza as duas condições.
check 'o interruptor do perfil nasce desligado' \
  "$(sql "select lead_form from app.profiles where id = 'p_t_lead'")" 'f'
check 'com o interruptor ligado mas o serviço por contratar, a vista diz que não' \
  "$(sql "update app.profiles set lead_form = true where id = 'p_t_lead';
          select coalesce((select lead_form from app.public_profiles where profile_id = 'p_t_lead'), false)")" 'f'
check 'e com o serviço contratado passa a dizer que sim' \
  "$(sql "insert into app.company_services (company_id, service) values ('co_t_red', 'leads')
            on conflict do nothing;
          select coalesce((select lead_form from app.public_profiles where profile_id = 'p_t_lead'), false)")" 't'

# 17.4 Eventos e auditoria: as listas fechadas crescem sem perder o que lá estava.
check 'lead_submitted está na lista fechada dos eventos' \
  "$(sql "select position('lead_submitted' in pg_get_constraintdef(oid))::int > 0 from pg_constraint
          where conrelid = 'app.analytics_events'::regclass and conname = 'analytics_events_type_check'")" 't'
check 'e os eventos antigos continuam lá' \
  "$(sql "select position('vcf_download' in pg_get_constraintdef(oid))::int > 0 from pg_constraint
          where conrelid = 'app.analytics_events'::regclass and conname = 'analytics_events_type_check'")" 't'
check 'lead.status_changed está na lista da auditoria' "$(acao_na_lista lead.status_changed)" 't'
check 'e card.redirect_set, da 0014, continua lá' "$(acao_na_lista card.redirect_set)" 't'

echo
echo '18. Domínios próprios (migração 0016; T-BE-31)'
run "$MIGRATIONS/0016_dominios_proprios.sql" >/dev/null
check 'o serviço custom_domain não é contratado por omissão' \
  "$(sql "select default_contracted from app.services where slug = 'custom_domain'")" 'f'
psql "$URL" -v ON_ERROR_STOP=1 -q <<'SQL' >/dev/null
delete from app.custom_domains where company_id = 'co_t_red';
insert into app.custom_domains (company_id, profile_id, hostname)
  values ('co_t_red', 'p_t_lead', 'cartao.exemplo.co.mz');
SQL
# O nome é guardado tal e qual: quem normaliza é o contrato partilhado, e a base de dados recusa o resto.
check 'um nome com maiúsculas é recusado pela base de dados' \
  "$(psql "$URL" -q -c "insert into app.custom_domains (company_id, profile_id, hostname)
       values ('co_t_red', 'p_t_lead', 'Outro.Exemplo.CO.MZ')" 2>&1 |
     grep -c 'custom_domains_hostname_check' || true)" '1'
check 'nasce por verificar' \
  "$(sql "select status from app.custom_domains where company_id = 'co_t_red'")" 'pending'
check 'e com um segredo de verificação gerado pela base de dados' \
  "$(sql "select length(verification) from app.custom_domains where company_id = 'co_t_red'")" '32'
check 'o mesmo domínio não se regista duas vezes' \
  "$(psql "$URL" -q -c "insert into app.custom_domains (company_id, profile_id, hostname)
       values ('co_t_red', 'p_t_lead', 'cartao.exemplo.co.mz')" 2>&1 | grep -ci 'duplicate key\|unique' || true)" '1'

# 18.2 A vista pública dos domínios devolve só o endereço do perfil, e só de domínios verificados.
check 'public_hosts expõe apenas o domínio e o endereço do perfil' \
  "$(sql "select string_agg(column_name, ',' order by column_name) from information_schema.columns
          where table_schema = 'app' and table_name = 'public_hosts'")" \
  'hostname,slug'
check 'um domínio por verificar não aparece na vista pública' \
  "$(sql "select count(*)::text from app.public_hosts where hostname = 'cartao.exemplo.co.mz'")" '0'
check 'depois de verificado, aparece' \
  "$(sql "update app.custom_domains set status = 'verified', verified_at = now() where company_id = 'co_t_red';
          select slug from app.public_hosts where hostname = 'cartao.exemplo.co.mz'")" 'perfil-lead'
check 'e deixa de aparecer se a organização for desativada' \
  "$(sql "update app.companies set status = 'inactive' where id = 'co_t_red';
          select count(*)::text from app.public_hosts where hostname = 'cartao.exemplo.co.mz'")" '0'
sql "update app.companies set status = 'active' where id = 'co_t_red'" >/dev/null
check 'domain.verified está na lista da auditoria' "$(acao_na_lista domain.verified)" 't'

echo
echo '19. Faturação e pagamentos (migração 0017; T-BE-32)'
run "$MIGRATIONS/0017_faturacao_e_pagamentos.sql" >/dev/null
check 'um valor não positivo é recusado' \
  "$(psql "$URL" -q -c "insert into app.invoices (company_id, reference, description, amount_cents)
       values ('co_t_red', 'FT-T-0001', 'Mensalidade de teste', 0)" 2>&1 |
     grep -c 'amount_cents' || true)" '1'
check 'a moeda é fixa em MZN' \
  "$(psql "$URL" -q -c "insert into app.invoices (company_id, reference, description, amount_cents, currency)
       values ('co_t_red', 'FT-T-0002', 'Mensalidade de teste', 150000, 'USD')" 2>&1 |
     grep -c 'currency' || true)" '1'
check 'uma fatura válida nasce emitida' \
  "$(sql "insert into app.invoices (company_id, reference, description, amount_cents)
            values ('co_t_red', 'FT-T-0003', 'Mensalidade de teste', 150000);
          select status from app.invoices where reference = 'FT-T-0003'")" 'issued'
check 'a referência é única em toda a plataforma' \
  "$(psql "$URL" -q -c "insert into app.invoices (company_id, reference, description, amount_cents)
       values ('co_t_red', 'FT-T-0003', 'Outra', 100)" 2>&1 | grep -ci 'duplicate key\|unique' || true)" '1'
# O histórico do que foi faturado não se apaga com o cliente (regra 11).
check 'apagar o cliente com faturas é recusado (on delete restrict)' \
  "$(psql "$URL" -q -c "delete from app.companies where id = 'co_t_red'" 2>&1 |
     grep -ci 'foreign key\|violates' || true)" '1'
check 'um pagamento com valor não positivo é recusado' \
  "$(psql "$URL" -q -c "insert into app.payments (invoice_id, company_id, method, amount_cents)
       select id, company_id, 'mpesa', 0 from app.invoices where reference = 'FT-T-0003'" 2>&1 |
     grep -c 'amount_cents' || true)" '1'
check 'um método fora da lista fechada é recusado' \
  "$(psql "$URL" -q -c "insert into app.payments (invoice_id, company_id, method, amount_cents)
       select id, company_id, 'bitcoin', 1000 from app.invoices where reference = 'FT-T-0003'" 2>&1 |
     grep -c 'method' || true)" '1'
check 'um pagamento por M-Pesa é aceite e guardado em centavos' \
  "$(sql "insert into app.payments (invoice_id, company_id, method, reference, amount_cents)
            select id, company_id, 'mpesa', 'PP-T-0001', 50000 from app.invoices where reference = 'FT-T-0003';
          select sum(amount_cents)::text from app.payments
            where invoice_id = (select id from app.invoices where reference = 'FT-T-0003')")" '50000'

# 19.2 RLS: ler é da própria organização ou da plataforma; escrever é só da plataforma.
check 'a escrita nas faturas é só da plataforma' \
  "$(sql "select count(*)::text from pg_policies where schemaname = 'app' and tablename = 'invoices'
            and cmd <> 'SELECT' and qual like '%is_platform_admin%' and qual not like '%company_id%'")" '1'
check 'e a leitura chega à própria organização' \
  "$(sql "select count(*)::text from pg_policies where schemaname = 'app' and tablename = 'invoices'
            and cmd = 'SELECT' and qual like '%app.company_id%'")" '1'
check 'invoice.issued está na lista da auditoria' "$(acao_na_lista invoice.issued)" 't'
check 'payment.recorded também' "$(acao_na_lista payment.recorded)" 't'
check 'e lead.deleted, da 0015, continua lá' "$(acao_na_lista lead.deleted)" 't'
check 'e access.granted, da 0013, também' "$(acao_na_lista access.granted)" 't'

psql "$URL" -v ON_ERROR_STOP=1 -q <<'SQL' >/dev/null
delete from app.payments where company_id = 'co_t_red';
delete from app.invoices where company_id = 'co_t_red';
delete from app.custom_domains where company_id = 'co_t_red';
delete from app.leads where company_id = 'co_t_red';
delete from app.company_services where company_id = 'co_t_red';
delete from app.profiles where id = 'p_t_lead';
delete from app.cards where id = 'c_t_red_a';
delete from app.redirect_domains where domain = 'exemplo-de-teste.co.mz';
delete from app.companies where id = 'co_t_red';
SQL

echo
if [ "$FAIL" -eq 0 ]; then
  echo 'Todas as verificações passaram.'
else
  echo "$FAIL verificação(ões) falharam."
fi
[ "$FAIL" -eq 0 ]

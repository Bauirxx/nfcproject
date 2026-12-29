#!/usr/bin/env bash
# Cluster PostgreSQL temporário com o substituto mínimo do Supabase e as migrações aplicadas.
# Usado por `scripts/test-migrations.sh` e por `scripts/test-integration.sh`.
#
# Não é para correr diretamente: faz-se `source scripts/lib/postgres-temporario.sh` e chama-se
#   pg_temporario_arrancar [porta]   -> define PG_URL e PG_DIR; registra a paragem no trap EXIT
#   pg_supabase_substituto "$PG_URL" -> papéis, schema `auth` e `storage.buckets`; define PG_BACKEND_PASSWORD
#   pg_migracoes "$PG_URL"           -> aplica supabase/migrations/*.sql por ordem
#
# O Supabase traz coisas que não existem num PostgreSQL normal (o schema `auth`, o `storage`, os papéis
# `anon`/`authenticated`/`service_role`). O que as migrações usam é criado aqui como substituto mínimo, e
# nada mais: se uma migração passar a depender de outra coisa do Supabase, falha aqui — que é o sítio certo
# para descobrir isso. A Supabase avisa que o schema `auth` lhe pertence e pode mudar; o substituto tem só
# as colunas que as nossas migrações leem.

# Levanta um cluster novo numa pasta temporária, a escutar em 127.0.0.1 (o cliente `pg` do Node liga por
# TCP). Define PG_URL e PG_DIR e apaga tudo à saída do script que o chamou.
# Primeira porta livre a partir de `$1` (no máximo 50 acima). A porta fixa deixou de ser segura: com o
# stack em Docker (ADR-0029) ou com um contentor de outro projeto a correr, a porta pode estar ocupada, e
# o `pg_ctl` falhava com «could not start server» sem dizer porquê.
#
# O teste é uma tentativa de ligação por `/dev/tcp` (do bash, sem precisar de `nc` nem de `lsof`): se a
# ligação for aceite, está alguém lá.
pg_porta_livre() {
  local porta="${1:-55432}" limite=$(( ${1:-55432} + 50 ))
  while [ "$porta" -lt "$limite" ]; do
    if ! (exec 3<>"/dev/tcp/127.0.0.1/$porta") 2>/dev/null; then
      echo "$porta"
      return 0
    fi
    porta=$((porta + 1))
  done
  echo "Nenhuma porta livre entre ${1:-55432} e $limite." >&2
  return 1
}

pg_temporario_arrancar() {
  local pedida="${1:-55432}"
  local porta
  porta="$(pg_porta_livre "$pedida")" || return 1
  [ "$porta" = "$pedida" ] || echo "  (a porta $pedida está ocupada; a usar a $porta)"
  # O PostgreSQL do Homebrew é keg-only: não está no PATH por omissão.
  local candidato
  for candidato in /opt/homebrew/opt/postgresql@17/bin /usr/local/opt/postgresql@17/bin; do
    [ -x "$candidato/initdb" ] && PATH="$candidato:$PATH"
  done
  command -v initdb >/dev/null || {
    echo 'Falta o servidor PostgreSQL 17 (initdb). No macOS: brew install postgresql@17' >&2
    return 1
  }
  PG_DIR="$(mktemp -d)"
  # shellcheck disable=SC2064
  trap "pg_temporario_parar" EXIT
  initdb -D "$PG_DIR/data" -U postgres --auth=trust -E UTF8 >"$PG_DIR/initdb.log" 2>&1
  pg_ctl -D "$PG_DIR/data" -o "-p $porta -k $PG_DIR -c listen_addresses=127.0.0.1" \
    -l "$PG_DIR/pg.log" start >/dev/null || {
    echo "O PostgreSQL temporário não arrancou na porta $porta. Log:" >&2
    tail -20 "$PG_DIR/pg.log" >&2 2>/dev/null || true
    return 1
  }
  PG_URL="postgresql://postgres@127.0.0.1:$porta/postgres"
  export PG_URL PG_DIR
}

pg_temporario_parar() {
  [ -n "${PG_DIR:-}" ] || return 0
  pg_ctl -D "$PG_DIR/data" stop -m immediate >/dev/null 2>&1 || true
  rm -rf "$PG_DIR"
}

# Papéis e schemas que as migrações esperam encontrar já criados pelo Supabase.
#
# O `app_backend` leva `login` e uma password **gerada por execução**: não há nenhum literal com aspeto de
# segredo no repositório (regra 9), e o papel só existe dentro de um cluster que se apaga no fim. A password
# é definida sempre com `alter role`, não só à criação: no CI os dois scripts partilham o mesmo serviço
# PostgreSQL, por isso o papel já existe quando o segundo corre.
pg_supabase_substituto() {
  # `od -N16` lê exatamente 16 bytes e termina: com `tr` a ler /dev/urandom até um `head` o fechar, o
  # SIGPIPE faz o `pipefail` abortar o script sem mensagem nenhuma.
  PG_BACKEND_PASSWORD="$(od -An -tx1 -N16 /dev/urandom | tr -d ' \n')"
  export PG_BACKEND_PASSWORD
  psql "$1" -v ON_ERROR_STOP=1 -q -v senha="$PG_BACKEND_PASSWORD" <<'SQL'
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'app_backend') then create role app_backend login; end if;
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role; end if;
end $$;
-- Fora do bloco `do $$`: o psql não substitui variáveis dentro de dollar-quoting.
alter role app_backend login password :'senha';
create schema if not exists auth;
create table if not exists auth.users (
  id uuid primary key default gen_random_uuid(),
  email text,
  raw_app_meta_data jsonb default '{}'::jsonb,
  email_confirmed_at timestamptz,
  deleted_at timestamptz,
  created_at timestamptz not null default now()
);
create schema if not exists storage;
create table if not exists storage.buckets (
  id text primary key, name text not null, public boolean not null default false,
  file_size_limit bigint, allowed_mime_types text[]
);
SQL
}

# Deixa cair as vistas públicas, pela dependente primeiro.
#
# `create or replace view` **não pode retirar colunas**, e as vistas foram crescendo (a 0014 acrescentou
# `mode` e `redirect_url`, a 0015 acrescentou `lead_form`). Reaplicar a 0001 por cima da vista atual falha
# com «cannot drop columns from view». Deixá-las cair antes faz a 0001 recriar a forma antiga, e as
# migrações seguintes voltam a pô-las na forma atual — que é precisamente a razão de a regra ser aplicar
# sempre por ordem crescente, desde a primeira.
#
# Numa base limpa isto não faz nada. O `scripts/test-migrations.sh` chama a mesma função antes da segunda
# passagem: a regra vive aqui para os dois caminhos não voltarem a divergir, como divergiram até 2026-12-28.
pg_largar_vistas_publicas() {
  local url="$1"
  psql "$url" -q -c 'drop view if exists app.public_hosts' >/dev/null 2>&1 || true
  psql "$url" -q -c 'drop view if exists app.public_cards' >/dev/null 2>&1 || true
  psql "$url" -q -c 'drop view if exists app.public_profiles' >/dev/null 2>&1 || true
}

# Aplica as migrações por ordem de nome. Devolve erro no primeiro ficheiro que falhe.
pg_migracoes() {
  local url="$1" migracao
  pg_largar_vistas_publicas "$url"
  for migracao in supabase/migrations/*.sql; do
    psql "$url" -v ON_ERROR_STOP=1 -q -f "$migracao" >/dev/null || {
      echo "Falhou a migração $(basename "$migracao")" >&2
      return 1
    }
  done
}

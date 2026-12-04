#!/usr/bin/env bash
# Restaura uma cópia cifrada do NFC Business num projeto Supabase (ADR-0022, teste mensal de restauro).
# Equivalente ao restore-db.ps1 para macOS e Linux. Procedimento em docs/backup.md.
#
# Pensado para o TESTE DE RESTAURO num projeto Supabase separado, nunca em produção por engano:
# - recusa o projeto de produção, salvo --allow-production (só num incidente real, ver docs/backup.md);
# - o projeto de destino já tem de ter as migrações supabase/migrations/0001 a 000N aplicadas (schema,
#   papéis, grants, RLS e pg_cron), porque só os DADOS são restaurados (schemas app e auth).
#
# O ficheiro decifrado fica numa pasta temporária só durante o restauro e é apagado no fim.
#
# Exemplo:
#   ./scripts/backup/restore-db.sh --backup "$HOME/nfc-backups/nfc-business-20261120-1200.dump.gpg" \
#     --db-url 'postgresql://postgres.<ref-de-teste>@aws-0-eu-west-1.pooler.supabase.com:5432/postgres'

set -euo pipefail
umask 077

BACKUP=""
DB_URL=""
PG_BIN="${PG_BIN:-}"
GPG_BIN="${GPG:-gpg}"
PRODUCTION_REF="ughsgiqolymjyzdjkpks"
ALLOW_PRODUCTION=0

die() { printf 'Erro: %s\n' "$1" >&2; exit 1; }

usage() {
  sed -n '2,16p' "$0" | sed 's/^# \{0,1\}//'
}

while [ $# -gt 0 ]; do
  case "$1" in
    --backup)            BACKUP="${2:-}"; shift 2 ;;
    --db-url)            DB_URL="${2:-}"; shift 2 ;;
    --pg-bin)            PG_BIN="${2:-}"; shift 2 ;;
    --gpg)               GPG_BIN="${2:-}"; shift 2 ;;
    --production-ref)    PRODUCTION_REF="${2:-}"; shift 2 ;;
    --allow-production)  ALLOW_PRODUCTION=1; shift ;;
    -h|--help)           usage; exit 0 ;;
    *)                   die "opção desconhecida: $1 (use --help)" ;;
  esac
done

SCRIPT_DIR=$(cd -- "$(dirname -- "$0")" && pwd)
REPO_ROOT=$(cd -- "$SCRIPT_DIR/../.." && pwd)
CA_FILE="$REPO_ROOT/apps/api/certs/supabase-ca.crt"

[ -n "$BACKUP" ] || die 'falta --backup (o ficheiro .dump.gpg).'
[ -n "$DB_URL" ] || die 'falta --db-url do projeto de DESTINO.'
[ -f "$BACKUP" ] || die "cópia não encontrada: $BACKUP"
[ -f "$CA_FILE" ] || die "Certificado da CA do Supabase não encontrado em $CA_FILE."

if printf '%s' "$DB_URL" | grep -Eq '://[^/@]+:[^/@]+@'; then
  die 'O URL não pode levar a palavra-passe: ela é pedida a seguir.'
fi
if printf '%s' "$DB_URL" | grep -qF "$PRODUCTION_REF" && [ "$ALLOW_PRODUCTION" -ne 1 ]; then
  die 'Este é o projeto de PRODUÇÃO. O teste de restauro faz-se num projeto separado. Num incidente real, use --allow-production (docs/backup.md).'
fi

find_pg() {
  name="$1"
  if [ -n "$PG_BIN" ]; then printf '%s/%s' "$PG_BIN" "$name"; return 0; fi
  if command -v "$name" >/dev/null 2>&1; then command -v "$name"; return 0; fi
  for d in /opt/homebrew/opt/postgresql@17/bin /usr/local/opt/postgresql@17/bin \
           /Applications/Postgres.app/Contents/Versions/17/bin /usr/lib/postgresql/17/bin; do
    if [ -x "$d/$name" ]; then printf '%s/%s' "$d" "$name"; return 0; fi
  done
  return 1
}

PG_RESTORE=$(find_pg pg_restore) || die 'pg_restore não encontrado. Instale o PostgreSQL 17 (macOS: brew install postgresql@17) ou indique --pg-bin.'
[ -x "$PG_RESTORE" ] || die "pg_restore não é executável: $PG_RESTORE"
command -v "$GPG_BIN" >/dev/null 2>&1 || [ -x "$GPG_BIN" ] || die "gpg não encontrado ($GPG_BIN). macOS: brew install gnupg."

sha256_of() {
  if command -v shasum >/dev/null 2>&1; then shasum -a 256 "$1" | awk '{print $1}'
  else sha256sum "$1" | awk '{print $1}'; fi
}

# O gpg-agent precisa de saber qual é o terminal para o pinentry poder pedir a frase-passe; sem isto
# falha com «problem with the agent: Inappropriate ioctl for device».
if [ -z "${GPG_TTY:-}" ]; then
  if GPG_TTY=$(tty 2>/dev/null); then export GPG_TTY; else unset GPG_TTY; fi
fi
if command -v gpg-connect-agent >/dev/null 2>&1; then
  gpg-connect-agent updatestartuptty /bye >/dev/null 2>&1 || true
fi

CHECKSUM_FILE="$BACKUP.sha256"
if [ -f "$CHECKSUM_FILE" ]; then
  EXPECTED=$(awk '{print $1}' "$CHECKSUM_FILE" | head -1)
  ACTUAL=$(sha256_of "$BACKUP")
  [ "$EXPECTED" = "$ACTUAL" ] || die 'O SHA-256 não coincide: a cópia está danificada ou foi alterada.'
  printf 'SHA-256 verificado.\n'
else
  printf 'Aviso: sem ficheiro .sha256, a integridade não foi verificada.\n' >&2
fi

WORK=$(mktemp -d "${TMPDIR:-/tmp}/nfc-restore-XXXXXX")
chmod 700 "$WORK"
# A cópia decifrada tem dados pessoais e os hashes das palavras-passe: apagar sempre, mesmo com erro ou Ctrl+C.
cleanup() { rm -rf "$WORK"; }
trap cleanup EXIT INT TERM

PLAIN="$WORK/backup.dump"

printf 'Palavra-passe da base de dados de destino (postgres): '
IFS= read -rs DB_PASSWORD
printf '\n'
[ -n "$DB_PASSWORD" ] || die 'palavra-passe vazia.'

"$GPG_BIN" --decrypt --output "$PLAIN" "$BACKUP" \
  || die 'não foi possível decifrar (frase-passe errada ou ficheiro danificado).'

# Contas primeiro (as tabelas de app referem utilizadores), depois os dados do produto.
# As versões internas do Supabase Auth (auth.schema_migrations) já existem no destino: ficam de fora.
for schema in auth app; do
  printf 'A restaurar os dados do schema %s...\n' "$schema"
  "$PG_RESTORE" --list --data-only --schema="$schema" "$PLAIN" > "$WORK/$schema.full" \
    || die "não foi possível ler o conteúdo da cópia (schema $schema)."
  grep -v 'schema_migrations' "$WORK/$schema.full" > "$WORK/$schema.list" || true
  PGPASSWORD="$DB_PASSWORD" PGSSLMODE=verify-full PGSSLROOTCERT="$CA_FILE" \
    "$PG_RESTORE" --data-only --no-owner --no-privileges --exit-on-error \
    --use-list="$WORK/$schema.list" --dbname="$DB_URL" "$PLAIN" \
    || die "o restauro do schema $schema falhou."
done

DB_PASSWORD=""
unset DB_PASSWORD
printf 'Restauro concluído. Verifique as contagens (docs/backup.md, secção 4).\n'

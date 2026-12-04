#!/usr/bin/env bash
# Cópia de segurança cifrada da base de dados do NFC Business (ADR-0022, regra 11).
# Equivalente ao backup-db.ps1 para macOS e Linux. Procedimento em docs/backup.md.
#
# Faz um pg_dump (formato custom) dos schemas `app` (dados do produto) e `auth` (contas do Supabase Auth)
# e cifra-o com o gpg (AES-256, frase-passe pedida pelo pinentry). A cópia em claro nunca é escrita no
# disco: o pg_dump escreve diretamente para o gpg. Guarda também o SHA-256 do ficheiro cifrado.
#
# Requisitos:
# - pg_dump 17 ou superior (o projeto usa PostgreSQL 17);
# - gpg (macOS: `brew install gnupg`);
# - ligação como `postgres` pelo Session pooler (o app_backend está sujeito a RLS e não vê o schema auth).
#   O URL não leva a palavra-passe: ela é pedida aqui e passa só por variável de ambiente do processo.
#
# As imagens (bucket public-images) NÃO estão nesta cópia (ver docs/backup.md).
#
# Exemplo:
#   ./scripts/backup/backup-db.sh --db-url 'postgresql://postgres.<ref>@aws-0-eu-west-1.pooler.supabase.com:5432/postgres'

set -euo pipefail
umask 077

DB_URL=""
OUT_DIR="$HOME/nfc-backups"
PG_BIN="${PG_BIN:-}"
GPG_BIN="${GPG:-gpg}"
# Cópias mais antigas do que isto são apagadas desta pasta (as copiadas para outro disco não são tocadas).
KEEP_DAYS=35

die() { printf 'Erro: %s\n' "$1" >&2; exit 1; }

usage() {
  sed -n '2,20p' "$0" | sed 's/^# \{0,1\}//'
}

while [ $# -gt 0 ]; do
  case "$1" in
    --db-url)     DB_URL="${2:-}"; shift 2 ;;
    --out-dir)    OUT_DIR="${2:-}"; shift 2 ;;
    --pg-bin)     PG_BIN="${2:-}"; shift 2 ;;
    --gpg)        GPG_BIN="${2:-}"; shift 2 ;;
    --keep-days)  KEEP_DAYS="${2:-}"; shift 2 ;;
    -h|--help)    usage; exit 0 ;;
    *)            die "opção desconhecida: $1 (use --help)" ;;
  esac
done

SCRIPT_DIR=$(cd -- "$(dirname -- "$0")" && pwd)
REPO_ROOT=$(cd -- "$SCRIPT_DIR/../.." && pwd)
CA_FILE="$REPO_ROOT/apps/api/certs/supabase-ca.crt"

[ -n "$DB_URL" ] || die 'falta --db-url (ver docs/backup.md, secção 1).'
if printf '%s' "$DB_URL" | grep -Eq '://[^/@]+:[^/@]+@'; then
  die 'O URL não pode levar a palavra-passe (fica no histórico do terminal). Retire-a: ela é pedida a seguir.'
fi
case "$KEEP_DAYS" in (''|*[!0-9]*) die '--keep-days tem de ser um número de dias.' ;; esac

# Procura o binário: --pg-bin/PG_BIN, depois o PATH, depois os sítios habituais do Homebrew e do Postgres.app.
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

PG_DUMP=$(find_pg pg_dump) || die 'pg_dump não encontrado. Instale o PostgreSQL 17 (macOS: brew install postgresql@17) ou indique --pg-bin.'
[ -x "$PG_DUMP" ] || die "pg_dump não é executável: $PG_DUMP"

VERSION_LINE=$("$PG_DUMP" --version)
PG_MAJOR=$(printf '%s\n' "$VERSION_LINE" | sed -E 's/[^0-9]*([0-9]+).*/\1/')
case "$PG_MAJOR" in (''|*[!0-9]*) die "não consegui ler a versão do pg_dump ($VERSION_LINE)." ;; esac
[ "$PG_MAJOR" -ge 17 ] || die "É preciso o pg_dump 17 ou superior (encontrado: $VERSION_LINE)."

command -v "$GPG_BIN" >/dev/null 2>&1 || [ -x "$GPG_BIN" ] || die "gpg não encontrado ($GPG_BIN). macOS: brew install gnupg."
[ -f "$CA_FILE" ] || die "Certificado da CA do Supabase não encontrado em $CA_FILE."

if ! command -v pinentry >/dev/null 2>&1 && ! command -v pinentry-mac >/dev/null 2>&1 \
   && ! ls /opt/homebrew/bin/pinentry* >/dev/null 2>&1; then
  printf 'Aviso: não encontrei nenhum pinentry. Se o gpg não conseguir pedir a frase-passe, instale-o (brew install pinentry-mac).\n' >&2
fi

# O gpg-agent precisa de saber qual é o terminal para o pinentry poder pedir a frase-passe; sem isto
# falha com «problem with the agent: Inappropriate ioctl for device».
if [ -z "${GPG_TTY:-}" ]; then
  if GPG_TTY=$(tty 2>/dev/null); then export GPG_TTY; else unset GPG_TTY; fi
fi
if command -v gpg-connect-agent >/dev/null 2>&1; then
  gpg-connect-agent updatestartuptty /bye >/dev/null 2>&1 || true
fi

sha256_of() {
  if command -v shasum >/dev/null 2>&1; then shasum -a 256 "$1" | awk '{print $1}'
  else sha256sum "$1" | awk '{print $1}'; fi
}

mkdir -p "$OUT_DIR"
STAMP=$(date +%Y%m%d-%H%M)
TARGET="$OUT_DIR/nfc-business-$STAMP.dump.gpg"
[ -e "$TARGET" ] && die "já existe $TARGET (espere um minuto ou use --out-dir)."

printf 'Palavra-passe da base de dados (postgres): '
IFS= read -rs DB_PASSWORD
printf '\n'
[ -n "$DB_PASSWORD" ] || die 'palavra-passe vazia.'

# Com a palavra-passe errada, o pg_dump só falhava depois de o gpg pedir a frase-passe: testar a ligação primeiro.
PSQL=$(find_pg psql || true)
if [ -n "${PSQL:-}" ] && [ -x "$PSQL" ]; then
  printf 'A verificar a ligação à base de dados...\n'
  if ! CONN_ERR=$(PGPASSWORD="$DB_PASSWORD" PGSSLMODE=verify-full PGSSLROOTCERT="$CA_FILE" PGCONNECT_TIMEOUT=20 \
      "$PSQL" --dbname="$DB_URL" -tAq -c 'select 1' 2>&1 >/dev/null); then
    printf '%s\n' "$CONN_ERR" >&2
    die 'não consegui ligar à base de dados. Confirme a palavra-passe do utilizador postgres (Supabase > Database > Settings; é diferente da do app_backend) e o URL do Session pooler.'
  fi
fi

printf 'A exportar e a cifrar (o gpg vai pedir a frase-passe da cópia, duas vezes)...\n'
set +e
PGPASSWORD="$DB_PASSWORD" PGSSLMODE=verify-full PGSSLROOTCERT="$CA_FILE" \
  "$PG_DUMP" --format=custom --no-owner --no-privileges --schema=app --schema=auth --dbname="$DB_URL" \
  | "$GPG_BIN" --symmetric --cipher-algo AES256 --s2k-digest-algo SHA512 --output "$TARGET"
PIPE_STATUS=("${PIPESTATUS[@]}")
set -e
DB_PASSWORD=""
unset DB_PASSWORD

if [ "${PIPE_STATUS[0]}" -ne 0 ]; then
  rm -f "$TARGET"
  die "a exportação falhou (pg_dump, código ${PIPE_STATUS[0]}). Nada de válido foi guardado."
fi
if [ "${PIPE_STATUS[1]}" -ne 0 ]; then
  rm -f "$TARGET"
  die "a cifra falhou (gpg, código ${PIPE_STATUS[1]}). Nada de válido foi guardado."
fi

SIZE=$(wc -c < "$TARGET" | tr -d ' ')
if [ "$SIZE" -lt 1024 ]; then
  rm -f "$TARGET"
  die 'o ficheiro cifrado ficou vazio ou quase: a exportação falhou. Veja as mensagens acima.'
fi

HASH=$(sha256_of "$TARGET")
printf '%s  %s\n' "$HASH" "$(basename "$TARGET")" > "$TARGET.sha256"

find "$OUT_DIR" -type f -name 'nfc-business-*.dump.gpg*' -mtime +"$KEEP_DAYS" -exec rm -f {} +

printf 'Cópia cifrada: %s (%s KB)\n' "$TARGET" "$((SIZE / 1024))"
printf 'SHA-256: %s\n' "$HASH"
printf 'Copie este ficheiro e o .sha256 para um disco externo ou outra máquina. Guarde a frase-passe num gestor de palavras-passe: sem ela a cópia não se recupera.\n'

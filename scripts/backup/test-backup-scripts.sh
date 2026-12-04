#!/usr/bin/env bash
# Testes de backup-db.sh e restore-db.sh (ADR-0022). Não toca na base de dados real:
# usa um pg_dump e um pg_restore falsos (via --pg-bin) e o gpg verdadeiro em modo loopback.
# Verifica as proteções: palavra-passe no URL, versão do pg_dump, falha dentro do pipe, cópia
# vazia, AES-256, frase-passe errada, permissões, SHA-256, retenção e recusa de produção.
#
#   ./scripts/backup/test-backup-scripts.sh

# Os corpos dos binários falsos são literais: o $1/$@ lá dentro é do script gerado, não deste.
# shellcheck disable=SC2016
set -uo pipefail

REPO_ROOT=$(cd -- "$(dirname -- "$0")/../.." && pwd)
BACKUP_SH="$REPO_ROOT/scripts/backup/backup-db.sh"
RESTORE_SH="$REPO_ROOT/scripts/backup/restore-db.sh"
GPG_REAL=$(command -v gpg || true)
[ -n "$GPG_REAL" ] || { printf 'Sem gpg: nada a testar (macOS: brew install gnupg).\n' >&2; exit 2; }

T=$(mktemp -d "${TMPDIR:-/tmp}/nfc-bktest-XXXXXX")
trap 'rm -rf "$T"' EXIT INT TERM
mkdir -p "$T/bin" "$T/bin-old" "$T/bin-fail" "$T/bin-tiny" "$T/bin-badpw" "$T/out" "$T/out2" "$T/out3"

URL_TEST='postgresql://postgres.abcdefghijklmnop@aws-0-eu-west-1.pooler.supabase.com:5432/postgres'
URL_PROD='postgresql://postgres.ughsgiqolymjyzdjkpks@aws-0-eu-west-1.pooler.supabase.com:5432/postgres'
PASS='frase-de-teste'

mk() { printf '%s' "$2" > "$1"; chmod +x "$1"; }
# Dados aleatórios: um dump real também não comprime bem, e o guard de tamanho mínimo exige >1 KB.
mk "$T/bin/pg_dump" '#!/bin/sh
[ "$1" = "--version" ] && { echo "pg_dump (PostgreSQL) 17.12 (falso)"; exit 0; }
head -c 4096 /dev/urandom
exit 0
'
mk "$T/bin-old/pg_dump" '#!/bin/sh
[ "$1" = "--version" ] && { echo "pg_dump (PostgreSQL) 15.7"; exit 0; }
exit 0
'
mk "$T/bin-fail/pg_dump" '#!/bin/sh
[ "$1" = "--version" ] && { echo "pg_dump (PostgreSQL) 17.12"; exit 0; }
echo "connection refused" >&2
exit 1
'
mk "$T/bin-tiny/pg_dump" '#!/bin/sh
[ "$1" = "--version" ] && { echo "pg_dump (PostgreSQL) 17.12"; exit 0; }
printf "x"
exit 0
'
mk "$T/bin/pg_restore" '#!/bin/sh
for a in "$@"; do [ "$a" = "--list" ] && {
  echo "; TOC falso"
  echo "1234; 0 16500 TABLE DATA app companies postgres"
  echo "1235; 0 16501 TABLE DATA auth schema_migrations postgres"
  exit 0; }
done
exit 0
'
mk "$T/bin/psql" '#!/bin/sh
echo 1
exit 0
'
mk "$T/bin-badpw/pg_dump" '#!/bin/sh
[ "$1" = "--version" ] && { echo "pg_dump (PostgreSQL) 17.12"; exit 0; }
echo "o pg_dump nao devia ter sido chamado" >&2
exit 1
'
mk "$T/bin-badpw/psql" '#!/bin/sh
echo "psql: error: connection to server failed: FATAL:  password authentication failed for user \"postgres\"" >&2
exit 2
'
mk "$T/bin/gpgw" "#!/bin/sh
exec '$GPG_REAL' --batch --yes --pinentry-mode loopback --passphrase '$PASS' \"\$@\"
"
cp "$T/bin/gpgw" "$T/bin-fail/gpgw"
cp "$T/bin/gpgw" "$T/bin-tiny/gpgw"
cp "$T/bin/gpgw" "$T/bin-badpw/gpgw"
cp "$T/bin/psql" "$T/bin-tiny/psql"
cp "$T/bin/psql" "$T/bin-fail/psql"

ok=0; fail=0
pass() { printf 'OK      %s\n' "$1"; ok=$((ok+1)); }
bad()  { printf 'FALHOU  %s\n%s\n' "$1" "${2:-}"; fail=$((fail+1)); }
# nome, texto esperado, 0 = deve correr / 1 = deve dar erro, output, exit real
check() {
  if [ "$3" -eq 0 ] && [ "$5" -ne 0 ]; then bad "$1 (devia ter corrido, exit $5)" "$4"; return; fi
  if [ "$3" -ne 0 ] && [ "$5" -eq 0 ]; then bad "$1 (devia ter dado erro)" "$4"; return; fi
  case "$4" in *"$2"*) pass "$1" ;; *) bad "$1 (não encontrei «$2»)" "$4" ;; esac
}

out=$(printf 'pw\n' | "$BACKUP_SH" --db-url 'postgresql://postgres.ref:segredo@host:5432/postgres' --out-dir "$T/out" 2>&1)
check '1  recusa palavra-passe no URL' 'não pode levar a palavra-passe' 1 "$out" $?

out=$(printf 'pw\n' | "$BACKUP_SH" --db-url "$URL_TEST" --out-dir "$T/out" --pg-bin "$T/bin-old" --gpg "$T/bin/gpgw" 2>&1)
check '2  recusa pg_dump anterior ao 17' '17 ou superior' 1 "$out" $?

out=$(printf 'pw\n' | "$BACKUP_SH" --db-url "$URL_TEST" --out-dir "$T/out" --pg-bin "$T/bin-fail" --gpg "$T/bin-fail/gpgw" 2>&1)
check '3  deteta a falha do pg_dump dentro do pipe' 'a exportação falhou' 1 "$out" $?
if [ -z "$(find "$T/out" -type f -print 2>/dev/null)" ]; then pass '3b não deixa ficheiros atrás'; else bad '3b ficheiros deixados'; fi

out=$(printf 'pw\n' | "$BACKUP_SH" --db-url "$URL_TEST" --out-dir "$T/out" --pg-bin "$T/bin-tiny" --gpg "$T/bin-tiny/gpgw" 2>&1)
check '4  recusa uma cópia vazia ou quase' 'vazio ou quase' 1 "$out" $?

out=$(printf 'pw\n' | "$BACKUP_SH" --db-url "$URL_TEST" --out-dir "$T/out" --pg-bin "$T/bin" --gpg "$T/bin/gpgw" 2>&1)
check '5  cópia cifrada criada' 'SHA-256:' 0 "$out" $?
DUMP=$(find "$T/out" -type f -name '*.dump.gpg' 2>/dev/null | head -1)
if [ -f "$DUMP" ] && [ -f "$DUMP.sha256" ]; then pass '5b .gpg e .sha256 no disco'; else bad '5b falta o .gpg ou o .sha256'; fi
if [ -f "$DUMP" ]; then
  alg=$("$GPG_REAL" --batch --list-packets --pinentry-mode loopback --passphrase "$PASS" "$DUMP" 2>/dev/null | grep -c 'cipher 9')
  if [ "$alg" -ge 1 ]; then pass '5c cifrado com AES-256 (cipher 9)'; else bad '5c cifra inesperada'; fi
  errada=$("$GPG_REAL" --batch --pinentry-mode loopback --passphrase 'errada' --decrypt "$DUMP" 2>&1 >/dev/null | grep -c 'failed')
  if [ "$errada" -ge 1 ]; then pass '5d frase-passe errada não abre a cópia'; else bad '5d a frase-passe errada abriu a cópia'; fi
  if [ -n "$(find "$DUMP" -perm 600 -print 2>/dev/null)" ]; then pass '5e cópia só legível pelo dono'; else bad '5e permissões diferentes de 600'; fi
  esperado=$(awk '{print $1}' "$DUMP.sha256")
  if command -v shasum >/dev/null 2>&1; then real=$(shasum -a 256 "$DUMP" | awk '{print $1}'); else real=$(sha256sum "$DUMP" | awk '{print $1}'); fi
  if [ "$esperado" = "$real" ]; then pass '5f SHA-256 registado coincide'; else bad '5f SHA-256 diferente'; fi
fi

out=$(printf 'pw-errada\n' | "$BACKUP_SH" --db-url "$URL_TEST" --out-dir "$T/out3" --pg-bin "$T/bin-badpw" --gpg "$T/bin-badpw/gpgw" 2>&1)
check '10 palavra-passe errada: erro claro antes de cifrar' 'não consegui ligar à base de dados' 1 "$out" $?
case "$out" in
  *'não devia ter sido chamado'*) bad '10b chamou o pg_dump apesar de a ligação falhar' ;;
  *) pass '10b não chega a correr o pg_dump nem o gpg' ;;
esac

touch -t 202501010000 "$T/out2/nfc-business-20250101-0000.dump.gpg"
touch "$T/out2/nfc-business-29991231-2359.dump.gpg"
r6=$(printf 'pw\n' | "$BACKUP_SH" --db-url "$URL_TEST" --out-dir "$T/out2" --pg-bin "$T/bin" --gpg "$T/bin/gpgw" --keep-days 35 2>&1); e6=$?
if [ "$e6" -ne 0 ]; then bad '6  a cópia falhou' "$r6"
elif [ -f "$T/out2/nfc-business-20250101-0000.dump.gpg" ]; then bad '6  não apagou a cópia antiga'
elif [ ! -f "$T/out2/nfc-business-29991231-2359.dump.gpg" ]; then bad '6b apagou uma cópia recente'
else pass '6  retenção apaga as antigas e mantém as recentes'; fi

if [ -f "$DUMP" ]; then
  out=$(printf 'pw\n' | "$RESTORE_SH" --backup "$DUMP" --db-url "$URL_PROD" --pg-bin "$T/bin" --gpg "$T/bin/gpgw" 2>&1)
  check '7  restauro recusa o projeto de produção' 'projeto de PRODUÇÃO' 1 "$out" $?

  cp "$DUMP" "$T/alterado.dump.gpg"; printf 'aaaa  nfc\n' > "$T/alterado.dump.gpg.sha256"
  out=$(printf 'pw\n' | "$RESTORE_SH" --backup "$T/alterado.dump.gpg" --db-url "$URL_TEST" --pg-bin "$T/bin" --gpg "$T/bin/gpgw" 2>&1)
  check '8  restauro recusa um SHA-256 diferente' 'não coincide' 1 "$out" $?

  out=$(printf 'pw\n' | "$RESTORE_SH" --backup "$DUMP" --db-url "$URL_TEST" --pg-bin "$T/bin" --gpg "$T/bin/gpgw" 2>&1)
  check '9  restauro conclui' 'Restauro concluído' 0 "$out" $?
  case "$out" in *'SHA-256 verificado'*) pass '9b verifica o SHA-256 antes de restaurar' ;; *) bad '9b não verificou o SHA-256' ;; esac
  if [ -z "$(find "${TMPDIR:-/tmp}" -maxdepth 1 -name 'nfc-restore-*' 2>/dev/null)" ]; then
    pass '9c não deixa a cópia decifrada no disco'
  else
    bad '9c sobrou uma pasta de restauro'
  fi
fi

printf '\n%s testes OK, %s falhados\n' "$ok" "$fail"
[ "$fail" -eq 0 ]

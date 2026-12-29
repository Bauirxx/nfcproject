#!/usr/bin/env bash
# Corre os testes de integração do backend contra um PostgreSQL temporário local, sem depender de um
# projeto Supabase nem de segredos. O critério de saída da fase 2 do CLAUDE.md — «os testes de isolamento
# entre empresas passam» — deixa assim de depender de quem tem as credenciais à mão.
#
#   scripts/test-integration.sh                        # cluster temporário (precisa do PostgreSQL 17)
#   scripts/test-integration.sh --url "postgresql://…" # servidor já a correr (CI)
#
# Correm os sete ficheiros `*.integration.test.ts`: RLS e o papel `app_backend`, cartões, perfis, envio de
# contacto, painel, isolamento entre empresas (regra 2) e a máquina de estados dos uploads.
#
# Duas coisas que o `app_backend` não pode fazer — e não deve poder — vêm por um canal só dos testes
# (`apps/api/src/test/integration.ts`): criar linhas em `auth.users`, para a chave estrangeira de
# `app.users`, e guardar ficheiros. A primeira usa `TEST_ADMIN_DATABASE_URL`, a ligação privilegiada
# definida abaixo; a segunda usa um Storage em memória.
#
# O que isto NÃO prova: que o Supabase Storage guarda e serve o ficheiro publicado. Esse caso está em
# `uploads.integration.test.ts` e corre só com a chave service_role no `.env` (ver docs/ci.md).
#
# A ligação é em claro porque é para 127.0.0.1 e fora de produção (ver `sslOptions` em database.service.ts).
# Os backticks nos textos em português são pontuação, não substituição de comandos.
# shellcheck disable=SC2016
set -euo pipefail

cd "$(dirname "$0")/.."
# shellcheck source=scripts/lib/postgres-temporario.sh
. scripts/lib/postgres-temporario.sh

URL=''
FICHEIROS=(
  src/database/database.integration.test.ts
  src/cards/cards.integration.test.ts
  src/profiles/profiles.integration.test.ts
  src/contact-sending/contact-sending.integration.test.ts
  src/analytics/panel.integration.test.ts
  src/common/isolation.integration.test.ts
  src/uploads/uploads.integration.test.ts
)

while [ $# -gt 0 ]; do
  case "$1" in
    --url) URL="${2:?--url precisa de uma string de ligação}"; shift 2 ;;
    -h|--help) sed -n '2,21p' "$0"; exit 0 ;;
    *) echo "Opção desconhecida: $1" >&2; exit 2 ;;
  esac
done

if [ -z "$URL" ]; then
  echo 'A levantar um PostgreSQL temporário…'
  pg_temporario_arrancar 55433
  URL="$PG_URL"
fi

echo 'A preparar o schema (substituto do Supabase e migrações)…'
# Define PG_BACKEND_PASSWORD, usada a seguir para montar a ligação do backend.
pg_supabase_substituto "$URL"
pg_migracoes "$URL"

# A ligação dos testes é com o `app_backend`, nunca com o superutilizador: é esse papel que a RLS filtra,
# e um teste que corresse como superutilizador passaria sem provar nada.
if [[ "$URL" =~ ^(postgres(ql)?://)([^/@]*@)?(.*)$ ]]; then
  BACKEND_URL="${BASH_REMATCH[1]}app_backend:${PG_BACKEND_PASSWORD}@${BASH_REMATCH[4]}"
else
  echo "Não consegui reescrever o utilizador em $URL" >&2
  exit 2
fi
UTILIZADOR="$(psql "$BACKEND_URL" -v ON_ERROR_STOP=1 -tAq -c 'select current_user')"
[ "$UTILIZADOR" = 'app_backend' ] || {
  echo "A ligação dos testes é com '$UTILIZADOR' e tem de ser com 'app_backend'." >&2
  exit 1
}

echo
echo 'Testes de integração:'
cd apps/api
# O `SUPABASE_URL` só serve para montar o endereço público das imagens (`UploadsService`); nada liga lá.
# A chave `service_role` é limpa de propósito: `testAccounts()` prefere o Supabase quando a encontra, e uma
# chave deixada no ambiente da máquina faria os testes tentarem falar com um Supabase que não está ali. O
# canal administrativo destes testes é sempre o `TEST_ADMIN_DATABASE_URL`, local.
# O `TEST_ADMIN_DATABASE_URL` é o canal administrativo dos testes — a aplicação continua a ligar-se como
# `app_backend` pelo `DATABASE_URL`. Nunca definir isto em produção.
DB_INTEGRATION=1 \
NODE_ENV=test \
DATABASE_URL="$BACKEND_URL" \
TEST_ADMIN_DATABASE_URL="$URL" \
SUPABASE_URL='http://localhost:54321' \
SUPABASE_SERVICE_ROLE_KEY= \
IP_HASH_SECRET="$(od -An -tx1 -N24 /dev/urandom | tr -d ' \n')" \
PUBLIC_APP_URL='http://127.0.0.1:5173' \
  pnpm exec vitest run "${FICHEIROS[@]}"

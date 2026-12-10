#!/usr/bin/env bash
# Ambiente de desenvolvimento local com o backend a sério, sem nenhum segredo e sem tocar na produção.
#
#   scripts/dev-local.sh            # prepara a base de dados e arranca a API em http://127.0.0.1:3000
#   scripts/dev-local.sh --recriar  # deita fora a base de dados local e começa do zero
#   scripts/dev-local.sh --parar    # pára a base de dados local
#
# Noutro terminal, para o frontend falar com esta API em vez da API simulada:
#
#   API_MOCKING=false pnpm dev
#
# O QUE FUNCIONA AQUI: a página pública (`/c/<token>`), o VCF, o QR Code e os eventos de estatísticas.
# É tudo o que um visitante anónimo vê, servido pelo backend real contra PostgreSQL real, com a RLS ligada.
#
# O QUE NÃO FUNCIONA: o login, e portanto o painel. A autenticação é feita pelo Supabase Auth (regra 1), que
# não tem substituto local neste projeto. Para trabalhar no painel use a API simulada — `pnpm dev` sozinho —,
# que é o modo desenhado para isso (ADR-0009) e traz contas de demonstração
# (`docs/chaves-de-demonstracao.md`). Para o painel contra o backend a sério é preciso um projeto Supabase.
#
# A base de dados fica em `.dev/postgres`, fora do git, e sobrevive entre arranques.
# Os backticks nos textos em português são pontuação, não substituição de comandos.
# shellcheck disable=SC2016
set -euo pipefail

cd "$(dirname "$0")/.."
# shellcheck source=scripts/lib/postgres-temporario.sh
. scripts/lib/postgres-temporario.sh

DADOS=.dev/postgres
PORTA=55500
URL="postgresql://postgres@127.0.0.1:$PORTA/postgres"
TOKEN='DemoCartaoLocal0000001'

parar() {
  if [ -d "$DADOS" ]; then
    pg_ctl -D "$DADOS" stop -m fast >/dev/null 2>&1 && echo 'Base de dados local parada.' || echo 'Já estava parada.'
  fi
}

for candidato in /opt/homebrew/opt/postgresql@17/bin /usr/local/opt/postgresql@17/bin; do
  [ -x "$candidato/initdb" ] && PATH="$candidato:$PATH"
done
command -v initdb >/dev/null || { echo 'Falta o PostgreSQL 17: brew install postgresql@17' >&2; exit 1; }

case "${1:-}" in
  --parar) parar; exit 0 ;;
  --recriar) parar; rm -rf "$DADOS"; echo 'Base de dados local apagada.' ;;
  -h|--help) sed -n '2,22p' "$0"; exit 0 ;;
  '') ;;
  *) echo "Opção desconhecida: $1" >&2; exit 2 ;;
esac

if [ ! -d "$DADOS" ]; then
  echo 'A criar a base de dados local…'
  mkdir -p "$(dirname "$DADOS")"
  initdb -D "$DADOS" -U postgres --auth=trust -E UTF8 >/dev/null 2>&1
fi

if ! pg_ctl -D "$DADOS" status >/dev/null 2>&1; then
  pg_ctl -D "$DADOS" -o "-p $PORTA -c listen_addresses=127.0.0.1" -l "$DADOS/pg.log" start >/dev/null
  echo "Base de dados local a correr na porta $PORTA."
fi

echo 'A aplicar o schema…'
pg_supabase_substituto "$URL" >/dev/null
pg_migracoes "$URL"

echo 'A semear dados de demonstração…'
psql "$URL" -v ON_ERROR_STOP=1 -q -v token="$TOKEN" <<'SQL'
insert into app.companies (id, name, contact_email) values ('co_dev', 'Empresa de Demonstração', 'geral@exemplo.test')
  on conflict (id) do update set name = excluded.name;

insert into app.profiles (id, company_id, slug, display_name, title, company_name, bio, visibility, contacts, social_links)
values (
  'p_dev', 'co_dev', 'ana-exemplo', 'Ana Exemplo', 'Diretora Comercial', 'Empresa de Demonstração',
  'Perfil de demonstração, criado pelo scripts/dev-local.sh. Nenhum destes dados é real.',
  '{"title":true,"company":true,"bio":true,"photo":true}'::jsonb,
  '[{"id":"ct_1","type":"phone","value":"+258841234567","isPublic":true},
    {"id":"ct_2","type":"email","value":"ana@exemplo.test","isPublic":true},
    {"id":"ct_3","type":"email","value":"privado@exemplo.test","isPublic":false}]'::jsonb,
  '[{"id":"sl_1","platform":"linkedin","url":"https://www.linkedin.com/in/exemplo","isPublic":true}]'::jsonb
) on conflict (id) do update set display_name = excluded.display_name, contacts = excluded.contacts;

insert into app.cards (id, company_id, label, token, status, profile_id)
values ('c_dev', 'co_dev', 'Cartão de demonstração', :'token', 'active', 'p_dev')
  on conflict (id) do update set token = excluded.token, status = 'active', profile_id = 'p_dev';

-- Um cartão bloqueado, para se ver que devolve a mesma página neutra com 404 (regra 4).
insert into app.cards (id, company_id, label, token, status)
values ('c_dev_bloq', 'co_dev', 'Cartão bloqueado', 'DemoCartaoBloqueado001', 'blocked')
  on conflict (id) do update set status = 'blocked';
SQL

echo 'A compilar a API…'
pnpm --filter @nfc-business/api build >/dev/null

cat <<FIM

Pronto. A API arranca já a seguir, em http://127.0.0.1:3000

  Página pública (backend real):  http://127.0.0.1:3000/api/public/cards/$TOKEN
  VCF:                            http://127.0.0.1:3000/api/public/cards/$TOKEN/contact.vcf
  Cartão bloqueado (404 neutro):  http://127.0.0.1:3000/api/public/cards/DemoCartaoBloqueado001

  Frontend contra esta API:  API_MOCKING=false pnpm dev   ->  http://127.0.0.1:5173/c/$TOKEN
  Frontend com a API simulada (painel completo, com login):  pnpm dev

  Parar a base de dados: scripts/dev-local.sh --parar

FIM

# A ligação é com o `app_backend`, como em produção: é esse papel que a RLS filtra.
cd apps/api
NODE_ENV=development \
PORT=3000 \
DATABASE_URL="postgresql://app_backend:${PG_BACKEND_PASSWORD}@127.0.0.1:$PORTA/postgres" \
PUBLIC_APP_URL='http://127.0.0.1:5173' \
TRUST_PROXY_HOPS=0 \
IP_HASH_SECRET="$(od -An -tx1 -N24 /dev/urandom | tr -d ' \n')" \
  exec node dist/server.cjs

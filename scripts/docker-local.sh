#!/usr/bin/env bash
# Stack local completo em Docker (ADR-0029): PostgreSQL, Supabase Auth, o backend e o frontend.
#
#   scripts/docker-local.sh              # levanta tudo e semeia os dados de demonstração
#   scripts/docker-local.sh --recriar    # apaga o volume da base de dados e começa do zero
#   scripts/docker-local.sh --parar      # pára os contentores (os dados ficam)
#   scripts/docker-local.sh --sem-build  # não reconstrói as imagens (arranque mais rápido)
#   scripts/docker-local.sh --estado     # mostra o estado dos contentores
#
# AO CONTRÁRIO do `scripts/dev-local.sh`, aqui **o login funciona**: o Supabase Auth é o verdadeiro
# (GoTrue), no contentor `auth`. Dá para entrar no painel, convidar membros, configurar o MFA e usar
# tudo o que depende de uma sessão, contra o backend real e com a RLS ligada.
#
# O que continua a precisar do Supabase a sério: o **Storage** (os uploads de imagens respondem 503
# `uploads_unavailable`) e o **email** do envio de contacto, que precisa de uma chave do Resend.
# Ver `docs/docker.md`.
#
# Nenhum segredo entra no repositório: as passwords e as chaves JWT são geradas por máquina em
# `.docker/env`, que está no .gitignore (CLAUDE.md, regra 9).
# Os backticks nos textos em português são pontuação, não substituição de comandos.
# shellcheck disable=SC2016
set -euo pipefail

cd "$(dirname "$0")/.."

FICHEIRO_ENV=.docker/env
PORTA_WEB=8080
PORTA_API=3000
PORTA_AUTH=54321

verde() { printf '\033[32m%s\033[0m' "$1"; }
vermelho() { printf '\033[31m%s\033[0m' "$1"; }

BUILD=1
ACAO=arrancar
while [ $# -gt 0 ]; do
  case "$1" in
    --recriar) ACAO=recriar; shift ;;
    --parar) ACAO=parar; shift ;;
    --estado) ACAO=estado; shift ;;
    --sem-build) BUILD=0; shift ;;
    -h|--help) sed -n '2,20p' "$0"; exit 0 ;;
    *) echo "Opção desconhecida: $1" >&2; exit 2 ;;
  esac
done

docker info >/dev/null 2>&1 || {
  echo "$(vermelho 'O Docker não está a correr.') Abra o Docker Desktop (ou 'open -a Docker') e repita." >&2
  exit 1
}

# `--env-file`: é de lá que o compose tira as substituições do docker-compose.yml.
compose() { docker compose --env-file "$FICHEIRO_ENV" "$@"; }
psql_db() { compose exec -T db psql -U postgres -d postgres -v ON_ERROR_STOP=1 -q "$@"; }

case "$ACAO" in
  parar)
    [ -f "$FICHEIRO_ENV" ] || { echo 'Nada para parar.'; exit 0; }
    compose down
    echo 'Contentores parados. Os dados ficam no volume; --recriar apaga-os.'
    exit 0
    ;;
  estado)
    [ -f "$FICHEIRO_ENV" ] || { echo 'O stack nunca foi levantado nesta máquina.'; exit 0; }
    compose ps
    exit 0
    ;;
  recriar)
    if [ -f "$FICHEIRO_ENV" ]; then
      # `down -v` leva o volume da base de dados: as contas e os dados semeados desaparecem.
      compose down -v
      echo 'Volume da base de dados apagado.'
    fi
    # As imagens e os emails locais (ADR-0030) vão com eles: ficheiros cujas linhas na base de dados
    # já não existem só confundem quem vier depois.
    rm -rf .docker/uploads .docker/emails
    echo 'Imagens e emails locais apagados.'
    ;;
esac

echo
echo '1. Chaves locais'
node scripts/docker/gerar-chaves.mjs | sed 's/^/  /'
# Pastas dos substitutos locais do Storage e do Resend (ADR-0030). Criadas aqui, antes do `up`, para
# ficarem com o dono certo: uma montagem que o Docker cria sozinho pode nascer do root e o contentor,
# que corre como `node`, não conseguir escrever.
mkdir -p .docker/uploads .docker/emails
echo "  $(verde 'OK')   .docker/uploads e .docker/emails prontas"

echo
echo '2. Imagens e contentores'
if [ "$BUILD" -eq 1 ]; then
  compose build api web
fi
# O `migrate` corre e termina; o `--wait` espera que os serviços com healthcheck fiquem saudáveis.
compose up -d --wait --wait-timeout 180

echo
echo '3. À espera do backend'
for tentativa in $(seq 1 60); do
  if curl -fsS "http://127.0.0.1:$PORTA_API/api/health" >/dev/null 2>&1; then
    echo "  $(verde 'OK')   /api/health responde (ao fim de ~$((tentativa * 2))s)"
    break
  fi
  [ "$tentativa" -lt 60 ] || { echo "  $(vermelho 'FALHA') o backend não respondeu"; compose logs --tail 40 api; exit 1; }
  sleep 2
done

echo
echo '4. Empresas, perfis e cartões'
# Os identificadores e os tokens são os mesmos da API simulada (`apps/web/src/mocks/`), para os
# endereços de `docs/chaves-de-demonstracao.md` funcionarem nos dois modos.
psql_db <<'SQL'
insert into app.companies (id, name, contact_email) values
  ('co_acme', 'Acme Moçambique', 'geral@acme.test'),
  ('co_beta', 'Beta Logística',  'geral@beta.test')
on conflict (id) do update set name = excluded.name;

insert into app.profiles (id, company_id, slug, display_name, title, company_name, bio, visibility, contacts, social_links)
values (
  'p_paula', 'co_acme', 'paula-machava', 'Paula Machava', 'Gestora de Conta', 'Acme Moçambique',
  'Perfil de demonstração do stack local em Docker. Nenhum destes dados é real.',
  '{"title":true,"company":true,"bio":true,"photo":true}'::jsonb,
  '[{"id":"ct_1","type":"phone","value":"+258841234567","isPublic":true},
    {"id":"ct_2","type":"email","value":"paula@acme.test","isPublic":true},
    {"id":"ct_3","type":"email","value":"privado@acme.test","isPublic":false}]'::jsonb,
  '[{"id":"sl_1","platform":"linkedin","url":"https://www.linkedin.com/in/exemplo","isPublic":true}]'::jsonb
) on conflict (id) do update set display_name = excluded.display_name, contacts = excluded.contacts;

insert into app.cards (id, company_id, label, token, status, profile_id) values
  ('c_paula', 'co_acme', 'Cartão da Paula', 'Zk3vQ9xLr2TnB7wYc1HdMg', 'active', 'p_paula')
on conflict (id) do update set token = excluded.token, status = 'active', profile_id = 'p_paula';

-- Cartão bloqueado: tem de devolver a mesma página neutra com 404 (regra 4).
insert into app.cards (id, company_id, label, token, status) values
  ('c_bloq', 'co_acme', 'Cartão bloqueado', 'Bl0ckedCardT0ken000001', 'blocked')
on conflict (id) do update set status = 'blocked';
SQL
echo "  $(verde 'OK')   duas empresas, um perfil e dois cartões"

echo
echo '5. Contas no Supabase Auth local'
GOTRUE_URL="http://127.0.0.1:$PORTA_AUTH/auth/v1" node scripts/docker/semear-contas.mjs

echo
echo '6. Espelho `app.users` (migração 0006)'
psql_db -f /migrations/0006_espelho_de_users.sql >/dev/null
# A 0006 não mexe no `name` (é do convite e do perfil); aqui preenche-se para a lista de Membros.
psql_db <<'SQL'
update app.users u set name = v.nome from (values
  ('admin@nfcbusiness.test', 'Marta Nhaca'),
  ('ana.admin@acme.test',    'Ana Macuácua'),
  ('edu.editor@acme.test',   'Eduardo Sitoe'),
  ('paula.owner@acme.test',  'Paula Machava'),
  ('novo.admin@beta.test',   'Nelson Tembe')
) as v(email, nome) where u.email = v.email and u.name is distinct from v.nome;

-- O perfil da Paula passa a ser dela, para o `profile_owner` ter o que editar.
update app.profiles p set owner_user_id = u.id
  from app.users u where u.email = 'paula.owner@acme.test' and p.id = 'p_paula';
SQL
ESPELHADAS="$(psql_db -tAc 'select count(*) from app.users' | tr -d '[:space:]')"
echo "  $(verde 'OK')   $ESPELHADAS contas espelhadas em app.users"

echo
echo '7. Verificação'
verificar() {
  local nome="$1" esperado="$2" obtido="$3"
  if [ "$obtido" = "$esperado" ]; then
    printf '  %s   %s\n' "$(verde 'OK')" "$nome"
  else
    printf '  %s %s\n        esperado: %s\n        obtido:   %s\n' "$(vermelho 'FALHA')" "$nome" "$esperado" "$obtido"
    FALHAS=$((FALHAS + 1))
  fi
}
FALHAS=0

verificar 'o frontend responde na 8080' '200' \
  "$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PORTA_WEB/")"
verificar 'a CSP de produção vem no frontend' 'sim' \
  "$(curl -sI "http://127.0.0.1:$PORTA_WEB/" | grep -qi "content-security-policy: default-src 'self'" && echo sim || echo nao)"
verificar 'o cartão ativo é servido pelo backend' '200' \
  "$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PORTA_WEB/api/public/cards/Zk3vQ9xLr2TnB7wYc1HdMg")"
verificar 'o cartão bloqueado dá 404 (regra 4)' '404' \
  "$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PORTA_WEB/api/public/cards/Bl0ckedCardT0ken000001")"
verificar 'o contacto privado não sai na página pública' 'nao' \
  "$(curl -s "http://127.0.0.1:$PORTA_WEB/api/public/cards/Zk3vQ9xLr2TnB7wYc1HdMg" | grep -q 'privado@acme.test' && echo sim || echo nao)"
verificar 'o painel exige sessão' '401' \
  "$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PORTA_WEB/api/profiles")"
verificar 'a configuração do nginx do frontend é válida' 'ok' \
  "$(compose exec -T web nginx -t 2>&1 | grep -q 'syntax is ok' && echo ok || echo nao)"
verificar 'o Supabase Auth local está de pé' '200' \
  "$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PORTA_AUTH/health")"
verificar 'a ligação da aplicação é com app_backend' 'app_backend' \
  "$(compose exec -T api node -e "const u=new URL(process.env.DATABASE_URL);console.log(u.username)" 2>/dev/null | tr -d '[:space:]')"
verificar 'o app_backend não ignora a RLS (regra 3)' 'f' \
  "$(psql_db -tAc "select rolbypassrls from pg_roles where rolname = 'app_backend'" | tr -d '[:space:]')"
verificar 'nenhuma política para anon/authenticated (regra 3)' '0' \
  "$(psql_db -tAc "select count(*) from pg_policies where schemaname = 'app' and roles::text[] && array['anon','authenticated','public']" | tr -d '[:space:]')"

cat <<FIM

$([ "$FALHAS" -eq 0 ] && verde 'Tudo de pé.' || vermelho "$FALHAS verificação(ões) falharam.")

  Painel (login a funcionar):   http://127.0.0.1:$PORTA_WEB
  Página pública de um cartão:  http://127.0.0.1:$PORTA_WEB/c/Zk3vQ9xLr2TnB7wYc1HdMg
  Cartão bloqueado (404 neutro): http://127.0.0.1:$PORTA_WEB/c/Bl0ckedCardT0ken000001
  Backend direto:               http://127.0.0.1:$PORTA_API/api/health
  Supabase Auth local:          http://127.0.0.1:$PORTA_AUTH/auth/v1

  Contas: as de 'docs/chaves-de-demonstracao.md'. Comece por
    edu.editor@acme.test  (company_editor, sem MFA)
  Os administradores configuram o MFA no primeiro login: aqui o GoTrue é o verdadeiro e gera a sua
  própria chave TOTP, por isso as chaves daquele ficheiro (que são da API simulada) não servem.

  Logs:     docker compose --env-file $FICHEIRO_ENV logs -f api
  Parar:    scripts/docker-local.sh --parar
  Do zero:  scripts/docker-local.sh --recriar

FIM

[ "$FALHAS" -eq 0 ]

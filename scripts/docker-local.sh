#!/usr/bin/env bash
# Stack local completo em Docker (ADR-0029): PostgreSQL, Supabase Auth, o backend e o frontend.
#
#   scripts/docker-local.sh                # levanta tudo
#   scripts/docker-local.sh --recriar      # apaga o volume da base de dados e começa do zero
#   scripts/docker-local.sh --parar        # pára os contentores (os dados ficam)
#   scripts/docker-local.sh --sem-build    # não reconstrói as imagens (arranque mais rápido)
#   scripts/docker-local.sh --estado       # mostra o estado dos contentores
#   scripts/docker-local.sh --repor-admin  # outra palavra-passe para a conta de administrador
#
# AO CONTRÁRIO do `scripts/dev-local.sh`, aqui **o login funciona**: o Supabase Auth é o verdadeiro
# (GoTrue), no contentor `auth`. Dá para entrar no painel, convidar membros, configurar o MFA e usar
# tudo o que depende de uma sessão, contra o backend real e com a RLS ligada.
#
# **Não semeia dados de demonstração** (ADR-0031). A base de dados fica como ficaria no primeiro dia de
# produção: vazia. A única coisa que se cria é a primeira conta de `platform_admin`, porque não há registo
# público (regra 1) e alguém tem de ser o primeiro; daí em diante tudo se faz na aplicação — criar a
# empresa, convidar os administradores, e esses convidam os seus editores.
#
# Os uploads e o email usam os substitutos locais do ADR-0030, ou o Supabase Storage e o Resend
# verdadeiros se as chaves estiverem em `.docker/env`. Ver `docs/docker.md`.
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
REPOR_ADMIN=0
while [ $# -gt 0 ]; do
  case "$1" in
    --recriar) ACAO=recriar; shift ;;
    --parar) ACAO=parar; shift ;;
    --estado) ACAO=estado; shift ;;
    --sem-build) BUILD=0; shift ;;
    --repor-admin) REPOR_ADMIN=1; shift ;;
    -h|--help) sed -n '2,25p' "$0"; exit 0 ;;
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
    # A conta de administrador vive no `auth.users` do mesmo volume: foi apagada com ele, por isso o
    # email guardado deixaria de corresponder a conta nenhuma e o arranque voltaria a pedi-lo.
    if [ -f "$FICHEIRO_ENV" ] && grep -q '^ADMIN_EMAIL=' "$FICHEIRO_ENV"; then
      grep -v '^ADMIN_EMAIL=' "$FICHEIRO_ENV" > "$FICHEIRO_ENV.novo" && mv "$FICHEIRO_ENV.novo" "$FICHEIRO_ENV"
      chmod 600 "$FICHEIRO_ENV"
    fi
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
echo '4. Primeira conta de administrador da plataforma'
# Não há registo público (regra 1): alguém tem de ser o primeiro. É um `platform_admin` a sério, criado
# pela rota de administração do Supabase Auth, com o papel no `app_metadata`. Nada mais é semeado.
#
# Só o email fica em `.docker/env`. A palavra-passe é lida aqui, usada para criar a conta e não é escrita
# em sítio nenhum — quem a perder usa a recuperação da aplicação, ou corre `--repor-admin`.
ADMIN_EMAIL="$(grep '^ADMIN_EMAIL=' "$FICHEIRO_ENV" 2>/dev/null | cut -d= -f2- || true)"
if [ -z "$ADMIN_EMAIL" ] || [ "$REPOR_ADMIN" -eq 1 ]; then
  # Três formas, por esta ordem: as variáveis de ambiente (para correr sem terminal), o que se escreve
  # aqui, ou uma mensagem a explicar. A palavra-passe nunca é escrita em ficheiro.
  NOVO_EMAIL="${ADMIN_EMAIL_NOVO:-}"
  NOVA_PASSWORD="${ADMIN_PASSWORD:-}"
  if [ -z "$NOVO_EMAIL" ] || [ -z "$NOVA_PASSWORD" ]; then
    if [ -t 0 ]; then
      [ -n "$ADMIN_EMAIL" ] && printf '  Conta atual: %s\n' "$ADMIN_EMAIL"
      printf '  Email do administrador: '
      read -r NOVO_EMAIL
      printf '  Palavra-passe (mínimo 12 caracteres; não aparece): '
      read -rs NOVA_PASSWORD
      echo
    else
      echo "  $(vermelho 'Falta a conta de administrador') e não há terminal para a pedir."
      echo '  Corra outra vez num terminal, ou com as variáveis:'
      echo "    ADMIN_EMAIL_NOVO=o-seu@email ADMIN_PASSWORD='...' scripts/docker-local.sh"
    fi
  fi
  if [ -n "$NOVO_EMAIL" ] && [ -n "$NOVA_PASSWORD" ]; then
    ADMIN_EMAIL="$NOVO_EMAIL"
    GOTRUE_URL="http://127.0.0.1:$PORTA_AUTH/auth/v1" \
      node scripts/docker/criar-administrador.mjs "$ADMIN_EMAIL" "$NOVA_PASSWORD" --repor-password | sed 's/^/  /'
    unset NOVA_PASSWORD
    if [ -f "$FICHEIRO_ENV" ]; then
      grep -v '^ADMIN_EMAIL=' "$FICHEIRO_ENV" > "$FICHEIRO_ENV.novo" || true
      printf 'ADMIN_EMAIL=%s\n' "$ADMIN_EMAIL" >> "$FICHEIRO_ENV.novo"
      mv "$FICHEIRO_ENV.novo" "$FICHEIRO_ENV"
      chmod 600 "$FICHEIRO_ENV"
    fi
  fi
else
  echo "  $(verde 'OK')   $ADMIN_EMAIL (já existe; --repor-admin para trocar a palavra-passe)"
fi

echo
echo '5. Espelho `app.users` (migração 0006)'
psql_db -f /migrations/0006_espelho_de_users.sql >/dev/null
ESPELHADAS="$(psql_db -tAc 'select count(*) from app.users' | tr -d '[:space:]')"
echo "  $(verde 'OK')   $ESPELHADAS conta(s) em app.users"

echo
echo '6. Verificação'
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
# Sem dados semeados (ADR-0031), o que se verifica aqui é a página neutra. O cartão ativo, o bloqueado e
# o contacto privado são verificados pelo `scripts/docker-verificar.sh`, que cria os seus próprios.
verificar 'um token desconhecido dá a mesma página neutra com 404 (regra 4)' '404' \
  "$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PORTA_WEB/api/public/cards/TokenQueNaoExiste0001")"
verificar 'e não revela nada no corpo' 'nao' \
  "$(curl -s "http://127.0.0.1:$PORTA_WEB/api/public/cards/TokenQueNaoExiste0001" | grep -qiE 'sql|postgres|stack' && echo sim || echo nao)"
verificar 'a base de dados não tem cartões semeados' '0' \
  "$(psql_db -tAc 'select count(*) from app.cards' | tr -d '[:space:]')"
verificar 'o painel exige sessão' '401' \
  "$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PORTA_WEB/api/profiles")"
# Com tentativas: o `up --wait` pode devolver com o `web` ainda a ser recriado (ele depende do `api`, e
# uma alteração no ambiente recria os dois), e um `exec` num contentor que ainda não está a correr falha.
# Sem isto a verificação acusava uma configuração inválida que estava boa.
nginx_valido() {
  local tentativa
  for tentativa in $(seq 1 10); do
    if compose exec -T web nginx -t 2>&1 | grep -q 'syntax is ok'; then
      echo ok
      return 0
    fi
    sleep 1
  done
  echo nao
}
verificar 'a configuração do nginx do frontend é válida' 'ok' "$(nginx_valido)"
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

  Painel:              http://127.0.0.1:$PORTA_WEB
  Backend direto:      http://127.0.0.1:$PORTA_API/api/health
  Supabase Auth local: http://127.0.0.1:$PORTA_AUTH/auth/v1

  Entre com: ${ADMIN_EMAIL:-(ainda sem conta de administrador)}

  No primeiro login a aplicação **obriga a configurar o MFA**, porque é um administrador (regra 1):
  leia o QR Code com o Google Authenticator, o Authy ou o 1Password. A chave é gerada pelo GoTrue.

  A base de dados está vazia, de propósito. A partir daqui é tudo na aplicação, como em produção:
    1. criar a empresa em Empresas;
    2. convidar o administrador dela em Membros (o link do convite sai no log: $(printf '%s' 'docker compose --env-file .docker/env logs auth | grep -i confirmation'));
    3. criar perfis e cartões, e gravar os chips com o endereço que o servidor devolve.

FIM

[ "$FALHAS" -eq 0 ]

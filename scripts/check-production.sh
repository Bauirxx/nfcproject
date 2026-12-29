#!/usr/bin/env bash
# Verifica, contra um ambiente já publicado, as regras de borda do NFC Business:
# cabeçalhos de segurança (regra 9), CORS fechado, página pública neutra e `noindex` (regra 4) e
# ausência de fugas de informação. Faz apenas pedidos de leitura (GET/HEAD) e um POST vazio.
#
# Uso:
#   scripts/check-production.sh                      # usa os endereços de produção abaixo
#   scripts/check-production.sh --frontend https://… --api https://…
#   scripts/check-production.sh --rate-limits        # inclui os testes que geram 429 (ver aviso)
#
# `--rate-limits` dispara propositadamente limites e pode gerar alertas de picos (regra 11). Use-o em
# staging, ou em produção só quando quiser confirmar o limite e souber que vai ver o alerta.
#
# Parte do checklist da fase 5 (docs/deploy.md). Sai com 1 se alguma verificação falhar.
set -euo pipefail

FRONTEND='https://nfcproject-zeta.vercel.app'
API='https://nfcproject-im6b.onrender.com'
RATE_LIMITS=0

while [ $# -gt 0 ]; do
  case "$1" in
    --frontend) FRONTEND="${2:?--frontend precisa de um endereço}"; shift 2 ;;
    --api) API="${2:?--api precisa de um endereço}"; shift 2 ;;
    --rate-limits) RATE_LIMITS=1; shift ;;
    -h|--help) sed -n '2,14p' "$0"; exit 0 ;;
    *) echo "Opção desconhecida: $1" >&2; exit 2 ;;
  esac
done

FRONTEND="${FRONTEND%/}"
API="${API%/}"
PASS=0
FAIL=0
TIMEOUT=45

green() { printf '  \033[32mOK\033[0m   %s\n' "$1"; }
red()   { printf '  \033[31mFALHA\033[0m %s\n' "$1"; }

# ok <descrição> <condição-verdadeira?> [detalhe]
check() {
  if [ "$2" = '1' ]; then
    PASS=$((PASS + 1)); green "$1"
  else
    FAIL=$((FAIL + 1)); red "$1${3:+ — $3}"
  fi
}

# Cabeçalhos de uma resposta, em minúsculas, uma por linha. Não falha o script se o pedido falhar.
head_of() {
  curl -sS -D - -o /dev/null --max-time "$TIMEOUT" "$@" 2>/dev/null | tr -d '\r' | tr '[:upper:]' '[:lower:]' || true
}

body_of() {
  curl -sS --max-time "$TIMEOUT" "$@" 2>/dev/null || true
}

status_of() {
  curl -sS -o /dev/null -w '%{http_code}' --max-time "$TIMEOUT" "$@" 2>/dev/null || echo 000
}

has() { printf '%s' "$1" | grep -qiE "$2" && echo 1 || echo 0; }

# Quantos pedidos a um token inválido foram aceites (404) em `$2` tentativas paralelas; o resto levou 429.
# Em paralelo de propósito: em série, 250 pedidos a ~0,5 s cada levam mais de dois minutos e saem da
# janela de 60 s do limite, que assim nunca é atingido — um falso OK.
aceites_antes_do_limite() {
  { seq 1 "$2" \
      | xargs -P 10 -I{} curl -sS -o /dev/null -w '%{http_code}\n' --max-time "$TIMEOUT" "$1" 2>/dev/null \
      | grep -c '^404$'; } || true
}

# Idem, mas cada pedido leva um `X-Forwarded-For` **diferente e forjado**.
#
# Isto não mede o limite: mede se o cliente consegue escolher a chave do limite. Se o número de saltos
# estiver um acima da cadeia honesta daquele caminho, cada valor forjado abre um cesto novo e passam todos.
# Foi o que se mediu a 2026-12-17 no caminho direto, com 25 em 25 — ver o ADR-0041.
aceites_com_ip_forjado() {
  { seq 1 "$2" \
      | xargs -P 10 -I{} curl -sS -o /dev/null -w '%{http_code}\n' --max-time "$TIMEOUT" \
          -H 'X-Forwarded-For: 203.0.113.{}' "$1" 2>/dev/null \
      | grep -c '^404$'; } || true
}

echo
echo "Frontend: $FRONTEND"
echo "API (direta): $API"

echo
echo '1. Frontend: cabeçalhos de segurança (regra 9)'
H="$(head_of "$FRONTEND/")"
check 'responde 200' "$(has "$H" '^http/[0-9.]+ 200')"
check 'HSTS com 2 anos, subdomínios e preload' \
  "$(has "$H" 'strict-transport-security: max-age=6[0-9]{7}.*includesubdomains.*preload')" \
  "$(printf '%s' "$H" | grep -i '^strict-transport' || echo ausente)"
check "CSP com default-src 'self'" "$(has "$H" "content-security-policy:.*default-src 'self'")"
check "CSP com frame-ancestors 'none'" "$(has "$H" "content-security-policy:.*frame-ancestors 'none'")"
check 'CSP sem unsafe-inline nem unsafe-eval' \
  "$([ "$(has "$H" 'content-security-policy:.*unsafe-')" = 0 ] && echo 1 || echo 0)"
check 'X-Content-Type-Options: nosniff' "$(has "$H" 'x-content-type-options: nosniff')"
check 'Referrer-Policy presente' "$(has "$H" '^referrer-policy:')"
check 'Permissions-Policy presente' "$(has "$H" '^permissions-policy:')"
check 'sem X-Powered-By' "$([ "$(has "$H" '^x-powered-by:')" = 0 ] && echo 1 || echo 0)"
check 'noindex no HTML servido (regra 4)' \
  "$(has "$(body_of "$FRONTEND/")" '<meta name="robots" content="noindex')"

echo
echo '2. HTTP sem TLS é redirecionado'
HTTP_CODE="$(status_of "http://${FRONTEND#https://}/")"
check "http:// responde 3xx (obtido: $HTTP_CODE)" "$([ "${HTTP_CODE:0:1}" = '3' ] && echo 1 || echo 0)"

echo
echo '3. API: CORS fechado (regra 9), pelos dois caminhos'
for base in "$FRONTEND" "$API"; do
  H="$(head_of -H 'Origin: https://atacante.example' "$base/api/health")"
  check "sem Access-Control-Allow-Origin em $base" \
    "$([ "$(has "$H" '^access-control-allow-origin:')" = 0 ] && echo 1 || echo 0)" \
    "$(printf '%s' "$H" | grep -i '^access-control' || true)"
done

echo
echo '4. API direta: cabeçalhos próprios (o Vercel substitui-os no outro caminho)'
H="$(head_of "$API/api/health")"
check "CSP default-src 'none'" "$(has "$H" "content-security-policy:.*default-src 'none'")"
check 'CSP sem unsafe-inline' "$([ "$(has "$H" 'content-security-policy:.*unsafe-')" = 0 ] && echo 1 || echo 0)"
check 'X-Frame-Options: DENY' "$(has "$H" 'x-frame-options: deny')" \
  "$(printf '%s' "$H" | grep -i '^x-frame-options' || echo ausente)"
check 'HSTS presente' "$(has "$H" '^strict-transport-security:')"
check 'sem X-Powered-By' "$([ "$(has "$H" '^x-powered-by:')" = 0 ] && echo 1 || echo 0)"

echo
echo '5. Página pública: tudo o que não é um cartão ativo dá a mesma resposta neutra (regra 4)'
INVALID='AAAAAAAAAAAAAAAAAAAAAA'
H="$(head_of "$FRONTEND/api/public/cards/$INVALID")"
B="$(body_of "$FRONTEND/api/public/cards/$INVALID")"
check 'token inválido: 404' "$(has "$H" '^http/[0-9.]+ 404')"
check 'token inválido: no-store' "$(has "$H" 'cache-control: no-store')"
check 'X-Robots-Tag: noindex' "$(has "$H" 'x-robots-tag: noindex')"
check 'corpo só com o código de erro, sem detalhes' "$(has "$B" '^\{"error":\{"code":"not_found"\}\}$')" "$B"

echo
echo '6. Sem fugas de informação em erros (regra 9)'
B="$(body_of "$FRONTEND/api/nao-existe")"
check 'rota inexistente sem stack trace' \
  "$([ "$(has "$B" 'at .*\(|/apps/api/|node_modules|Error:')" = 0 ] && echo 1 || echo 0)" "$B"
CODE="$(status_of "$FRONTEND/api/companies")"
check "endpoint do painel sem sessão: 401 (obtido: $CODE)" "$([ "$CODE" = '401' ] && echo 1 || echo 0)"

echo
echo '7. Métodos e corpo'
CODE="$(status_of -X TRACE "$FRONTEND/api/health")"
check "TRACE recusado (obtido: $CODE)" "$([ "$CODE" != '200' ] && echo 1 || echo 0)"
# Corpo acima de 100 KB tem de ser recusado (regra 7). 200 KB de zeros, num endpoint público.
BIG="$(mktemp)"
trap 'rm -f "$BIG"' EXIT
head -c 204800 /dev/zero | tr '\0' 'a' > "$BIG"
CODE="$(curl -sS -o /dev/null -w '%{http_code}' --max-time "$TIMEOUT" -X POST \
  -H 'Content-Type: application/json' --data-binary "@$BIG" "$FRONTEND/api/public/events" 2>/dev/null || echo 000)"
check "corpo de 200 KB recusado com 413 ou 400 (obtido: $CODE)" \
  "$([ "$CODE" = '413' ] || [ "$CODE" = '400' ] && echo 1 || echo 0)"

if [ "$RATE_LIMITS" = '1' ]; then
  echo
  echo '8. Limites de pedidos (gera 429 e pode gerar alertas)'
  # 60 pedidos por minuto por IP na página pública (regra 4).
  #
  # Ver um 429 não basta, e foi por isso que esta verificação deixou passar o defeito encontrado a
  # 2026-12-10: se a chave do limite não for o IP do cliente — por exemplo quando o `trust proxy` não
  # corresponde à cadeia real de proxies — o limite passa a ser por IP de *proxy*. Aí cada pedido cai
  # num cesto diferente e deixa de haver limite por cliente, embora o código esteja correto. Por isso
  # conta-se quantos passam: com o limite a funcionar são cerca de 60, não 216 nem 250.
  #
  # Os dois caminhos são medidos em separado porque não são equivalentes: o ADR-0025 aceita que no
  # acesso direto ao Render o IP seja escolhido pelo cliente, mas pelo frontend o limite tem de valer.
  TOTAL=250
  TETO=120
  for CAMINHO in "pelo frontend|$FRONTEND" "direto à API|$API"; do
    NOME="${CAMINHO%%|*}"
    BASE="${CAMINHO#*|}"
    ACEITES="$(aceites_antes_do_limite "$BASE/api/public/cards/$INVALID" "$TOTAL")"
    check "$NOME: aparece 429 em $TOTAL pedidos dentro da janela" \
      "$([ "$ACEITES" -lt "$TOTAL" ] && echo 1 || echo 0)" \
      "nenhum 429 em $TOTAL pedidos"
    check "$NOME: o limite é por cliente e não por IP de proxy (aceites: $ACEITES, esperado ≤ $TETO)" \
      "$([ "$ACEITES" -le "$TETO" ] && echo 1 || echo 0)" \
      "passaram $ACEITES, ou seja cerca de $(( (ACEITES + 59) / 60 )) cestos de 60"
    # A outra metade, e a que faltava: o cliente não pode escolher a sua própria chave. Um salto a mais faz
    # o limite desaparecer sem nada falhar, e é o erro mais perigoso dos dois (ADR-0032, ADR-0041).
    FORJADOS="$(aceites_com_ip_forjado "$BASE/api/public/cards/$INVALID" "$TOTAL")"
    check "$NOME: um X-Forwarded-For forjado não cria cestos novos (aceites: $FORJADOS, esperado ≤ $TETO)" \
      "$([ "$FORJADOS" -le "$TETO" ] && echo 1 || echo 0)" \
      "passaram $FORJADOS de $TOTAL com um IP forjado em cada pedido: a chave do limite é escolhida pelo cliente"
  done
  if [ "$ACEITES" -gt "$TETO" ] || [ "${FORJADOS:-0}" -gt "$TETO" ]; then
    echo
    echo '   Se forem os ACEITES a passar do teto, o número de saltos está abaixo da cadeia real e o limite'
    echo '   é por proxy. Se forem os FORJADOS, está acima dela e o cliente escolhe o seu IP — pior.'
    echo '   No caminho direto, a correção não é o número: é o segredo do proxy (ADR-0041), porque as duas'
    echo '   cadeias têm comprimentos diferentes e um número só não serve as duas.'
    echo
    echo '   Para corrigir, meça a cadeia de proxies em vez de adivinhar o número (ADR-0032):'
    echo "     curl -sS -b <cookies de platform_admin> $FRONTEND/api/diagnostics/forwarding"
    echo '   Use o recommendedHops da resposta como TRUST_PROXY_HOPS (painel do Render E render.yaml) e'
    echo "   confirme repetindo com -H 'X-Forwarded-For: 1.2.3.4': o resolvedIp tem de ser o IP real."
  fi
else
  echo
  echo '8. Limites de pedidos: ignorado (corra com --rate-limits para verificar)'
fi

echo
echo "Resultado: $PASS verificações passaram, $FAIL falharam."
[ "$FAIL" -eq 0 ]

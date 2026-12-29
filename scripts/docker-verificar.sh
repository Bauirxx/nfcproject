#!/usr/bin/env bash
# Verificação funcional do stack em Docker, com ele já de pé (ADR-0029).
#
#   scripts/docker-local.sh        # levanta o stack
#   scripts/docker-verificar.sh    # e isto prova que funciona
#
# Duas partes:
#
#   1. `scripts/docker/verificar.mjs` — pelos endpoints a sério: login contra o Supabase Auth real,
#      cookies da regra 1, CSRF, RBAC por papel, isolamento entre empresas pela API, ciclo de vida do
#      cartão, página pública, VCF e a lista fechada de eventos.
#   2. aqui — pela base de dados, com o papel `app_backend`: o que a RLS e os privilégios recusam.
#
# Nada disto está nos testes automáticos do repositório, porque exige a plataforma inteira de pé: o
# `pnpm test` não tem servidor, e os testes de integração têm PostgreSQL mas não têm Auth.
# Os backticks nos textos em português são pontuação, não substituição de comandos.
# shellcheck disable=SC2016
set -uo pipefail

cd "$(dirname "$0")/.."

FICHEIRO_ENV=.docker/env
verde() { printf '\033[32m%s\033[0m' "$1"; }
vermelho() { printf '\033[31m%s\033[0m' "$1"; }

[ -f "$FICHEIRO_ENV" ] || {
  echo "$(vermelho 'Falta .docker/env.') Corra primeiro: scripts/docker-local.sh" >&2
  exit 1
}
docker info >/dev/null 2>&1 || {
  echo "$(vermelho 'O Docker não está a correr.')" >&2
  exit 1
}

compose() { docker compose --env-file "$FICHEIRO_ENV" "$@"; }

curl -fsS http://127.0.0.1:3000/api/health >/dev/null 2>&1 || {
  echo "$(vermelho 'O backend não responde.') Corra: scripts/docker-local.sh" >&2
  exit 1
}

FALHAS=0
verificar() {
  local nome="$1" esperado="$2" obtido="$3"
  if [ "$obtido" = "$esperado" ]; then
    printf '  %s   %s\n' "$(verde 'OK')" "$nome"
  else
    printf '  %s %s\n        esperado: %s\n        obtido:   %s\n' "$(vermelho 'FALHA')" "$nome" "$esperado" "$obtido"
    FALHAS=$((FALHAS + 1))
  fi
}

# O backend reinicia antes de começar. Motivo: os limites de tentativas são contadores em memória
# (regra 1: 5 logins por minuto por IP) e esta verificação faz 5 logins. Sem o reinício, correr o script
# duas vezes no mesmo minuto dava vinte falhas sem relação aparente — era o 429 a propagar-se.
# Reiniciar um backend local não custa nada e torna a verificação repetível.
echo
echo '0. Reiniciar o backend (limpa os contadores de tentativas em memória)'
compose restart api >/dev/null
for tentativa in $(seq 1 30); do
  curl -fsS http://127.0.0.1:3000/api/health >/dev/null 2>&1 && break
  [ "$tentativa" -lt 30 ] || { echo "  $(vermelho 'FALHA') o backend não voltou"; exit 1; }
  sleep 1
done
echo "  $(verde 'OK')   backend de pé"

como_postgres() {
  compose exec -T db psql -U postgres -d postgres -tAq -c "$1" 2>&1 | tr -d '\r' || true
}

# Apaga as empresas que a verificação criou, como `postgres`.
#
# Duas coisas que se descobriram aqui e que vale a pena saber:
#
#  1. a API **não tem** DELETE de empresas, de propósito (regra 11: o histórico não se reescreve);
#  2. nem o superutilizador apaga uma empresa com histórico pela via normal — a chave estrangeira do
#     `audit_logs` é `on delete set null`, e o gatilho append-only recusa esse próprio UPDATE. A regra 11
#     é mais forte do que parecia.
#
# Por isso a limpeza desliga o gatilho **dentro de uma transação**, apaga só os registos das empresas da
# verificação, apaga as empresas e volta a ligá-lo. Isto é o privilégio do dono do schema numa base de
# dados local, nunca da aplicação: o `app_backend` continua a ser recusado, como o bloco 8 verifica. O
# estado do gatilho é confirmado logo a seguir.
limpar_empresas() {
  como_postgres "$(cat <<'SQL'
begin;
alter table app.audit_logs disable trigger audit_logs_no_change;
delete from app.audit_logs where company_id in (select id from app.companies where name like 'Verificacao %');
-- Os lotes do inventário não pertencem a nenhuma organização, por isso não saem com elas (T-BE-26).
delete from app.card_units where lot_id in (select id from app.card_lots where reference like 'L-VER-%');
delete from app.card_lots where reference like 'L-VER-%';
-- As faturas e os pagamentos são `on delete restrict` de propósito (T-BE-32): apagar o cliente não apaga o
-- histórico do que lhe foi faturado. Aqui, numa base de dados local e só para as empresas da verificação,
-- apagam-se antes das empresas — em produção um cliente com faturas desativa-se, não se apaga.
delete from app.payments where company_id in (select id from app.companies where name like 'Verificacao %');
delete from app.invoices where company_id in (select id from app.companies where name like 'Verificacao %');
-- Os domínios de destino não pertencem a nenhuma organização (T-BE-29): saem pelo nome.
delete from app.redirect_domains where domain like 'destino-%.exemplo.test';
with apagadas as (delete from app.companies where name like 'Verificacao %' returning 1) select count(*) from apagadas;
alter table app.audit_logs enable trigger audit_logs_no_change;
commit;
SQL
)" | grep -E '^[0-9]+$' | tail -1
}

# Saída 2 = o limite de tentativas foi atingido mesmo assim; não é uma falha de verificação.
node scripts/docker/verificar.mjs
ESTADO_HTTP=$?
case "$ESTADO_HTTP" in
  0) ;;
  2)
    echo
    echo "$(vermelho 'Verificação interrompida pelo limite de tentativas.') Espere um minuto e repita."
    echo "  ($(limpar_empresas) empresa(s) de verificação apagada(s))"
    exit 2
    ;;
  *) FALHAS=$((FALHAS + 1)) ;;
esac

# ----------------------------------------------------------------------------------------------------
# Parte 2: o que a base de dados recusa ao papel da aplicação. Liga-se como `app_backend`, com a
# password de `.docker/env` — é a ligação que o backend usa, não a do superutilizador.
# ----------------------------------------------------------------------------------------------------
echo
echo '10. Privilégios do app_backend na base de dados (regras 3 e 11)'

SENHA="$(grep '^APP_BACKEND_PASSWORD=' "$FICHEIRO_ENV" | cut -d= -f2-)"

# Corre SQL com o papel da aplicação e devolve a saída, **sem** deixar o estado do psql abortar o
# script. O `|| true` é essencial: com `pipefail`, um `psql` que falha (o que aqui é o resultado
# esperado) fazia o pipeline devolver erro mesmo quando o `grep` encontrava a mensagem certa, e a
# verificação dizia o contrário do que via.
como_backend() {
  compose exec -T -e PGPASSWORD="$SENHA" db \
    psql -h 127.0.0.1 -U app_backend -d postgres -tAq -c "$1" 2>&1 | tr -d '\r' || true
}

# Idem, mas com o contexto RLS de uma empresa dentro da transação, como o backend faz em cada pedido.
# Sem isto, a RLS filtra tudo, um `update` afeta 0 linhas **sem erro**, e um teste de append-only que
# procurasse um erro passava sem provar nada.
como_backend_na_empresa() {
  compose exec -T -e PGPASSWORD="$SENHA" db \
    psql -h 127.0.0.1 -U app_backend -d postgres -tAq 2>&1 <<SQL | tr -d '\r' || true
begin;
select set_config('app.company_id', '$1', true), set_config('app.is_platform_admin', 'false', true);
$2
commit;
SQL
}

# 'recusado' se a saída contiver uma recusa do PostgreSQL; 'PASSOU' se a operação foi aceita.
foi_recusado() {
  case "$1" in
    *'permission denied'*|*'denied'*|*'violates'*|*'append'*|*'não existe'*|*'does not exist'*) echo recusado ;;
    *) echo PASSOU ;;
  esac
}

verificar 'a aplicação liga-se como app_backend' 'app_backend' \
  "$(como_backend 'select current_user' | tail -1 | tr -d '[:space:]')"

# O schema `auth` é do GoTrue. Se o `app_backend` o alcançasse, o backend podia ler os dados de
# autenticação de todos — e o espelho `app.users` deixava de ser a única fonte do papel.
verificar 'o app_backend não alcança o schema auth do GoTrue' 'recusado' \
  "$(foi_recusado "$(como_backend 'select count(*) from auth.users')")"

# `audit_logs` é append-only (regra 11): nem a aplicação pode reescrever o histórico. Tem de ser com
# contexto de empresa e sobre linhas que existem, senão não se está a testar a proteção.
# A empresa é a que a verificação acabou de criar pela API: não há dados semeados (ADR-0031).
EMPRESA="$(como_postgres "select id from app.companies where name like 'Verificacao %' order by created_at desc limit 1" | tail -1 | tr -d '[:space:]')"
verificar 'a empresa criada pela verificação está na base de dados' 'sim' \
  "$([ -n "$EMPRESA" ] && echo sim || echo nao)"

LINHAS="$(como_backend_na_empresa "$EMPRESA" 'select count(*) from app.audit_logs;' | sed -n '2p' | tr -d '[:space:]')"
verificar 'com contexto de empresa, a RLS mostra os registos dessa empresa' 'sim' \
  "$([ "${LINHAS:-0}" -gt 0 ] 2>/dev/null && echo sim || echo nao)"

verificar 'nem a aplicação pode alterar audit_logs' 'recusado' \
  "$(foi_recusado "$(como_backend_na_empresa "$EMPRESA" "update app.audit_logs set action = 'alterado' where company_id = '$EMPRESA';")")"
verificar 'nem apagar de audit_logs' 'recusado' \
  "$(foi_recusado "$(como_backend_na_empresa "$EMPRESA" "delete from app.audit_logs where company_id = '$EMPRESA';")")"

# Sem contexto de empresa na transação, a RLS não deixa ver dados de nenhuma.
verificar 'sem contexto de empresa, a RLS não devolve perfis' '0' \
  "$(como_backend 'select count(*) from app.profiles' | tail -1 | tr -d '[:space:]')"

verificar 'o login ficou registado em audit_logs' 'sim' \
  "$(como_postgres "select count(*) > 0 from app.audit_logs where action = 'auth.login'" | tail -1 | tr -d '[:space:]' | sed 's/^t$/sim/;s/^f$/nao/')"

# T-BE-24: a mudança de tipo de cliente guarda os dois valores. O contrato da auditoria não devolve o
# `metadata` ao cliente, por isso é aqui que se vê — na linha que ficou escrita.
verificar 'a mudança de tipo de cliente guardou o valor anterior e o novo' 'individual>company' \
  "$(como_postgres "select (metadata->>'from') || '>' || (metadata->>'to') from app.audit_logs where action = 'company.kind_changed' order by created_at desc limit 1" | tail -1 | tr -d '[:space:]')"

# T-BE-41: o reenvio não tem ação própria no `audit_logs` — a lista de ações é fechada e acrescentar uma
# obrigaria a uma migração aplicada em produção antes deste código. Distingue-se pelo `metadata`, e é aqui
# que se confirma que lá ficou.
verificar 'o reenvio de convite ficou na auditoria marcado como reenvio' 'true' \
  "$(como_postgres "select metadata->>'resent' from app.audit_logs where action = 'member.invited' and metadata ? 'resent' order by created_at desc limit 1" | tail -1 | tr -d '[:space:]')"

# T-BE-25: a mudança de contrato guarda o que entrou e o que saiu, pelo mesmo motivo.
verificar 'a mudança de serviços guardou o que foi tirado' 'cards' \
  "$(como_postgres "select metadata->>'removed' from app.audit_logs where action = 'company.services_changed' and metadata->>'removed' <> '' order by created_at desc limit 1" | tail -1 | tr -d '[:space:]')"

# Os contratos são do operador, não do cliente. Um `delete` que a RLS não autoriza não dá erro: apaga zero
# linhas, em silêncio. Por isso verifica-se pelo efeito — o que interessa é que nada saiu.
verificar 'nem com o contexto da própria empresa a aplicação apaga contratos' '5' \
  "$(como_backend_na_empresa "$EMPRESA" "delete from app.company_services where company_id = '$EMPRESA';" >/dev/null; como_postgres "select count(*) from app.company_services where company_id = '$EMPRESA'" | tail -1 | tr -d '[:space:]')"

# T-BE-26: o inventário é da plataforma. O cliente não lê lotes nem unidades, mesmo com o seu contexto —
# e, como um `select` sem autorização devolve zero linhas em silêncio, é pelo número que se vê. A empresa
# aqui é a que recebeu a unidade na secção 11 da verificação funcional, não a última criada.
EMPRESA_INV="$(como_postgres 'select company_id from app.card_assignments order by assigned_at desc limit 1' | tail -1 | tr -d '[:space:]')"
verificar 'a atribuição criada pela verificação está na base de dados' 'sim' \
  "$([ -n "$EMPRESA_INV" ] && echo sim || echo nao)"
verificar 'nem com o seu contexto o cliente lê os lotes da plataforma' '0' \
  "$(como_backend_na_empresa "$EMPRESA_INV" 'select count(*) from app.card_lots;' | sed -n '2p' | tr -d '[:space:]')"
verificar 'nem as unidades físicas' '0' \
  "$(como_backend_na_empresa "$EMPRESA_INV" 'select count(*) from app.card_units;' | sed -n '2p' | tr -d '[:space:]')"
# A unidade que lhe foi vendida e depois devolvida: a atribuição fica, fechada. É o passaporte do cartão.
verificar 'mas lê a sua própria atribuição, já fechada' 'sim' \
  "$(como_backend_na_empresa "$EMPRESA_INV" "select count(*) from app.card_assignments where company_id = '$EMPRESA_INV';" | sed -n '2p' | tr -d '[:space:]' | sed 's/^0$/nao/;s/^[1-9].*/sim/')"
# O id da unidade vem de uma consulta privilegiada de propósito: com um `select from app.card_units` dentro
# do contexto do cliente, a RLS devolvia zero linhas, o `insert` afetava zero linhas **sem erro**, e a
# verificação dizia «recusado» sem a política de insert ter sido posta à prova.
UNIDADE_INV="$(como_postgres "select unit_id from app.card_assignments where company_id = '$EMPRESA_INV' limit 1" | tail -1 | tr -d '[:space:]')"
verificar 'e não cria atribuições (a venda é da plataforma)' 'recusado' \
  "$(foi_recusado "$(como_backend_na_empresa "$EMPRESA_INV" "insert into app.card_assignments (unit_id, company_id, serial, lot_reference) values ('$UNIDADE_INV', '$EMPRESA_INV', 'T-RLS', 'L-RLS');")")"

# T-BE-27: sem delegação ativa, o contexto de operador não lê os dados privados de um cliente. É a
# diferença entre a política antiga (`is_platform_admin or ...`) e a desta migração.
como_operador() {
  compose exec -T -e PGPASSWORD="$SENHA" db \
    psql -h 127.0.0.1 -U app_backend -d postgres -tAq 2>&1 <<SQL | tr -d '\r' || true
begin;
select set_config('app.is_platform_admin', 'true', true);
$1
commit;
SQL
}
verificar 'sem delegação, o contexto de operador não lê perfis de clientes' '0' \
  "$(como_operador 'select count(*) from app.profiles;' | sed -n '2p' | tr -d '[:space:]')"
verificar 'nem os envios de contacto, que são dados de terceiros' '0' \
  "$(como_operador 'select count(*) from app.contact_shares;' | sed -n '2p' | tr -d '[:space:]')"
# Dados de operação: o operador mantém o acesso, senão não há suporte nem faturação (ADR-0036).
verificar 'mas continua a ver os cartões vendidos (dados de operação)' 'sim' \
  "$(como_operador 'select count(*) from app.cards;' | sed -n '2p' | tr -d '[:space:]' | sed 's/^0$/nao/;s/^[1-9].*/sim/')"
# A linha da delegação em si já não está cá: `grantee_id` tem `on delete cascade` e a verificação funcional
# apaga as contas que criou antes de chegarmos aqui. O que fica — e é o que a regra 11 exige — é a auditoria.
verificar 'o motivo da delegação ficou na auditoria' 'sim' \
  "$(como_postgres "select count(*) > 0 from app.audit_logs where action = 'access.granted' and metadata->>'reason' <> ''" | tail -1 | tr -d '[:space:]' | sed 's/^t$/sim/;s/^f$/nao/')"

# T-BE-30: os contactos deixados no formulário público são dados privados do cliente — o contexto de
# operador não lhes chega. A verificação funcional apaga o contacto que criou, por isso insere-se aqui um
# com privilégio de dono (nunca da aplicação) só para pôr a política à prova, e apaga-se a seguir.
PERFIL_LEAD="$(como_postgres "select id from app.profiles where company_id = '$EMPRESA' limit 1" | tail -1 | tr -d '[:space:]')"
if [ -n "$PERFIL_LEAD" ]; then
  como_postgres "insert into app.leads (company_id, profile_id, name, email)
    values ('$EMPRESA', '$PERFIL_LEAD', 'Contacto RLS', 'rls@exemplo.test')" >/dev/null
  verificar 'sem delegação, o contexto de operador não lê os contactos recebidos' '0' \
    "$(como_operador 'select count(*) from app.leads;' | sed -n '2p' | tr -d '[:space:]')"
  verificar 'mas a própria organização lê os seus' 'sim' \
    "$(como_backend_na_empresa "$EMPRESA" "select count(*) from app.leads where company_id = '$EMPRESA';" | sed -n '2p' | tr -d '[:space:]' | sed 's/^0$/nao/;s/^[1-9].*/sim/')"
  como_postgres "delete from app.leads where email = 'rls@exemplo.test'" >/dev/null
fi

# T-BE-29: a lista de domínios de destino é da plataforma. O cliente lê-a (precisa de saber o que é aceite)
# e não lhe escreve. Um `insert` que a RLS não autoriza é recusado com erro, porque há `with check`.
verificar 'o cliente não acrescenta domínios de destino' 'recusado' \
  "$(foi_recusado "$(como_backend_na_empresa "$EMPRESA" "insert into app.redirect_domains (domain) values ('rls.exemplo.test');")")"

# T-BE-32: a faturação é dado de operação (ADR-0040) — o operador vê-a, porque sem isso não a emite; a
# organização vê a sua, porque quem não vê o que lhe é faturado não pode contestar nada.
verificar 'o contexto de operador lê as faturas (dados de operação)' 'sim' \
  "$(como_operador 'select count(*) from app.invoices;' | sed -n '2p' | tr -d '[:space:]' | sed 's/^0$/nao/;s/^[1-9].*/sim/')"
verificar 'e a organização não escreve nas suas próprias faturas' 'recusado' \
  "$(foi_recusado "$(como_backend_na_empresa "$EMPRESA" "insert into app.invoices (company_id, reference, description, amount_cents) values ('$EMPRESA', 'FT-RLS-0001', 'Fatura inventada pelo cliente', 100);")")"
# A fatura tem de ser DESTA organização e tem de estar visível ao cliente, senão o `insert ... select`
# insere zero linhas, nenhuma política é violada e a verificação passava por engano — foi o que aconteceu
# na primeira execução desta secção, a 2026-12-16.
como_postgres "insert into app.invoices (id, company_id, reference, description, amount_cents)
  values ('inv_rlscheck', '$EMPRESA', 'FT-RLS-0000', 'Fatura so para provar a RLS', 1000)
  on conflict (id) do nothing" >/dev/null
verificar 'o cliente vê a fatura que lhe foi emitida' 'sim' \
  "$(como_backend_na_empresa "$EMPRESA" "select count(*) from app.invoices where id = 'inv_rlscheck';" | sed -n '2p' | tr -d '[:space:]' | sed 's/^0$/nao/;s/^[1-9].*/sim/')"
verificar 'nem regista pagamentos a si própria' 'recusado' \
  "$(foi_recusado "$(como_backend_na_empresa "$EMPRESA" "insert into app.payments (invoice_id, company_id, method, amount_cents) select id, company_id, 'cash', 100 from app.invoices where id = 'inv_rlscheck';")")"
como_postgres "delete from app.payments where invoice_id = 'inv_rlscheck'; delete from app.invoices where id = 'inv_rlscheck'" >/dev/null

verificar 'nenhuma password nem token nos audit_logs' 'nao' \
  "$(como_postgres "select count(*) > 0 from app.audit_logs where (to_jsonb(app.audit_logs.*)::text ~* '(password|secret|bearer |eyJ)')" | tail -1 | tr -d '[:space:]' | sed 's/^t$/sim/;s/^f$/nao/')"

echo
echo '11. Limpeza'
verificar 'as empresas da verificação foram apagadas' '0' \
  "$(limpar_empresas >/dev/null; como_postgres "select count(*) from app.companies where name like 'Verificacao %'" | tail -1 | tr -d '[:space:]')"
verificar 'e os lotes de inventário da verificação também' '0' \
  "$(como_postgres "select count(*) from app.card_lots where reference like 'L-VER-%'" | tail -1 | tr -d '[:space:]')"
# Se o gatilho ficasse desligado, a garantia de append-only ficava silenciosamente desfeita.
verificar 'e o gatilho append-only do audit_logs voltou a ficar ligado' 'O' \
  "$(como_postgres "select tgenabled from pg_trigger where tgname = 'audit_logs_no_change'" | tail -1 | tr -d '[:space:]')"

echo
if [ "$FALHAS" -eq 0 ]; then
  echo "$(verde 'A plataforma inteira responde como deve.')"
else
  echo "$(vermelho "$FALHAS bloco(s) de verificação falharam.")"
fi
[ "$FALHAS" -eq 0 ]

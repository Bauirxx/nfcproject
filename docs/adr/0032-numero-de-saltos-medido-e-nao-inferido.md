# ADR-0032 — O número de saltos de proxy mede-se no ambiente, não se infere do código

- Estado: aceite
- Data: 2026-12-10
- Requisitos: CLAUDE.md regras 1, 4 e 6; tarefa T-BE-22
- Relacionado: ADR-0014 (página pública no backend), ADR-0021 (logs e alertas), ADR-0025 (o IP do cliente não é
  uma identidade de confiança), ADR-0029 (ambiente local em Docker)

## Contexto

Todos os limites por IP do backend — página pública, VCF, eventos públicos, a metade por IP do login e da
recuperação — usam `clientIp(req)`, que é `req.ip` do Express. O valor de `req.ip` depende de
`app.set('trust proxy', TRUST_PROXY_HOPS)`: um **número de saltos**, não uma propriedade do nosso código.

O `proxy-addr` monta a lista `[endereço da ligação, ...X-Forwarded-For invertido]`, percorre-a enquanto o
índice for menor do que o número configurado, e devolve o primeiro endereço em que para. Consequência, agora
fixada por testes em `apps/api/src/diagnostics/forwarding.test.ts` com pedidos reais:

| Saltos configurados | Cadeia honesta de 3 entradas | Efeito |
|---------------------|------------------------------|--------|
| 3 (= nº de entradas) | o IP do visitante | correto |
| 2 | o IP do proxy intermédio | **todos os visitantes no mesmo cesto** |
| 1 | o IP do proxy seguinte | idem, com menos cestos ainda |
| 4 (= mais um) | a entrada que o cliente escrever | **o cliente escolhe o seu IP** |

O ADR-0025 fixou `TRUST_PROXY_HOPS=2`, partindo de uma cadeia honesta de duas entradas no caminho do edge
(Vercel → proxy do Render → aplicação), verificada num servidor local. Em produção, a 2026-12-09, a secção 8
do `scripts/check-production.sh` mediu outra coisa: 250 pedidos paralelos a um token inválido deram **216
aceites** pelo caminho direto (cerca de quatro cestos de 60, ou seja quatro IPs distintos de proxy em vez de
um visitante) e **250 aceites** pelo caminho do frontend (nenhum 429). O limite de 60/min da regra 4 não
estava a funcionar por nenhum dos caminhos.

Duas lições, e é a segunda que importa:

1. O valor em vigor em produção não era 2 — ficou no `default` de 1, porque o serviço do Render não está
   ligado ao blueprint e a variável do `render.yaml` nunca chegou ao painel.
2. **Mais grave: a avaria é silenciosa.** Nada falha, nada regista erro, nenhum teste local a apanha — os
   limites continuam a responder 200 e passam a contar por proxy. O comprimento da cadeia é uma propriedade
   da infraestrutura do Vercel e do Render, que mudam sem nos avisar, e o único sintoma é estatístico. A
   primeira versão da verificação (70 pedidos em série, a perguntar «apareceu algum 429?») dava OK: 70
   pedidos em série a ~0,5 s saem da janela de 60 s e nunca chegam ao limite.

Corrigir o número por inferência resolveria o sintoma de hoje e deixaria a causa: continuaríamos sem forma de
saber o valor certo, nem de notar quando deixasse de ser.

## Decisão

1. **O número de saltos é medido em cada ambiente, não deduzido.** Endpoint
   `GET /api/diagnostics/forwarding`, que devolve a cadeia como a aplicação a recebe: endereço da ligação,
   `X-Forwarded-For` sem filtragem, o `req.ip` resolvido, o número configurado, o número recomendado
   (= nº de entradas) e se coincidem.
2. **Só o operador da plataforma.** Permissão nova `platform.diagnostics`, atribuída apenas a
   `platform_admin`. Expõe o IP de quem chama e endereços internos da infraestrutura; nenhum papel de
   cliente a tem. Com teste por papel, incluindo 401 sem sessão.
3. **A confirmação faz-se com dois pedidos**, e está escrita no comentário do endpoint:
   - sem cabeçalho: `recommendedHops` é o valor a configurar e `resolvedIp` tem de ser o IP real;
   - com `-H 'X-Forwarded-For: 1.2.3.4'`: a entrada forjada aparece em `forwardedFor` e `resolvedIp` tem de
     continuar a ser o IP real. Se devolver `1.2.3.4`, o número está um salto acima do real e a cadeia é
     forjável.

   A segunda metade não é um extra: é o que distingue «certo» de «alto demais», e os dois erros têm sinais
   opostos — um torna o limite global, o outro torna-o inútil.
4. **A medição só é válida sem cabeçalho**, e o endpoint não o esconde: num pedido com cadeia forjada o
   `recommendedHops` vem errado de propósito (conta a entrada do cliente). Fixado por teste.
5. **`TRUST_PROXY_HOPS` fica marcado como por confirmar** no `render.yaml` e em `config/env.ts`, com a
   explicação dos dois sentidos do erro, até haver medição contra a produção.
6. **O ADR-0025 não é substituído.** O risco que ele aceita — um pedido direto ao Render forja a cabeça da
   cadeia — mantém-se, e a mitigação continua a ser a da fase 5 (domínio próprio, backend atrás do mesmo
   edge). Este ADR trata de outra coisa: saber qual é o número certo e notar quando deixa de o ser.

## Alternativas consideradas

- **Pôr `TRUST_PROXY_HOPS=3` por inferência** a partir da contagem dos cestos. É a hipótese mais provável,
  mas é uma hipótese: 216 aceites em 250 dizem «cerca de quatro valores distintos», não dizem o comprimento
  da cadeia. E um salto a mais é pior do que um a menos — passa de limite global a limite forjável. Medir
  custa um endpoint.
- **Lista de proxies de confiança em vez de um número.** Já recusada no ADR-0025, pela mesma razão: os
  endereços do edge do Vercel não são um conjunto estável e publicado.
- **Registar a cadeia nos logs de todos os pedidos.** Resolvia a medição sem endpoint novo, mas punha o IP
  de cada visitante nos logs em claro — ao contrário da regra 6, que só admite o IP em hash com sal diário.
- **Deduzir os saltos em cada pedido** (confiar na cadeia toda e tomar a entrada mais à esquerda). É
  exatamente o caso «um salto a mais»: qualquer cliente passaria a escolher o seu IP em todos os endpoints,
  não só no caminho direto.
- **Alerta automático quando `req.ip` se repete demais.** Atraente, mas um limite legítimo a ser atingido
  por um visitante real é indistinguível do sintoma; daria alarmes falsos e não substitui a medição.

## Consequências

- Ficheiros novos: `apps/api/src/diagnostics/forwarding.ts` (sem dependências do Nest, para ser testável),
  `diagnostics.controller.ts`, e os testes `forwarding.test.ts` (13, com servidor efémero e pedidos reais) e
  `diagnostics.controller.test.ts` (6, autorização por papel).
- A semântica do `proxy-addr` passa a estar fixada por testes. Era conhecimento que vivia só na tabela do
  ADR-0025: uma atualização do Express podia mudá-la sem nada falhar.
- `packages/shared/src/permissions.ts` ganha `platform.diagnostics`. É a primeira permissão exclusiva do
  operador fora da gestão de empresas, e serve de molde às do painel do operador (fase 1 da evolução).
- T-BE-22 fica **Em testes**: o código e a ferramenta de medição estão prontos e verificados localmente; o
  critério fecha quando a medição em produção fixar o número e a secção 8 do `scripts/check-production.sh`
  passar pelo caminho do frontend.
- **Medição feita em produção a 2026-12-17**, e fechou a T-BE-22. A cadeia tem **4** entradas pelo caminho do
  Vercel — visitante, edge do Vercel (AWS Cidade do Cabo), Cloudflare à frente do Render, balanceador do
  Render. Estava configurado 2, e `req.ip` devolvia o endereço da Cloudflare: todos os visitantes no mesmo
  cesto. Com `TRUST_PROXY_HOPS=4` no painel do Render, `matchesConfigured: true` e
  `check-production.sh --rate-limits` passou de 3 falhas a **30 de 30** (58 aceites em 250 pelo frontend).
- **As duas metades do ponto 3 foram feitas, e deram respostas diferentes conforme o caminho.** Com 25
  pedidos, cada um com um `X-Forwarded-For` forjado diferente: **pelo frontend, 15 bloqueados** — a cadeia
  forjada não cria cestos novos, logo 4 não está alto demais, que era o que faltava provar; **direto ao
  Render, os 25 passaram**. Por esse caminho a cadeia honesta tem 3 entradas e não 4, por isso a entrada
  forjada cai exatamente no índice que o `trust proxy = 4` devolve. É o risco que o ponto 6 deste ADR diz
  manter-se, e **mudou de forma com a correção**: com 2, o caminho direto não era forjável — era globalmente
  limitado, o que é outra avaria e não uma proteção. Um único número não pode servir os dois caminhos ao
  mesmo tempo, e entre eles escolheu-se o que os clientes usam. A mitigação continua a ser a da fase 5
  (domínio próprio com o backend atrás do mesmo edge); mais barata, se se quiser antes disso: o rewrite do
  Vercel passar um cabeçalho secreto e a API recusar os pedidos públicos que não o tragam — precisaria de ADR
  próprio.
- O endpoint não escreve em `audit_logs`: é uma leitura, sem efeito e sem dados de clientes. Se vier a
  devolver mais do que a cadeia do próprio pedido, passa a ser auditado.

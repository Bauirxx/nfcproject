# ADR-0041 — O backend passa a saber por que porta o pedido entrou

- Estado: aceite
- Data: 2026-12-17
- Requisitos: CLAUDE.md regras 1, 4 e 6; tarefa T-BE-33
- Relacionado: ADR-0025 (o IP do cliente não é uma identidade de confiança), ADR-0032 (o número de saltos
  mede-se), ADR-0014 (página pública no backend)

## Contexto

A T-BE-22 fechou a 2026-12-17 com `TRUST_PROXY_HOPS` medido em produção: a cadeia honesta pelo caminho do
Vercel tem **4** entradas. Com esse número, os limites por IP passaram a valer por visitante — 58 aceites em
250 pedidos, quando antes passavam os 250.

A mesma medição revelou o reverso, e é esta a razão deste ADR. A segunda metade da confirmação do ADR-0032 —
25 pedidos, cada um com um `X-Forwarded-For` forjado diferente — deu resultados opostos conforme o caminho:

| Caminho | Resultado | Porquê |
|---------|-----------|--------|
| `nfcproject-zeta.vercel.app` (o dos clientes) | 15 dos 25 **bloqueados** | a cadeia honesta tem 4 entradas; a forjada fica à esquerda delas e é ignorada |
| `nfcproject-im6b.onrender.com` (direto) | **25 aceites**, 25 cestos | a cadeia honesta tem 3 entradas, e a forjada cai exatamente no índice que `trust proxy = 4` devolve |

Dois pontos que esta tabela não deve deixar passar:

1. **Isto mudou de forma com a correção da T-BE-22.** Com `2`, o caminho direto não era forjável — era
   globalmente limitado. Um cesto global é um limite mau; um cesto escolhido pelo cliente não é limite
   nenhum. A correção melhorou o caminho que conta e piorou o outro.
2. **Nenhum número resolve os dois.** A cadeia tem comprimentos diferentes conforme a porta, e o
   `trust proxy` do Express é um número por aplicação, não por pedido. Não é um valor mal escolhido: é que o
   backend não tem como saber por onde o pedido entrou.

Foi considerado e recusado distinguir os caminhos pela **forma** da cadeia (comprimento, ou validar que o
penúltimo salto é da Cloudflare e o último é privado). Não funciona: um cliente que acrescente uma entrada ao
pedido direto produz uma cadeia de 4 entradas com exatamente a mesma forma da legítima. Tudo o que o cliente
pode escrever, o cliente pode imitar.

Também foi recusada uma lista de endereços de confiança, pela razão do ADR-0025: os endereços do edge do
Vercel não são um conjunto estável e publicado.

Resta uma coisa que o cliente não pode imitar: um segredo que só o nosso proxy conhece.

## Decisão

1. **O proxy do Vercel põe um segredo partilhado em cada pedido que reencaminha para `/api/*`**, com um
   `transform` de `request.headers` e `op: set` — o padrão que a documentação da Vercel descreve para
   «restricting your origin to Vercel traffic». O `set` **substitui** o valor que o cliente tenha enviado,
   e é isso que impede o visitante de fornecer o seu próprio.
2. **O backend usa o segredo para decidir em que cadeia acredita, e não para autorizar nada.**
   - com o segredo certo: o pedido entrou pela nossa porta, a cadeia tem a forma medida, e `req.ip` vale;
   - sem ele: nenhuma entrada do `X-Forwarded-For` é lida, e o IP passa a ser o da ligação TCP.
3. **Quem não traga o segredo continua a ser servido.** Não há 401, 403 nem 404 novos. O pedido direto
   responde como sempre respondeu — com um IP menos preciso, que junta todo esse tráfego num cesto só. É um
   limite global, que é mau, mas honesto: não se deixa enganar.
4. **Activação gradual, e a ordem é parte da decisão.** `EDGE_SHARED_SECRET` é opcional no backend; sem ele
   nada muda. A ordem segura é **Vercel primeiro, Render depois**. Ao contrário, haveria um intervalo em que
   todo o tráfego do site contaria num cesto só — degradado, não partido, mas evitável de graça.
5. **Um segredo por resolver é recusado no arranque.** Quando a variável referida num `transform` não existe
   no ambiente, a Vercel envia o texto literal `$ORIGIN_SECRET`. O schema do ambiente recusa qualquer valor
   começado por `$`, para que uma falha de configuração não possa ser tomada por um segredo.

## Alternativas consideradas

- **Recusar os pedidos sem o segredo (404 ou 403).** Mais forte, e foi recusada por duas razões: fecharia o
  `/api/health` e as verificações diretas do `scripts/check-production.sh`, que são a forma de ver a borda
  pelos dois lados; e transformaria um erro de configuração do Vercel numa paragem total do serviço, em vez
  de uma degradação. Fica disponível como passo seguinte, se um dia o caminho direto deixar de ter uso.
- **Middleware de routing da Vercel** (`middleware.ts`) em vez de `routes` com `transforms`. Permite
  acrescentar cabeçalhos ao pedido, mas a documentação não confirma que esses cabeçalhos cheguem a um
  destino **externo** de rewrite, e acrescenta uma função a correr em todos os pedidos — um runtime novo
  numa arquitetura que diz «frontend estático». O `transform` é o caminho documentado para este caso exato.
- **Distinguir os caminhos pelo comprimento ou pela forma da cadeia.** Recusada acima: é forjável.
- **Antecipar a mitigação da fase 5** (backend atrás do mesmo domínio, sem segunda entrada). É a solução
  verdadeira e **continua a ser o destino** — este ADR não a substitui. Mas depende do domínio próprio, que
  ainda não existe, e deixar o buraco aberto até lá não se justifica quando a alternativa é uma entrada de
  configuração.
- **Não fazer nada**, visto que o ADR-0025 já aceitava o risco no acesso direto. Recusada porque o risco
  mudou de tamanho a 2026-12-17: deixou de ser teórico e passou a estar medido, com 25 em 25.

## Consequências

- Ficheiro novo: `apps/api/src/common/client-ip.ts`, com `clientIp` e `cameFromOurEdge` como funções puras
  e 12 testes. O `clientIp` **saiu** de `public/public.controller.ts`, onde estava mas era usado também
  pelos controladores de autenticação e de MFA — um detalhe de rotas públicas a servir de utilitário dos
  limites de login.
- `EDGE_SHARED_SECRET` novo em `config/env.ts`, opcional, mínimo de 32 caracteres e recusando `$`.
- `vercel.json`: `/api/*` passa de `rewrites` para `routes`, porque **só `routes` suporta `transforms`**.
  Os dois podem coexistir, e o fallback do SPA continua em `rewrites`, que verifica o sistema de ficheiros
  por omissão. O lookahead do SPA passou a excluir também `api/`: a precedência entre `routes` e `rewrites`
  não está documentada, e esta exclusão torna a ordem irrelevante.
- **O comportamento do caminho direto muda ao ligar o segredo**: as estatísticas desse caminho passam a
  partilhar um hash de IP, e a deduplicação de 30 minutos (regra 6) junta visitantes que antes separava. É
  tráfego que não devia existir — quem lê um cartão entra pelo endereço impresso — e a alternativa era
  continuar a separá-los por um valor que eles próprios escolhem.
- **Isto não é testável neste Mac nem no stack local**: não há proxy do Vercel. Os testes unitários fixam a
  decisão; a verificação real é um Preview Deployment e, depois, a secção 8 do `scripts/check-production.sh`,
  que passou a afirmar que um `X-Forwarded-For` forjado não cria cestos novos **em nenhum dos dois caminhos**.
- O segredo não entra no repositório nem em nenhuma variável `VITE_` (regra 9): vive no painel do Vercel e
  no do Render. Roda-se aceitando os dois valores durante a transição — o que, com esta decisão, significa
  simplesmente que durante a rotação o caminho direto fica como está hoje.

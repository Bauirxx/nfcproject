# ADR-0025 — O backend é publicamente acessível: o IP do cliente não é uma identidade de confiança

- Estado: aceite
- Data: 2026-12-02
- Requisitos: CLAUDE.md regras 1, 4, 6, 7 e 9; tarefa T-BE-13
- Relacionado: ADR-0014 (página pública no backend), ADR-0020 (CI), ADR-0021 (logs e alertas)

## Contexto

A arquitetura publicada tem dois caminhos até ao mesmo backend:

1. **Pelo edge:** o browser chama `https://<frontend>/api/*` e o rewrite do `vercel.json` entrega o
   pedido ao Render. É o caminho que o frontend usa sempre.
2. **Direto:** qualquer pessoa pode chamar `https://<serviço>.onrender.com/api/*`. O serviço do Render
   é público e não há forma de o restringir no plano Free.

O backend confia em `X-Forwarded-For` através de `app.set('trust proxy', TRUST_PROXY_HOPS)`, com
`TRUST_PROXY_HOPS=2` em produção (Vercel → proxy do Render → aplicação). A semântica do Express foi
verificada com um servidor local, com uma cadeia forjada `1.2.3.4` à cabeça:

| `trust proxy` | Cadeia com 3 (pelo edge) | Cadeia com 2 (direto) |
|---------------|--------------------------|------------------------|
| 1             | `198.51.100.7`           | `203.0.113.9`          |
| **2**         | `203.0.113.9` (o real)   | **`1.2.3.4` (forjado)**|

Ou seja: com o valor que o caminho normal exige, **um pedido direto ao Render deixa o cliente escolher
o seu próprio IP**, e as duas situações não se distinguem pelo comprimento da cadeia. Não há cabeçalho
que prove a passagem pelo edge: `x-vercel-id` também se forja.

Impacto real, por endpoint:

| Endpoint | Chave do limite | Consequência de um IP forjado |
|----------|-----------------|-------------------------------|
| `POST /api/auth/login` | IP **e** email | Nenhuma: o limite por email não depende do IP |
| `POST /api/auth/recover` | IP **e** email | Nenhuma, pela mesma razão |
| `POST /api/auth/mfa/verify` | IP **e** utilizador | Nenhuma, pela mesma razão |
| `PUT` da palavra-passe | utilizador | Nenhuma |
| `POST /api/auth/recover/confirm`, `invite/accept` | só IP | O limite deixa de proteger; o token do Supabase continua a ser o segredo |
| Página pública e VCF | só IP | O limite de 60/min deixa de proteger: tráfego e custo |
| `POST /api/public/events` | só IP | **Estatísticas infláveis**: a deduplicação de 30 minutos é por hash do IP |

Há ainda um segundo efeito dos dois caminhos: as respostas que passam pelo Vercel levam os cabeçalhos
do `vercel.json`, que **substituem** os do backend. Os cabeçalhos do backend não são decorativos — são
os que valem no caminho direto, e têm de ser seguros por si sós.

## Decisão

1. **Manter `TRUST_PROXY_HOPS=2`.** O caminho pelo edge é o dos utilizadores reais e é esse que tem de
   dar o IP certo nos limites e no hash. Baixar para 1 estragaria o caminho normal para proteger o
   excecional.
2. **Todo o limite que protege uma conta tem de ter uma chave que não dependa do IP** (email, id do
   utilizador ou id da empresa). Passa a ser regra para endpoints novos, não só prática existente.
3. **Limite por cartão nos eventos públicos**, independente do IP: `PUBLIC_EVENTS_PER_CARD = 120` por
   minuto, com a chave guardada em hash (não retém o token em memória). Uma visita real gera um `view`
   e alguns cliques, por isso 120/min é folgado e limita a inflação das estatísticas.
4. **Não acrescentar um limite global** ao `recover/confirm` nem ao `invite/accept`. Um contador global
   seria uma arma de negação de serviço contra os utilizadores legítimos, e o que protege estes
   endpoints é a entropia do token do Supabase, não o número de tentativas.
5. **Os cabeçalhos do backend são apertados por si sós**, independentemente do `vercel.json`
   (`common/security-headers.ts`, com teste).
6. **O limite do corpo dos pedidos é explícito** (`LIMITS.requestBodyMaxBytes`, 100 KB, regra 7) e os
   erros do leitor de corpo saem no formato do contrato (`common/request-body.ts`, com teste).
7. **A mitigação definitiva fica para a fase 5**, com o domínio próprio: o backend deixa de estar
   exposto diretamente, ficando atrás do mesmo edge do frontend (ou de um proxy que injete um segredo
   partilhado). Até lá, o risco aceite está declarado acima e os limites de contas não dependem dele.

## Alternativas consideradas

- **`trust proxy` com uma lista de proxies de confiança** em vez de um número. Os endereços do edge do
  Vercel não são um conjunto estável e publicado; e confiar apenas no proxy imediato (o do Render) faria
  com que, no caminho normal, todos os visitantes aparecessem com o IP do Vercel — os limites por IP
  passariam a ser um limite global. Pior do que o problema.
- **Exigir um cabeçalho que o Vercel acrescenta** (`x-vercel-id`). Qualquer cliente o pode enviar num
  pedido direto, por isso não prova nada.
- **Injetar um segredo partilhado no rewrite.** O `vercel.json` não permite acrescentar cabeçalhos ao
  pedido, e pôr o segredo no URL de destino colocava-o no Git (regra 9).
- **Uma Vercel Edge Function a fazer o proxy de `/api/*`** com um segredo nas variáveis de ambiente.
  É a solução correta e fica registada como caminho possível, mas passa a API toda por código nosso
  (cookies, descarregamentos, streaming) por um risco cujo impacto atual é limitado a estatísticas.
  Reavaliar na fase 5, junto com o domínio próprio.
- **Plano pago com restrição de rede no Render.** Resolve, e fica em aberto para quando houver domínio
  próprio e orçamento (ADR-0022 já prevê a passagem ao plano Pro do Supabase).

## Consequências

- `scripts/check-production.sh`: verifica contra um ambiente publicado os cabeçalhos pelos **dois**
  caminhos, o CORS fechado, a resposta neutra da página pública, a ausência de stack traces e o limite
  do corpo. Faz parte do checklist da fase 5 e corre-se depois de cada alteração de infraestrutura.
- Testes novos: `common/security-headers.test.ts` (6) e `common/request-body.test.ts` (7), ambos com um
  servidor efémero e pedidos reais, sem dependências novas.
- A primeira execução do script contra a produção, a 2026-12-02, encontrou três coisas, todas
  corrigidas no código (à espera de deploy): a CSP da API trazia `style-src 'self' https: 'unsafe-inline'`
  por herdar os valores por omissão do helmet; o `X-Frame-Options` dizia `SAMEORIGIN`, ao contrário da
  própria CSP; e um corpo de 200 KB respondia **500** em vez de 413, porque o limite vinha do valor por
  omissão do leitor do Nest e o erro subia como exceção não tratada.

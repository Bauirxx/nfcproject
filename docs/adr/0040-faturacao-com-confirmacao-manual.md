# ADR-0040 — Faturação com confirmação manual do pagamento, sem corte de serviço

- Estado: aceite
- Data: 2026-12-16
- Requisitos: CLAUDE.md regras 2, 3, 7 e 11; tarefa T-BE-32; pedido de evolução («faturação e pagamentos»,
  «M-Pesa e e-Mola»)
- Relacionado: ADR-0034 (permissão = papel ∩ serviços contratados), ADR-0036 (acesso delegado aos dados
  privados), ADR-0022 (serviços contratados por organização)

## Contexto

O pedido de evolução quer faturação e pagamentos, nomeando o M-Pesa e o e-Mola. Em Moçambique, nenhum dos
dois tem interface pública documentada que se possa usar sem contrato com o operador: a integração existe,
mas é negociada, com credenciais atribuídas e ambiente de testes próprio. Escrever hoje um «adaptador
M-Pesa» a partir de documentação não oficial seria inventar uma dependência — o que a regra de comportamento
do CLAUDE.md proíbe — e produziria exatamente aquilo que o pedido também proíbe: uma interface fictícia.

A segunda pergunta, menos óbvia, é o que a plataforma faz quando uma fatura não é paga. Há aqui uma tentação
forte: desligar os cartões do cliente. Os cartões estão em circulação, gravados, nas mãos de terceiros que
não devem nada a ninguém.

## Decisão

### 1. Um registo de faturas e pagamentos, não um processador de pagamentos

`app.invoices` guarda o que foi faturado; `app.payments` guarda o que foi pago, com o método (`mpesa`,
`emola`, `transfer`, `cash`), o valor e a **referência da transação** — o código que o M-Pesa manda por SMS,
por exemplo. O operador confirma o pagamento na sua conta, fora da plataforma, e regista-o aqui.

Quando houver contrato com um operador, um adaptador cria exatamente o mesmo registo automaticamente, com o
mesmo método e a mesma referência. Nada do que está escrito agora tem de mudar para isso acontecer: é por
isso que o método é um valor da lista e não um campo livre.

### 2. O estado da fatura vem da soma dos pagamentos

`paid` não é um botão. O `update` recalcula o estado a partir de `sum(payments.amount_cents) >= amount_cents`,
e `paidCents` no contrato é a mesma soma. Um estado escrito à mão podia divergir do que lá está; este não
pode. Pagamentos parciais funcionam sem campo novo.

### 3. Dinheiro em centavos inteiros, do formulário à base de dados

`amount_cents bigint`, `check (amount_cents > 0)`, moeda fixa em `MZN`. A divisão por 100 acontece em dois
sítios só: no `formatMoney` ao mostrar e no `toCents` ao ler o formulário. Nenhum cálculo passa por vírgula
flutuante. Uma moeda só, porque uma segunda moeda sem taxa de câmbio guardada por fatura seria uma conta
errada à espera de acontecer.

### 4. Emitir é do operador; ler é também do cliente

`billing.manage` (emitir, cancelar, registar pagamentos) é só do operador da plataforma. `billing.view` é do
operador **e do `company_admin`**: quem não vê o que lhe é faturado não pode contestar nada, e esconder a
fatura ao cliente não protege ninguém. As duas permissões não dependem de serviço contratado
(`PERMISSION_SERVICE: null`): a faturação não é um serviço que se contrate, é a contrapartida dos outros.

Na RLS, ler é «a própria organização ou a plataforma»; escrever é só da plataforma. **O acesso delegado do
ADR-0036 não se aplica aqui**: a faturação é dado de operação, e não dado privado do cliente — o operador já
tem de a ver para a emitir.

### 5. A dívida não corta o serviço

Uma fatura por pagar não desativa cartões, não esconde perfis e não apaga nada. Quem lê um cartão NFC é um
visitante que não tem contrato com a plataforma, e o cartão está gravado e bloqueado contra regravação
(ADR-0026). A cobrança é um assunto entre o operador e o cliente, tratado por fora. Se um dia houver
suspensão por dívida, terá de ser uma decisão explícita, com aviso prévio e um ADR próprio — nunca um efeito
colateral de um campo `status`.

### 6. Uma fatura com pagamentos não se cancela

`invoice_has_payments` é um 409. Anular uma fatura já paga é um estorno, que é outro assunto e outro registo.
As faturas têm `on delete restrict` sobre a organização: apagar um cliente não apaga o histórico do que lhe
foi faturado (regra 11).

## Alternativas consideradas

- **Integrar o M-Pesa a partir de documentação não oficial.** Inventaria uma dependência e produziria um
  caminho de código que nunca foi executado contra o fornecedor real.
- **Um gateway internacional (Stripe, Paddle).** Não serve o mercado que a plataforma tem: os clientes pagam
  por M-Pesa, e-Mola ou transferência local.
- **Marcar `paid` com um botão.** Mais simples e pior: o estado passava a poder divergir dos pagamentos
  registados, e um pagamento parcial obrigava a um campo novo.
- **Guardar o valor em meticais com decimais.** Aritmética de vírgula flutuante em dinheiro; recusado.
- **Esconder as faturas ao cliente.** Deixaria a cobrança sem prova do lado de quem paga.
- **Desativar os cartões de quem não paga.** Penaliza o visitante, que nada deve, e contraria o compromisso
  de não afetar cartões em circulação.
- **Um módulo de contabilidade (notas de crédito, IVA, séries certificadas).** Fora do âmbito e sujeito a
  requisitos legais que ainda não estão levantados. O que existe aqui é o registo do que foi faturado e pago,
  e a referência `FT-<ano>-<6 hex>` é deliberadamente **não sequencial**: não é uma série fiscal e não se
  deve confundir com uma.

## Consequências

- Nada do que existia muda: `app.invoices` e `app.payments` são tabelas novas, sem alterações a tabelas,
  vistas ou tokens existentes. A migração 0017 é aditiva.
- O operador tem trabalho manual por cada pagamento: confirmar na conta e registar aqui. É o preço de não ter
  integração, e é visível na interface («não há cobrança automática»).
- Não há aviso de vencimento nem relatório de dívida por cliente. Ficam registados em `PROJECT_STATE.md`
  como pendentes.
- A referência da transação é guardada em claro, porque é com ela que o operador reconcilia; não é um
  segredo nem um meio de autenticação.
- Se a série de faturação tiver de ser fiscalmente válida em Moçambique, isso obriga a um ADR novo e,
  provavelmente, a software certificado — este registo não o substitui.

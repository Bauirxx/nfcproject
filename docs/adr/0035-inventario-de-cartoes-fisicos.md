# ADR-0035 — O cartão físico é inventário da plataforma, e a atribuição é a ponte

- Estado: aceite
- Data: 2026-12-15
- Requisitos: CLAUDE.md regras 2, 3, 4 e 11; tarefa T-BE-26; secção 3 do pedido de evolução da plataforma
  («controlo de inventário físico dos cartões»)
- Relacionado: ADR-0026 (o token é o endereço do chip e não muda), ADR-0033 (um particular é uma organização
  de um), ADR-0034 (permissão efetiva = papel ∩ serviços), T-BE-27 (acesso delegado)

## Contexto

A serigrafia compra cartões em lote, grava os chips e vende-os. Até aqui a plataforma só conhecia o **cartão
lógico** (`app.cards`): um token, um perfil, uma organização. Não havia nada que representasse o **cartão
físico** — o plástico com um número de série, comprado num lote, de um fornecedor, com um modelo de chip.
Sem isso não há resposta para «este cartão é de que lote?», «este lote já foi todo vendido?» ou «este
plástico já esteve com outro titular?», que são as perguntas de quem gere o stock.

Duas restrições do pedido de evolução moldam a solução mais do que o resto:

- **Não alterar os endereços NFC existentes nem obrigar a reprogramar cartões em circulação.** O token é o
  endereço do chip e é irreversível depois de gravado (ADR-0026). Nada disto lhe pode tocar.
- **A administração global controla a prestação do serviço, mas não deve ter acesso indiscriminado aos dados
  privados dos clientes.** Gerir inventário não pode virar uma porta para a lista de cartões e perfis de cada
  cliente.

## Decisão

### Três tabelas, com donos diferentes

- `app.card_lots` — lotes comprados. São da **plataforma**, não de nenhum cliente.
- `app.card_units` — unidades físicas de um lote, cada uma com o seu número de série. Também da plataforma.
  Uma unidade em armazém não pertence a ninguém.
- `app.card_assignments` — a ponte: que unidade foi para que organização e, dentro dela, a que cartão lógico
  está ligada. É a única das três que o cliente vê, e só as linhas dele.

A tentação era pôr o número de série em `app.cards` e acabar. Não serve: uma unidade física existe **antes**
de ser vendida, e `app.cards.company_id` é `not null` de propósito — é a única fronteira de isolamento da
aplicação (regra 2). Tornar essa coluna anulável para caber stock por vender enfraquecia todas as políticas
RLS e todos os testes de isolamento de uma vez.

### Duas fases, porque são dois atos diferentes

1. A plataforma **atribui** uma unidade a uma organização — a venda. `card_id` fica nulo.
2. O cliente **liga** essa unidade a um dos seus cartões, no painel dele.

É assim, e não «a plataforma atribui diretamente ao cartão do cliente», por causa da segunda restrição: o
operador não vê — nem precisa de ver — a lista de cartões lógicos de um cliente. Verificado: o operador não
tem `cards.view` na matriz (ADR-0034), e a verificação funcional confirma que `GET /api/cards` lhe responde
403 enquanto ele gere o inventário todo.

### A atribuição única é garantida pela base de dados

Dois índices únicos parciais, e não verificações no código:

```sql
create unique index card_assignments_unit_ativa on app.card_assignments(unit_id) where released_at is null;
create unique index card_assignments_card_ativo on app.card_assignments(card_id) where released_at is null and card_id is not null;
```

Uma condição de corrida entre dois pedidos simultâneos não consegue furar um índice único; consegue sempre
furar um `select` seguido de `insert`. A API continua a devolver 409 com um código do contrato, mas quem
decide é o índice.

### O número de série e a referência do lote ficam desnormalizados na atribuição

Não é descuido: é o que permite ao cliente ver o passaporte do seu cartão sem um segundo caminho de
autorização a ler tabelas da plataforma. A atribuição é o facto que o cliente pode ver, e carrega o que ele
pode ver. O custo é conhecido: corrigir a referência de um lote depois de vendido não reescreve as
atribuições antigas — e é o comportamento certo, porque o que lá está é o que estava escrito no plástico
quando saiu.

### Devolver não apaga

Receber uma unidade de volta fecha a atribuição (`released_at`) e põe a unidade em `returned`, `damaged` ou
`retired`. A linha fica: é o histórico do plástico e do cartão. O cartão lógico do cliente não é tocado — e
isso é verificado nos dois lados, porque é exatamente o medo de quem já vendeu cartões.

## Alternativas consideradas

- **Número de série em `app.cards`.** Simples, mas exige `company_id` anulável para o stock por vender, o que
  enfraquece a única fronteira de isolamento. Rejeitada.
- **Usar o UID do chip NFC como identificador da unidade.** Rejeitada por duas razões: o UID não é uma
  credencial nem um identificador de confiança (é clonável e legível por qualquer telemóvel), e a restrição
  do pedido proíbe tratá-lo como tal. O número de série impresso pelo fornecedor é um dado de inventário, não
  de autenticação.
- **Uma só tabela de unidades com `company_id` anulável.** Dispensava as atribuições, mas perdia o histórico
  (quem teve o plástico antes) e voltava a pôr o stock dentro da fronteira de isolamento. Rejeitada.
- **A plataforma atribuir a unidade diretamente ao cartão do cliente.** Menos um passo para o cliente, mas
  obrigava o operador a listar os cartões dele — contra a restrição explícita do pedido. Rejeitada.
- **Deixar o cliente ver o lote e o fornecedor.** Rejeitada: é informação comercial da plataforma. O cliente
  vê a referência do lote porque ela identifica o plástico que tem na mão, não o negócio de quem o vendeu.
- **Impedir a devolução de unidades já ligadas a um cartão.** Rejeitada: acontece na vida real (cartão
  partido, chip queimado), e bloqueá-lo levava o operador a apagar linhas à mão.

## Consequências

- A migração 0012 **não muda comportamento nenhum**: não toca em `app.cards`, `app.profiles`, na vista
  pública nem em nenhum token. Os cartões já vendidos continuam a funcionar como antes — simplesmente ainda
  não têm unidade física associada.
- O passaporte de um cartão sem plástico responde com `unit: null` em vez de falhar. É o caso de todos os
  cartões anteriores a esta tarefa, e dizê-lo é melhor do que um erro.
- A RLS dá o âmbito da **linha**; qual das colunas o cliente pode mudar é da API, que só escreve `card_id` no
  caminho do cliente. O PostgreSQL não exprime restrições por coluna em políticas, e fingir que exprime seria
  pior do que o dizer: está escrito na migração e aqui.
- Os lotes não pertencem a nenhuma organização, por isso não desaparecem quando uma é apagada. A limpeza das
  verificações locais teve de o tratar à parte.
- Fica por fazer, e depende desta: importação de séries a partir de ficheiro do fornecedor, e o registo do
  momento da gravação do chip (hoje o inventário conhece o plástico, não a gravação).

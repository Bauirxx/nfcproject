# ADR-0042 — O documento de cobrança é um aviso de pagamento em PDF, desenhado no servidor

- Estado: aceite
- Data: 2026-12-29
- Requisitos: CLAUDE.md regras 2, 3, 7 e 9; tarefa T-BE-38; pedido do dono («permitir o download das
  facturas no formato PDF com a nossa logo da Datatech, pois é a empresa responsável por isso»)
- Relacionado: ADR-0040 (faturação com confirmação manual do pagamento), ADR-0036 (o operador e os dados
  privados), ADR-0029 (stack local, de onde vem a verificação funcional)

## Contexto

A faturação existe desde a T-BE-32 e vive no painel: o operador emite, regista pagamentos e cancela; o
cliente vê o que lhe foi faturado. Mas não havia documento. Um cliente que queira arquivar, imprimir ou
mostrar ao contabilista o que pagou não tem nada para levar daqui.

## Decisão

### O documento chama-se «Aviso de pagamento» e não «Factura»

É a decisão mais importante deste ADR, e é a única que não se desfaz depois.

Em Moçambique uma factura, no sentido fiscal, tem requisitos legais: NUIT das duas partes, numeração
sequencial certificada e menções obrigatórias. Um PDF que nós geramos não passa a cumprir nada disso por
levar o título «Factura». Pior: dá ao cliente um documento que ele não pode usar perante as Finanças, e a
quem o emite a sensação de que está em ordem.

Acresce um facto concreto: a tabela `app.companies` guarda nome e email, e **não guarda o NUIT nem a
morada do cliente**. Mesmo que se quisesse emitir uma factura, não haveria com que a preencher.

Por isso o documento diz o que é, no título e no rodapé: «Este documento é um aviso de pagamento e não
substitui uma factura fiscal.» O rodapé não é decorativo e não é opcional — há um teste que falha se
desaparecer.

Para passar a emitir facturas a sério é preciso, no mínimo, o NUIT do cliente na base de dados, uma série
e numeração certificadas e a confirmação de um contabilista. Isso é outra tarefa, com outro ADR.

### Desenhado no servidor, por coordenadas, e não a partir de HTML

O PDF é construído com `pdfkit`, que desenha por coordenadas. É mais trabalhoso de escrever do que
compor HTML e imprimi-lo, e foi escolhido na mesma, por três razões:

1. **Não há motor de marcação a interpretar texto.** A descrição da fatura e o nome do cliente são
   desenhados como texto e mais nada. Não existe o caminho pelo qual um campo com `<script>` se torne
   outra coisa — e esse caminho existiria num gerador baseado em HTML. Há um teste que põe
   `<script>alert(1)</script>` na descrição e exige encontrá-lo no documento **como texto**.
2. **Cabe no Render.** Um gerador baseado em Chrome sem ecrã traz cerca de 300 MB e exige memória que a
   instância gratuita não tem. Seria trocar um documento por uma avaria.
3. **O documento sai da base de dados, não do browser.** Gerar no cliente significaria desenhar a partir
   do que a página tem em memória; gerar no servidor significa desenhar a partir do que a consulta
   devolveu **depois** da RLS.

### A autorização é a de ver a fatura, e nem uma vírgula mais

`GET /api/invoices/:id/pdf` exige `billing.view` e corre no contexto da sessão, como o `GET /api/invoices/:id`.
Um cliente descarrega as suas e nunca as de outro, porque o PDF sai do que a consulta devolveu e não de
parâmetros do pedido. Verificado pelo `docker-verificar.sh` nos dois sentidos: o cliente recebe 200 e um
PDF, e quem não vê a fatura recebe 403 também aqui.

O nome do destinatário é lido na própria consulta e não de `invoice.companyName`, que só vem preenchido
para o operador (ADR-0040): o cliente também tem direito a ver o seu nome no seu documento.

### Os dados do emitente ficam em código

`apps/api/src/billing/emitter.ts`. É um só emitente, muda uma vez por ano, e numa migração seria uma linha
solitária numa tabela de uma linha. As linhas por preencher não aparecem no documento, em vez de deixarem
um buraco — há um teste para isso, porque um aviso com `NUIT: ` vazio é pior do que um aviso sem NUIT.

Se um dia a plataforma for revendida por terceiros, isto passa a dados. Aí é uma decisão, não uma
conveniência.

### O logótipo é um ficheiro, não base64 no código

Vem da capa do catálogo que o dono enviou, recortado em duas partes — o símbolo e o nome — porque o
diagonal azul da capa passa ao lado do símbolo e por baixo do nome está `business tagline goes here`,
texto de modelo que ficou por substituir no original.

Fica em `src/billing/assets/` e o `esbuild.mjs` copia-o para `dist/assets/`. O caminho relativo a
`__dirname` é o mesmo nos dois lados. Um logótipo em falta não impede o documento de sair: é um `catch`
que devolve `null`, porque o cliente tem direito ao seu documento mesmo que a imagem desapareça.

## Alternativas rejeitadas

- **Gerar o PDF no browser**, com `jspdf` ou semelhante. Rejeitada: o documento passaria a sair do que a
  página tem em memória, e não do que a base de dados autorizou. É a regra 2 ao contrário.
- **HTML impresso por um Chrome sem ecrã.** Rejeitada: 300 MB de dependência que não cabem na instância,
  e um motor de marcação a interpretar campos escritos por pessoas.
- **Chamar-lhe factura e seguir em frente.** Rejeitada pelas razões acima. É a alternativa mais tentadora
  e a mais cara de desfazer: documentos emitidos não se recolhem.
- **Guardar o PDF no Storage ao emitir a fatura.** Rejeitada por agora: o documento é derivado, e um
  derivado guardado fica desatualizado assim que um pagamento é registado. Gerar a pedido custa poucos
  milissegundos e mostra sempre o estado de hoje.
- **Pôr o emitente numa tabela.** Rejeitada por agora: uma tabela de uma linha, para um valor que muda
  uma vez por ano, é complexidade sem contrapartida (CLAUDE.md: «não introduzir complexidade sem ADR»).

## Consequências

- O cliente passa a ter um documento para arquivar, imprimir ou entregar.
- O emitente tem de preencher o `emitter.ts`. Enquanto não o fizer, o documento sai com o nome e pouco
  mais — funciona, mas vale pouco.
- Uma dependência nova (`pdfkit`) na cadeia de fornecimento, sujeita aos prazos da regra 10. Fica
  **externa** ao empacotamento do `esbuild`, porque lê as métricas das fontes de dentro do próprio pacote
  em runtime.
- O dia em que for preciso emitir facturas fiscais, o trabalho de desenho está feito: muda o título, as
  menções e acrescenta-se o que a lei exigir. O que não se recupera é o que já tiver saído com o título
  errado — e por isso é que não sai.

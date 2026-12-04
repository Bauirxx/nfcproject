# ADR-0026 — Gravação dos chips NFC: chip, bloqueio permanente e origem do endereço

- Estado: aceite
- Data: 2026-12-02
- Requisitos: CLAUDE.md regra 4 («o chip NFC é bloqueado contra regravação depois de gravado»); fase 5
- Procedimento: [docs/gravacao-dos-chips.md](../gravacao-dos-chips.md)

## Contexto

A plataforma gera para cada cartão um token de 128 bits e mostra o endereço `https://<origem>/c/<token>`.
Gravar esse endereço num chip e bloqueá-lo era a última peça do produto físico que não existia em
nenhuma forma escrita. Faltavam três decisões e havia um defeito à espera de acontecer.

O endereço tem 59 caracteres com o domínio atual, o que dá uma mensagem NDEF de cerca de 58 bytes.

O defeito: o painel montava o endereço com `window.location.origin`. O valor mostrado era, portanto, o
domínio da aba aberta — `http://localhost:5173/c/…` em desenvolvimento, ou um domínio de pré-visualização
do Vercel. Como a gravação do chip é **irreversível**, copiar esse valor estraga o chip de forma
permanente, e nada no sistema avisaria.

## Decisão

1. **O endereço do chip vem do servidor.** O contrato do cartão passa a ter `chipUrl`, montado pela API
   com a origem pública configurada (`PUBLIC_APP_URL`), e `null` quando essa origem não está definida.
   O painel mostra esse valor e já não deriva nada do `window.location`. Sem origem configurada, o
   campo fica vazio e o procedimento manda parar — melhor não mostrar endereço nenhum do que mostrar um
   que inutiliza o chip.
2. **NTAG213 é suficiente.** Tem 144 bytes de memória de utilizador, contra os ~58 de que precisamos. O
   NTAG215 (504 bytes) e o NTAG216 (888) servem igualmente e não trazem vantagem nenhuma para um URL;
   a escolha fica pelo preço e pelo formato do cartão. Qualquer NTAG21x é aceitável, o que evita ficar
   preso a um fornecedor.
3. **Um único registo NDEF, do tipo URI.** O iPhone XS e posteriores leem o chip sem aplicação
   instalada, mas registos a mais (o campo de descrição que algumas aplicações acrescentam) quebram
   essa leitura automática. O chip leva o URI e mais nada.
4. **Bloqueio permanente pelos lock bytes**, com a função «tornar somente leitura» da aplicação de
   gravação — não com a proteção por password de 32 bits dos NTAG21x. A password é reversível (quem a
   souber regrava o chip) e obrigaria a gerir um segredo por chip, ou o mesmo segredo em todos. A
   regra 4 pede que o chip não se possa regravar, e é o bloqueio irreversível que cumpre isso.
   A aplicação é que escreve os lock bytes: não se mexe neles à mão, porque um valor errado estraga o
   chip e os bits só vão num sentido.
5. **Gravar, testar e só então bloquear**, com a verificação do endereço caráter a caráter e um teste
   num telefone sem a aplicação de gravação aberta. A ordem é parte do procedimento, não uma sugestão.
6. **Os cartões definitivos só se gravam depois do domínio próprio.** O endereço fica no chip para
   sempre; gravá-lo hoje prendia o produto físico a um subdomínio `vercel.app` que não é do negócio.
   Isto junta-se aos critérios de saída da fase 5 já existentes.

## Alternativas consideradas

- **Proteção por password em vez do bloqueio.** Permitiria corrigir um chip mal gravado, mas é
  exatamente o que a regra 4 proíbe: um chip regravável por quem tenha a password. E a password teria de
  viver em algum lado.
- **Escrever os lock bytes à mão** (páginas 02h e 28h no NTAG213). Dá controlo fino sobre que páginas
  ficam bloqueadas, e não precisamos disso: queremos tudo somente-leitura. O risco de errar um byte não
  se justifica.
- **Guardar um identificador curto no chip** (por exemplo só o token, com um encurtador) para caber em
  chips menores. Não há problema de espaço, e acrescentaria uma dependência externa no caminho crítico
  de cada leitura.
- **Derivar o endereço no cliente a partir de uma constante de build** (`VITE_PUBLIC_URL`). Resolve o
  `window.location`, mas a regra 9 proíbe configuração significativa em variáveis `VITE_`, e o endereço
  público já é conhecido do servidor, que é quem o usa para o VCF.
- **Chips com UID verificado criptograficamente** (NTAG 424 DNA) para impedir clonagem. Resolve um
  problema que este produto não tem: o endereço de um cartão de visita é público de propósito, e a
  resposta a um clone é desativar o cartão na plataforma. Custa várias vezes mais por unidade.

## Consequências

- `chipUrl` é um campo novo no contrato (`cardSchema`), preenchido pela API, pela API simulada e
  verificado por testes nos dois lados: `cards.controller.test.ts` (com e sem origem configurada) e
  `card-detail-page.test.tsx` (o ecrã mostra o que o servidor enviou, não a origem da janela).
- O `PUBLIC_APP_URL` passa a ser necessário para o fluxo de gravação, não só para o VCF. Se faltar no
  Render, o painel mostra o campo vazio em vez de um endereço errado.
- O procedimento escrito fecha a pendência que estava à espera do «modelo do chip e aplicação de
  gravação»: ficam documentadas duas aplicações e toda a família NTAG21x, por isso o dono só tem de
  comprar os chips.

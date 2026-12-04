# Gravação dos chips NFC

Procedimento para gravar o endereço de um cartão num chip NFC e bloqueá-lo contra regravação
(CLAUDE.md, regra 4). As decisões por trás dele estão no [ADR-0026](adr/0026-gravacao-dos-chips-nfc.md).

## 1. Leia isto antes de gravar o primeiro chip

Três coisas que não têm volta:

1. **O bloqueio é permanente.** Depois de tornar o chip somente-leitura, nunca mais se grava nada
   nele. Se o endereço estiver errado, o chip vai para o lixo.
2. **O endereço é permanente.** O chip guarda `https://<domínio>/c/<token>`. Se o domínio mudar, todos
   os chips já gravados apontam para o domínio antigo. **Não grave os cartões definitivos antes de ter
   o domínio próprio** (fase 5): hoje o endereço é `nfcproject-zeta.vercel.app`, um nome do Vercel que
   não lhe pertence.
3. **Grave, teste e só depois bloqueie.** Nunca bloqueie antes de abrir a página num telefone.

Para ensaiar, use chips de teste e não os bloqueie.

## 2. O que precisa

| | |
|---|---|
| **Chips** | Qualquer NTAG21x da NXP. O **NTAG213** é suficiente e é o mais barato: tem 144 bytes de memória de utilizador e o nosso endereço ocupa cerca de 58. O NTAG215 (504 bytes) e o NTAG216 (888 bytes) também servem, sem vantagem nenhuma para este uso. |
| **Telefone para gravar** | Android com NFC. É aí que as aplicações de gravação são completas, incluindo o bloqueio. |
| **Aplicação** | **NFC Tools** (wakdev) ou **NXP TagWriter**. As duas escrevem um registo URI e as duas sabem tornar o chip somente-leitura. |
| **Telefone para testar** | De preferência outro, e um iPhone se tiver: confirma o caso real do cliente. |

Nos iPhones: o **iPhone XS e mais recentes** leem o chip **sem aplicação nenhuma** instalada — basta o
ecrã ligado e o telefone já desbloqueado uma vez desde que arrancou. O iPhone X e anteriores precisam
de uma aplicação aberta. É por isto que o chip tem de levar **um único registo URI** e mais nada: um
registo de texto a mais e a leitura automática do iPhone deixa de funcionar.

## 3. Gravar um cartão

### 3.1 No painel

1. **Cartões → Criar cartão** e dê-lhe um nome interno (por exemplo «Paula · principal»).
2. Abra o cartão e associe o perfil (**Perfil → Alterar perfil → Guardar**).
3. **Ative o cartão.** Sem isto a página devolve a página neutra e não consegue testar.
4. Copie o **Endereço do chip** com o botão de copiar. Não o escreva à mão e não o tire da barra de
   endereços do browser: o campo é montado pelo servidor com a origem configurada, e é esse o valor
   certo. Se o campo aparecer vazio, falta configurar o `PUBLIC_APP_URL` no Render — pare aqui.

### 3.2 Escrever no chip (NFC Tools)

1. **Escrever → Adicionar um registo → URL/URI**.
2. Cole o endereço. Confirme que começa por `https://`.
3. **Apague todos os outros registos da lista.** Só pode ficar o URI (ver a nota dos iPhones).
4. **Escrever** e encoste o chip até a aplicação confirmar.

No NXP TagWriter: **Write tags → New dataset → Link**, cole o endereço, e grave. Não marque a opção de
proteger com password.

### 3.3 Verificar antes de bloquear

1. Na aplicação, **Ler** o chip e comparar o endereço **caráter a caráter** com o do painel. O token
   tem 22 caracteres e distingue maiúsculas de minúsculas (`A` e `a` são tokens diferentes), e pode
   ter `-` e `_`.
2. Encoste o chip a um telefone **sem a aplicação de gravação aberta**. Tem de abrir a página do
   perfil, com o nome e a foto certos.
3. Toque em **Guardar contacto** nessa página e confirme que o ficheiro de contacto é da pessoa certa.

Se algo estiver errado, volte ao 3.2 e grave outra vez — enquanto não bloquear, o chip ainda é seu.

### 3.4 Bloquear

1. NFC Tools: **Outros → Tornar somente leitura** (*Make read-only*). TagWriter: **Other features →
   Protect tag → Make read-only (permanent)**.
2. Confirme. A partir deste momento o chip não aceita mais escritas.
3. **Verifique o bloqueio:** tente escrever qualquer coisa — tem de falhar com um erro de chip
   protegido. Depois leia outra vez e confirme que o endereço continua lá.
4. Encoste-o uma última vez a um telefone e confirme que a página abre.

### 3.5 Registar

Anote, numa folha ou no inventário dos cartões: o **nome do cartão** no painel, a quem foi entregue, a
data da gravação e quem gravou. O token não precisa de ser anotado — está no chip e no painel. O
histórico do cartão na plataforma já guarda a criação e a ativação.

## 4. Em lote

Com vários cartões, faça por fases e não cartão a cartão: grave todos (3.2), verifique todos (3.3),
bloqueie todos (3.4). Separe fisicamente os montes «gravado» e «bloqueado» — um chip bloqueado por
engano com o endereço de outro cartão é um chip perdido.

## 5. O que o bloqueio protege, e o que não protege

- **Protege** contra alguém reescrever o chip com outro endereço (por exemplo, apontar o seu cartão
  para um site de phishing). É esta a razão da regra 4.
- **Não protege** contra clonagem: o endereço é público por natureza — quem encostar o telefone ao seu
  cartão vê-o e pode gravá-lo noutro chip. Não há forma de o evitar com chips NTAG.
- A defesa contra um clone é na plataforma: marque o cartão como **perdido** ou **bloqueado**. O
  endereço passa a devolver a página neutra, e o clone deixa de funcionar ao mesmo tempo que o
  original (`docs/incident-response.md`, cenário do cartão perdido).

## 6. Problemas comuns

| Sintoma | Causa provável |
|---|---|
| A aplicação diz que não consegue escrever | O chip já está bloqueado, ou é um chip somente-leitura de fábrica. |
| O telefone não deteta o chip | NFC desligado, ou a antena não está alinhada. Nos Android a antena costuma ser em cima, atrás; vá movendo devagar. |
| O iPhone não abre nada sozinho | iPhone X ou anterior (precisa de aplicação), ecrã apagado, telefone não desbloqueado desde que arrancou, ou o chip tem mais do que um registo. |
| A página abre mas diz que o cartão não existe | O cartão não está **ativo** no painel, ou o endereço foi copiado mal. Verifique o token no painel. |
| A página abre mas mostra outra pessoa | O chip foi gravado com o endereço de outro cartão. Se ainda não estiver bloqueado, grave outra vez. |

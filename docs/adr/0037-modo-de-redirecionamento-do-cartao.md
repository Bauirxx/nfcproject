# ADR-0037 — O cartão pode encaminhar, mas só para domínios aprovados e nunca com um 302

- Estado: aceite
- Data: 2026-12-16
- Requisitos: CLAUDE.md regras 4, 7 e 11; tarefa T-BE-29; pedido de evolução («modo de redirecionamento do
  cartão» e a restrição de não alterar os endereços NFC já em circulação)
- Relacionado: ADR-0026 (o token é o endereço do chip e não se regrava), ADR-0034 (permissão = papel ∩
  serviços), ADR-0035 (o plástico é inventário da plataforma)

## Contexto

Há clientes que já têm sítio próprio, loja ou catálogo e querem que o cartão leve o visitante para lá, e não
para a página de perfil da plataforma. O chip não se regrava: o token gravado é o endereço, e o cartão é
bloqueado contra regravação depois de gravado (ADR-0026). Logo, se o destino tem de mudar, muda **do lado da
plataforma** — o mesmo token, a mesma rota pública, outra resposta.

O problema não é técnico, é de confiança. Um campo de URL livre num cartão que qualquer pessoa abre com o
telemóvel transforma a plataforma num encaminhador: o endereço impresso no plástico é de confiança (é o
nosso domínio, é o cartão que a pessoa recebeu em mão), e o destino não é. É exatamente a forma de um ataque
de phishing com credibilidade emprestada. A regra 4 já trata o mesmo risco nas redes sociais, onde só se
aceitam `https` de domínios conhecidos.

Havia ainda a segunda pergunta, a que fez esta tarefa ficar à espera de decisão: **o que acontece quando o
destino morre.** Um cliente que deixa de pagar o alojamento, um domínio que expira, uma campanha que acaba —
e, do lado de lá, cartões já distribuídos que deixam de dar contacto nenhum.

## Decisão

### 1. Dois campos no cartão, e o perfil continua obrigatório

`app.cards` ganha `mode` (`profile` por omissão, ou `redirect`) e `redirect_url`. Uma restrição da base de
dados garante que `mode = 'redirect'` implica destino preenchido. O contrário é permitido de propósito:
guardar o destino de um cartão que voltou ao perfil poupa reescrevê-lo quando se quiser voltar atrás.

**Um cartão em modo de redirecionamento continua a precisar de perfil.** A vista `app.public_cards` mantém o
`join` ao perfil, sem exceções, e a API recusa pôr destino num cartão sem perfil. O perfil é o destino de
reserva e é dele que sai o nome mostrado enquanto se encaminha.

### 2. Lista de domínios aprovados pela plataforma

`app.redirect_domains` guarda os domínios aceites. Um destino tem de pertencer a um deles ou a um subdomínio
seu. A lista é lida por quem gere cartões (`redirects.view`, mostrada no formulário antes de se escrever o
que quer que seja) e escrita só pelo operador (`redirects.manage`). O validador partilhado recusa ainda
endereços que não sejam `https`, com credenciais, com porta explícita ou com mais de 300 caracteres, e o
servidor recusa o destino que aponta para a própria origem pública da plataforma — um cartão a apontar para
si mesmo.

Retirar um domínio da lista **não** mexe nos cartões que já apontam para lá. Desligar o destino de um cartão
vendido é uma decisão sobre um cliente, não sobre uma lista, e um `update` em massa escondido num `delete`
seria a pior maneira de a tomar. O que fica garantido é que não entram destinos novos nesse domínio.

### 3. Não há 302: há um ecrã intermédio

A rota pública continua a responder com a página da plataforma. Quando o cartão está em modo de
redirecionamento, essa página mostra de quem é o cartão, **para onde vai** (o domínio, visível) e um botão
para ir já, e encaminha sozinha ao fim de 1,6 segundos. Há sempre um segundo caminho: «ver antes o cartão»,
que fica no perfil.

É isto que responde às duas perguntas de uma vez:

- A plataforma nunca é um encaminhador cego. O destino aparece antes de se lá ir, no nosso domínio, e fica
  no histórico do visitante.
- Se o destino morreu, o visitante não vê um erro do navegador num domínio que não é nosso: vê o cartão, com
  o contacto à frente, e pode guardar o VCF à mesma.

O destino é validado três vezes — no formulário (forma), no servidor (forma, lista de domínios e anti-ciclo)
e outra vez no cliente antes de ir para um `window.location` (`parsePublicCard`). A última não é zelo a
mais: é o único ponto onde se sabe que aquele valor vai mesmo virar navegação.

## Alternativas consideradas

- **Responder 302 na rota pública.** Mais rápido e invisível, e por isso mesmo pior: o visitante nunca sabe
  que saiu da plataforma, a plataforma fica a servir de encaminhador para o que quer que o domínio aprovado
  aponte nesse dia, e um destino morto dá um erro sem volta.
- **URL livre, sem lista de domínios.** Era o que o cliente pediria. Dá phishing com o nosso domínio como
  isco e um cartão físico que não se consegue recolher.
- **Guardar o modo no perfil e não no cartão.** Errado: o mesmo perfil pode estar em vários cartões, e o
  modo é uma propriedade do que aquele plástico faz, não da pessoa.
- **Deixar o cartão sem perfil no modo de redirecionamento.** Simplificava o formulário e tirava o destino de
  reserva, que é justamente a parte que torna a funcionalidade defensável.

## Consequências

- Nenhum cartão muda de comportamento ao aplicar a migração: `mode` nasce `profile`, que é o que todos fazem
  hoje. O modo só muda por um pedido explícito.
- A lista de domínios começa vazia. Enquanto estiver vazia, **nenhum** cartão consegue encaminhar — o que é a
  posição segura por omissão, e está dito na interface.
- O ecrã intermédio acrescenta um passo visível. É intencional: a transparência é a funcionalidade.
- A página pública ganha um caminho novo que não existia (`window.location.replace`). Fica coberto por
  testes, e o valor que lá chega passou por três validações.
- Quando o operador retirar um domínio, podem ficar cartões a apontar para um destino fora da lista. A API
  continua a servi-los, e a lista do painel do operador é o sítio onde isso se vê — fica por fazer um aviso
  explícito nessa página, registado em `PROJECT_STATE.md`.

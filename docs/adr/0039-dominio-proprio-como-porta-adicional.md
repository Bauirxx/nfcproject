# ADR-0039 — O domínio próprio é uma porta adicional, com posse provada por DNS

- Estado: aceite
- Data: 2026-12-16
- Requisitos: CLAUDE.md regras 2, 3, 4 e 11; tarefa T-BE-31; pedido de evolução («domínio próprio por
  cliente» e «mini-site»), com a restrição de não alterar os endereços NFC em circulação
- Relacionado: ADR-0026 (o token é o endereço do chip e não se regrava), ADR-0034 (permissão = papel ∩
  serviços), ADR-0003 (orçamento da página pública)

## Contexto

O pedido de evolução quer «domínio próprio» e «mini-site» por cliente. O conflito com o ADR-0026 é real e
não se resolve com um campo: o endereço gravado no chip é `<origem>/c/<token>`, o chip é bloqueado contra
regravação, e há cartões vendidos em circulação. Um domínio próprio **não pode** substituir o endereço do
cartão sem invalidar o que já foi gravado.

Havia ainda uma segunda pergunta, por decidir: sem prova de posse, qualquer cliente registava
`www.banco.co.mz` e a plataforma passava a servir conteúdo em nome de terceiros.

## Decisão

### 1. Porta adicional, não endereço novo

`cartao.exemplo.co.mz` serve a **mesma** página pública do **mesmo** perfil. O chip continua a apontar para o
domínio da plataforma. `app.cards` não é tocado, nenhum token muda, nenhum cartão em circulação é afetado.

Na prática, o domínio resolve-se no endereço amigável do perfil (`slug`) e a página carregada é a mesma de
`/p/<slug>`. É por isso que não há código novo de renderização pública: o `main.tsx`, ao arrancar na raiz do
site, pergunta ao servidor que perfil aquele domínio serve e monta a página pública que já existe. O painel
começa a carregar em paralelo, para a raiz do domínio da plataforma não ficar mais lenta.

### 2. «Mini-site» é a página pública, e nada mais

Não há construtor de páginas, nem páginas extra, nem conteúdo livre. O que o cliente ganha é o seu nome no
endereço; o que a plataforma evita é um gerador de sítios com HTML de terceiros — que mexeria com a regra 7
(nada de `dangerouslySetInnerHTML`) e com a CSP da regra 9 de uma forma que não cabe nesta tarefa. Se um dia
houver mini-site a sério, será outro ADR, e este fica como o passo que não lhe fecha a porta.

### 3. A posse prova-se com um registo TXT

Cada domínio nasce `pending`, com um segredo gerado pela base de dados. O cliente publica
`_nfc-business.<domínio>` IN TXT `<segredo>`; a verificação lê o TXT e compara. É o método que qualquer
fornecedor sério usa, não precisa de integração com registador nenhum, e o segredo não dá acesso a nada — só
prova que quem o publicou manda no DNS.

Três proteções à volta disto:

- **O domínio da plataforma é recusado** (o próprio e os seus subdomínios). Sem isso, um cliente que
  registasse o nosso domínio fazia a raiz do painel servir o perfil dele.
- **A verificação é limitada a 10 por hora e por organização.** Cada chamada faz uma consulta de DNS; sem
  limite, a plataforma era um gerador de consultas.
- **Só domínios `verified` de organizações ativas** aparecem na vista `app.public_hosts`, que é a única
  coisa que a rota pública lê.

### 4. Quem faz o quê

Registar e verificar é da organização (`domains.manage`, dependente do serviço `custom_domain`): é ela que
manda no DNS. O operador da plataforma vê todos os domínios porque tem de acrescentar cada um ao alojamento —
um passo fora da plataforma, documentado em `docs/deploy.md`. Esse passo é a razão de o operador não registar
domínios por conta própria: o registo é um pedido do cliente, não um ato do operador.

## Alternativas consideradas

- **Trocar o endereço do chip pelo domínio do cliente.** É o que o pedido sugere à letra e está vedado pelo
  ADR-0026: inutilizaria os cartões já gravados.
- **Verificar por ficheiro HTTP (`/.well-known/...`).** Exigia que o domínio já estivesse a servir algo, que
  é precisamente o que ainda não acontece quando se regista.
- **Aceitar sem verificação e confiar no cliente.** Transformava a plataforma em alojamento de conteúdo em
  nome de domínios de terceiros.
- **Resolver o domínio por um cabeçalho `Host` lido no servidor que serve o HTML.** Mais rápido, mas obriga o
  frontend estático a deixar de ser estático (ADR-0003) ou o alojamento a ter lógica por domínio.
- **Uma rota `/painel/dominios` só para o operador.** Pior: quem tem de mexer no DNS é o cliente, e esconder-
  -lhe o segredo de verificação obrigaria o operador a reencaminhá-lo por email.

## Consequências

- Nenhuma alteração a tabelas, vistas ou tokens existentes. O serviço `custom_domain` nasce não contratado.
- A raiz do site passa a fazer uma pergunta ao servidor antes de abrir o painel, e o painel carrega em
  paralelo, por isso no domínio da plataforma não há atraso percetível. **A cache é a do HTTP e mais
  nenhuma:** guardar a resposta em `sessionStorage` seria pôr estado da aplicação no armazenamento do browser
  (regra 1, imposta pela regra `no-restricted-globals` do ESLint), e a resposta já vem com
  `Cache-Control: public, max-age=60`.
- **Falta o passo do alojamento**, que a plataforma não pode fazer sozinha: acrescentar o domínio ao projeto
  do Vercel ou Cloudflare Pages e emitir o certificado. Está documentado em `docs/deploy.md` e é do dono.
- A página servida no domínio próprio é a do perfil, com `noindex` como todas as páginas públicas. Se um
  cliente quiser ser indexado no seu domínio, é uma decisão nova — e tem de passar pela regra 4.
- Um domínio verificado que deixe de apontar para o alojamento continua `verified` na base de dados. A
  verificação periódica automática fica por fazer, registada em `PROJECT_STATE.md`.

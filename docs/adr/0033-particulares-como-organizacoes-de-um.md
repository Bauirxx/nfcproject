# ADR-0033 — Um cliente particular é uma organização de um, na mesma tabela das empresas

- Estado: aceite
- Data: 2026-12-14
- Requisitos: CLAUDE.md regras 2 e 3; tarefa T-BE-24; secções 2 e 4 do pedido de evolução da plataforma
- Relacionado: ADR-0017 (criar a empresa e convidar o administrador na mesma transação), ADR-0023 (reposição
  do MFA pelo platform_admin), ADR-0027 (papel e empresa a partir de `app.users`), T-BE-21 (estado da empresa)

## Contexto

A serigrafia compra cartões NFC, personaliza-os, grava os chips e vende-os **a empresas e a particulares**.
A plataforma só conhecia empresas: `app.companies` com membros em `app.users`, e `company_id` como fronteira
de isolamento em `app.profiles`, `app.cards`, `app.analytics_events`, `app.contact_shares` e `app.audit_logs`.

Um cliente particular — um fotógrafo, um consultor, um médico — não cabia neste modelo sem se disfarçar de
empresa de um só membro, **sem que o sistema soubesse que o era**. Isso impede o essencial do que vem a
seguir: serviços contratáveis por tipo de cliente, preços diferentes, e uma interface que não peça a um
particular o nome da sua empresa nem o email de um segundo administrador que não existe.

## Decisão

Uma coluna `kind` em `app.companies`, com dois valores: `company` (por omissão) e `individual`. Um particular
é **uma organização de um**: a mesma linha, as mesmas políticas RLS, os mesmos testes de isolamento, com
exatamente um membro — o próprio.

Cinco consequências concretas, todas verificadas no servidor:

1. **Nada muda para quem já existe.** A migração 0010 é não destrutiva: `kind` é `company` por omissão, que é
   o que todas as organizações criadas até aqui são. Nenhuma política, nenhuma vista e nenhum token é tocado.
   Os cartões já vendidos respondem exatamente como antes.
2. **Um particular tem um único membro.** `MembersService.assertCanInvite` recusa o segundo convite com 409
   `individual_single_member`, dentro da transação do convite, lendo o `kind` e a contagem da base de dados —
   não do formulário.
3. **O particular é o administrador de si próprio.** Ao criar, `adminEmail` é dispensável: o convite vai para
   o `contactEmail`. O papel continua a ser `company_admin`, porque administra a sua própria organização; o
   que o distingue não é o papel, é não poder convidar ninguém.
4. **O tipo muda sem recriar a organização.** Um particular que constitui empresa passa a `company`. O
   sentido inverso só é aceite enquanto houver no máximo um membro, porque uma «organização de um» com dois
   membros seria um estado que o convite já não conseguiria corrigir.
5. **A mudança fica em auditoria com ação própria**, `company.kind_changed`, com o valor anterior e o novo em
   `metadata`. Não se confunde com uma edição de nome ou de cor.

## Alternativas consideradas

- **Uma tabela separada para titulares particulares.** Rejeitada, e é a decisão central deste ADR. `company_id`
  é a única fronteira de isolamento de toda a aplicação: políticas RLS, `dbContextOf`, `requireCompany`,
  os testes de isolamento entre empresas e o `SessionService`. Uma segunda tabela de titulares obrigaria a um
  segundo caminho de autorização em cada endpoint, e é exatamente aí que nascem as fugas entre inquilinos. O
  ganho seria cosmético (não guardar «empresa» para quem não é empresa); o custo seria duplicar a parte do
  sistema que não pode falhar.
- **Deduzir o tipo da contagem de membros** (uma organização com um membro é um particular). Rejeitada: uma
  empresa nova tem um membro antes de convidar o segundo, e uma empresa que ficou com um membro não deixa de
  ser empresa. A contagem é um efeito, não a identidade do cliente.
- **Um papel novo, `individual_owner`.** Rejeitada: o papel diz o que a pessoa pode fazer, não o que o cliente
  é. Um particular faz o mesmo que um `company_admin` sobre a sua organização, e acrescentar um quinto papel
  obrigava a rever a matriz inteira de permissões e todos os testes de RBAC para ganhar zero.
- **Deixar a regra do membro único só na interface.** Rejeitada pela regra 2: a verificação de posse e as
  regras de negócio são do servidor. O formulário esconde o campo por conforto; quem chamar a API diretamente
  recebe 409.
- **Permitir passar a particular desativando os outros membros.** Rejeitada por agora: desativar membros é uma
  operação com consequências próprias (sessões, cartões atribuídos, perfis órfãos) que pertence à tarefa da
  continuidade comercial, não a esta. Enquanto não existir, a mudança é recusada com uma mensagem que diz o
  que fazer.

## Consequências

- `app.companies` passa a descrever dois tipos de cliente, e `companies_kind_idx` dá o índice parcial por onde
  a administração filtra os particulares.
- O contrato de `POST /api/companies` ganha `kind`, **opcional e com `company` por omissão**: um cliente
  antigo que não conheça o campo continua a criar empresas exatamente como antes.
- `company.kind_changed` entra na lista fechada de `app.audit_logs`. Cada migração reescreve essa lista
  inteira, e por isso **reaplicar sozinha uma migração anterior remove as ações das posteriores** — o que a
  secção 12 do `scripts/test-migrations.sh` verifica nos dois sentidos, depois de o ter apanhado em flagrante.
  A recuperação é reaplicar as migrações por ordem.
- A palavra «empresa» continua na navegação, no URL `/painel/empresas` e em boa parte dos textos, enquanto o
  modelo já fala de organizações. Renomear a secção para «Clientes» mexe na navegação, no URL e na
  documentação, e fica como tarefa editorial à parte.
  **Atualização de 2026-12-16 (T-BE-28):** essa tarefa foi feita. A secção passou a «Clientes» e a rota a
  `/painel/clientes`; `/painel/empresas` continua a responder, reencaminhado em
  `apps/web/src/app/legacy-redirects.tsx`. A tabela `app.companies` e a API `/api/companies` ficam como
  estão: o nome técnico não acompanha o nome visível.
- O `kind` ainda não governa nada além da regra do membro único. É a base para os serviços contratáveis por
  organização (T-BE-25), onde passa a decidir que catálogo se mostra a cada cliente.

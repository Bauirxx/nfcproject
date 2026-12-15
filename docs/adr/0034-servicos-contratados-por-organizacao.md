# ADR-0034 — A permissão efetiva é papel ∩ serviços contratados

- Estado: aceite
- Data: 2026-12-15
- Requisitos: CLAUDE.md regras 2, 3 e 11; tarefa T-BE-25; secção 2 do pedido de evolução da plataforma
- Relacionado: ADR-0027 (papel e empresa a partir de `app.users`), ADR-0032 (diagnóstico só do operador),
  ADR-0033 (um particular é uma organização de um), T-BE-21 (estado da organização), T-BE-27 (acesso
  delegado, por fazer)

## Contexto

O pedido de evolução exige serviços configuráveis por organização **sem alterar código**. A plataforma não
tinha como o fazer: o que cada utilizador pode está numa matriz compilada no bundle
(`packages/shared/src/permissions.ts`), indexada só pelo papel. Dar ou tirar um serviço a um cliente
obrigava a editar essa constante e a fazer deploy — e, pior, a mesma alteração valia para todos os clientes
ao mesmo tempo.

Isto é o conflito arquitetural mais sério do diagnóstico, porque a matriz não está só na interface: é a
mesma função `can()` que o backend usa em `requirePermission`, o único ponto por onde passam todos os
endpoints autenticados. Mudar o modelo de permissões é mudar o ponto de decisão de toda a autorização.

Ao mesmo tempo, o papel **não** deve passar a dados. Um papel é a mesma regra em toda a plataforma: um
`company_editor` é a mesma coisa em todos os clientes, e pô-lo numa tabela abriria a porta a papéis
inventados por cliente, que nenhum teste cobre e que tornam a autorização impossível de raciocinar.

## Decisão

Separar os dois eixos e intersetá-los:

- **Papel**, em código: o que uma pessoa faz na organização dela (RBAC, regra 2). Não muda.
- **Serviço contratado**, em dados: o que a organização comprou à plataforma. Por organização.

A permissão efetiva passa a ser **papel ∩ serviços contratados**, decidida no servidor, a partir da sessão.

Em concreto:

1. **Catálogo e contratos são tabelas** (migração 0011): `app.services` (o que a plataforma vende) e
   `app.company_services` (o que cada organização contratou). Uma tabela e não um `check` constraint porque
   um serviço novo tem de ser um `insert`, não uma reescrita de constraint — a lista fechada de ações do
   `audit_logs` já mostra o custo da outra abordagem (ADR-0033, consequências).
2. **Cada permissão declara de que serviço depende**, num `Record<Permission, Service | null>` exaustivo.
   `null` significa estrutural: entrar no painel, gerir a conta, gerir a equipa e ver a auditoria não se
   compram — são da organização, tenha ela contratado o que tiver. Ser exaustivo é deliberado: acrescentar
   uma permissão sem decidir o serviço passa a ser um erro de compilação, e não uma permissão que escapa à
   interseção por esquecimento.
3. **Os serviços vêm da sessão, lidos da base de dados a cada pedido**, na mesma consulta que lê o nome da
   organização. Não vão no cookie nem no token: tirar um serviço tem efeito no pedido seguinte de uma sessão
   já aberta, sem esperar que expire.
4. **Quem contrata é o operador da plataforma.** As políticas de escrita de `app.company_services` são só
   para `platform_admin`; um `company_admin` que pudesse escrever ali contratava-se a si mesmo o que não
   paga, e a interseção deixava de valer nada.
5. **A mudança de contrato tem ação própria na auditoria** — `company.services_changed`, com o que entrou e
   o que saiu nos metadados (regra 11).

### O que fica configurável sem código, e o que não

Sem código: **que cliente tem que serviço**. É uma linha na base de dados, pela API, com auditoria.

Com código: **criar um serviço novo**, porque a funcionalidade em si é código — o serviço só existe se
houver endpoints, ecrãs e regras para ele. O que esta decisão elimina é o deploy para mudar o contrato de um
cliente, que é o que o pedido exige. Dizer o contrário seria prometer uma configurabilidade que não existe.

### O operador da plataforma está isento da interseção

O `platform_admin` não tem organização, logo nunca teria serviço nenhum. Sem isenção, as estatísticas da
plataforma (`analytics.view`) desapareciam para quem a opera — e isso foi apanhado por um teste, não por
revisão. A isenção é o modelo, não uma conveniência: um serviço é um contrato entre a plataforma e um
cliente, e o operador não é cliente de si próprio.

A isenção é estreita porque a matriz é estreita: o operador não tem nenhuma permissão sobre cartões, perfis,
temas ou envio de contacto, e é a matriz — verificada primeiro — que o garante. Há um teste dedicado a esse
limite. Ainda assim, é da mesma família do `or current_setting('app.is_platform_admin')` das políticas RLS,
que a T-BE-27 vai rever; quando isso acontecer, este ponto deve ser revisto com ele.

## Alternativas consideradas

- **Coluna JSONB com a lista de serviços em `app.companies`.** Menos uma tabela, mas sem catálogo: nada
  impede um serviço escrito com erro, não há como listar o que a plataforma vende, e um índice sobre quem
  tem um serviço fica caro. Rejeitada.
- **Papéis configuráveis por organização em vez de serviços.** Resolveria o mesmo problema e muito mais —
  demasiado mais. Papéis inventados por cliente não têm testes de isolamento possíveis e tornam a
  autorização impossível de raciocinar. Rejeitada, e é o motivo de a decisão ter dois eixos em vez de um.
- **Deduzir o serviço do que a organização já usa** (tem cartões logo contratou cartões). Não distingue quem
  não contratou de quem ainda não começou, e nunca permitiria retirar um serviço. Rejeitada.
- **Pôr a verificação só na interface**, escondendo as secções não contratadas. É a regra 2 ao contrário: a
  interface é usabilidade, a decisão é do servidor. Um pedido direto à API continuaria a passar. Rejeitada.
- **Um plano por cliente** (básico, intermédio, completo) em vez de serviços individuais. Mais simples de
  vender, mas obriga a mudar código cada vez que um cliente quer uma combinação que não está prevista — que
  é exatamente o que se queria eliminar. Os planos podem ser construídos por cima disto mais tarde, como
  conjuntos de serviços; o contrário não é possível. Rejeitada por agora.
- **Esconder a razão da recusa**, devolvendo sempre `forbidden`. Rejeitada: o contrato é informação da
  própria organização, não de outra, e sem código distinto a interface não consegue explicar ao cliente que
  o que falta é o serviço e não a permissão.

## Consequências

- `can()` muda de assinatura: `can(role, permission)` passa a `can({ role, services }, permission)`. Foi
  deliberado não deixar os serviços opcionais — uma assinatura compatível faria os pontos de chamada antigos
  continuarem a compilar e a decidir sem a interseção. O compilador apontou os nove pontos de chamada e cada
  um teve de ser decidido.
- A sessão (`sessionUserSchema`) ganha `services`. Clientes antigos da API que ignorem o campo continuam a
  funcionar.
- A migração 0011 **não muda comportamento nenhum**: contrata todos os serviços a todas as organizações que
  já existem. A ativação é gradual — o operador tira a um cliente o que ele não contratou, quando quiser.
- **A ordem de aplicação importa**: a migração tem de estar aplicada antes de o código novo estar em
  produção. Com o código novo e sem a migração, `app.company_services` não existe, a sessão fica sem
  serviços e o painel fica vazio para todos os clientes. Pela ordem certa — migração primeiro, deploy
  depois — não há momento nenhum em que isso aconteça. Está escrito no cabeçalho do
  `supabase/aplicar-pendentes.sql` e em `docs/deploy.md`.
- A falha de leitura dos serviços tira acesso em vez de o dar (negar por defeito, regra 2). É coerente com o
  resto da sessão, onde uma falha a ler `app.users` já significa não haver sessão.
- **Tirar um serviço não apaga dados nem desliga cartões em circulação**: restringe o painel. Suspender um
  cliente continua a ser o `status` da 0009, e a página pública continua a depender só do estado do cartão e
  da organização. Verificado nos dois lados.
- A interface de contratação é a do formulário da organização, onde só o `platform_admin` entra. Não há
  ecrã novo nem rota nova.
- Fica por fazer, e depende desta: planos como conjuntos de serviços, e um serviço com limites (por exemplo,
  um número máximo de cartões) — hoje um serviço é só sim ou não.

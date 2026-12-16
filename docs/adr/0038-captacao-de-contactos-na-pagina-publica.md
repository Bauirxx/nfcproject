# ADR-0038 — O visitante pode deixar o seu contacto, com dois interruptores e sem saber se acertou

- Estado: aceite
- Data: 2026-12-16
- Requisitos: CLAUDE.md regras 2, 3, 5, 6, 7 e 11; tarefa T-BE-30; pedido de evolução («formulários públicos
  de captação de contactos»)
- Relacionado: ADR-0034 (permissão = papel ∩ serviços), ADR-0036 (dados privados exigem delegação),
  ADR-0025 (o IP não é identidade de confiança no caminho direto ao backend)

## Contexto

A página pública é, até aqui, só de leitura: o visitante vê o cartão, guarda o VCF e clica nos contactos. O
pedido de evolução quer o sentido inverso — o visitante deixar o **seu** contacto a quem lhe deu o cartão.

É a primeira vez que alguém sem sessão **escreve** numa tabela de cliente. Isso mexe com três regras ao mesmo
tempo: a 3 (RLS em tudo, sem políticas para `anon` nem `authenticated`), a 6 (lista fechada de eventos
públicos, com limites) e a 7 (validação estrita, limites de tamanho, nada de HTML).

## Decisão

### 1. A escrita é do `app_backend`, com a organização resolvida no servidor

Não há política nova para `anon`. O endpoint resolve o cartão pelo token (ou o perfil pelo endereço), tira
dali a organização e o perfil, e insere com o contexto RLS **dessa** organização — exatamente o caminho que
`POST /api/public/events` já usa para `app.analytics_events`. O visitante nunca escolhe a que organização
escreve: escolhe um cartão, e o cartão diz o resto.

### 2. Dois interruptores, não um

O formulário só aparece quando a organização tem o serviço `leads` contratado **e** o perfil tem o formulário
ligado. O primeiro é um contrato comercial (ADR-0034), o segundo é a vontade de quem é dono do cartão. A
conjunção é calculada na vista `app.public_profiles`, num sítio só: a página pública lê a vista e não decide
nada por si.

`leads` entra no catálogo com `default_contracted = false`, ao contrário dos cinco serviços da 0011. É um
serviço acrescentado depois, e ninguém o contratou sem o pedir.

### 3. O endpoint responde sempre 204

Exista ou não o cartão, esteja ou não o formulário ligado, tenha ou não o limite sido atingido: `204`. Um
formulário público que distingue casos na resposta é um enumerador de cartões e um medidor de limites
oferecido a quem o quiser abusar. A única exceção é o corpo fora do contrato, que dá o `422` do
`ValidationPipe` — isso é um erro de quem programa o cliente, não informação sobre nenhum cartão.

Três filtros antes da base de dados: um campo-armadilha (`website`, escondido, que nenhuma pessoa preenche),
5 contactos por hora por IP e 20 por cartão por dia. O limite por cartão é contado **na base de dados** e não
em memória: o backend pode correr em mais do que uma instância e o IP não é identidade de confiança
(ADR-0025).

### 4. São dados privados, e o dono do perfil é o destinatário

A política RLS de `app.leads` é a de `app.contact_shares` depois do ADR-0036: a própria organização, ou quem
tenha delegação ativa sobre ela. O operador da plataforma não lhes acede por ser operador.

Dentro da organização há mais uma linha: **o `profile_owner` só vê os contactos que lhe deixaram a ele**. A
RLS não distingue perfis dentro da mesma organização, por isso essa restrição é feita na cláusula `where` do
controlador, num sítio só (`ownerFilter`).

### 5. Retenção de 365 dias, por apagamento

A mesma mecânica da anonimização dos envios (função `security definer` mais `pg_cron`), mas com `delete`: um
contacto sem email nem telefone não é um contacto, e guardar o nome sozinho não serve a ninguém. A
organização pode apagar antes disso, e é esse o caminho para responder a quem peça a remoção dos seus dados —
arquivar não apaga nada, e a interface di-lo.

## Alternativas consideradas

- **Política de `insert` para `anon` na tabela.** Era o caminho curto e está proibido pela regra 3, com razão:
  dava a qualquer pedido a capacidade de escrever em qualquer organização.
- **Uma função `security definer` que valida o token e insere.** Funcionava e era defensável, mas duplicava
  na base de dados a resolução do cartão que o backend já faz, e punha lógica de autorização em dois sítios.
- **Enviar o contacto por email em vez de o guardar.** Transformava a plataforma em encaminhador de spam
  (campo livre, destinatário fixo, sem rasto) e perdia a lista que o cliente quer ter.
- **Responder 404 quando o cartão não existe.** Contradiz a regra 4, que já impõe o 404 neutro na mesma rota.
- **Pedir só o email.** Em Moçambique, muito do contacto real é por telefone e WhatsApp. Aceita-se um ou o
  outro, e exige-se pelo menos um.

## Consequências

- Nenhum cartão em circulação passa a mostrar formulário nenhum: o serviço não está contratado em lado nenhum
  e o interruptor do perfil nasce desligado.
- A métrica `lead_submitted` entra em `app.analytics_events` pela mão do backend, como o `contact_sent`, e
  aparece nas estatísticas como «Contactos recebidos». **Não** entra em `PUBLIC_EVENT_TYPES`:
  `POST /api/public/events` continua a recusá-la.
- A submissão **não** vai para a auditoria — o autor é anónimo, a linha em `app.leads` já é o registo, e um
  formulário público a escrever na auditoria é ruído servido ao primeiro robô que passe. O que fica em
  auditoria é o que o cliente faz com o contacto depois (`lead.status_changed`, `lead.deleted`).
- O formulário entra no carregamento inicial da página pública, sem Zod nem react-hook-form (ADR-0003). A
  validação que conta continua a ser a do servidor, com o schema partilhado.
- Fica por decidir se 365 dias é o prazo certo, e se o cliente deve poder exportar a lista antes de ela
  expirar. Registado em `PROJECT_STATE.md`.

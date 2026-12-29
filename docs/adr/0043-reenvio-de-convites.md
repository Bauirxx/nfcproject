# ADR-0043 — Reenviar um convite é repetir a mesma chamada, não criar um segundo mecanismo

- Estado: aceite
- Data: 2026-12-29
- Requisitos: CLAUDE.md regras 1, 2, 5 e 11; tarefa T-BE-41; pedido do dono («preciso que coloques uma
  funcionalidade de reenvio de emails, pois uma vez enviada não funciona o reenvio»)
- Relacionado: ADR-0017 (convites pelo Supabase Auth), ADR-0023 (reposição do MFA, o outro caminho em que o
  operador age sobre a conta de um cliente), ADR-0036 (o operador e os dados privados dos clientes),
  T-BE-39 (o convite que aterrava em `localhost`, que é o que tornou isto urgente)

## Contexto

Os convites saem do Supabase Auth: `inviteUserByEmail` cria a conta sem palavra-passe e envia um link de
uso único. Quem é convidado define a palavra-passe e entra. Não há registo público (regra 1), por isso o
convite é a **única** porta de entrada.

Quando o email se perdia — caixa de spam, endereço mal escrito, ou o link a aterrar em `localhost` por
causa do Site URL do Supabase (T-BE-39) — não havia saída nenhuma. Convidar outra vez o mesmo endereço
dava 409 `already_member`, porque a conta já existia. A única forma de recuperar era apagar o membro (ou o
cliente inteiro) e criá-lo de novo, o que no caso de um cliente leva com ele os cartões e o histórico.

Agravante: o convite que mais se perde é **o primeiro administrador de um cliente novo**, e esse é
disparado pelo operador da plataforma ao criar o cliente. Nessa altura ainda não há ninguém daquela
empresa com sessão iniciada para pedir o reenvio.

## Decisão

### 1. O reenvio é a mesma chamada ao Supabase, não um mecanismo paralelo

Medido a 2026-12-29 contra o GoTrue do stack local: convidar um endereço que **já existe mas ainda não
confirmou** devolve 200, com o mesmo `id` e um `confirmation_sent_at` novo. Ou seja, o GoTrue já faz
reenvio; o que faltava era a aplicação deixar de tratar esse caso como um erro.

A alternativa era gerar nós o link (`generateLink`) e enviá-lo pelo Resend. Foi rejeitada: passaria a
haver **dois** caminhos para a mesma coisa, com dois formatos de email e dois sítios onde o link pode
expirar de maneira diferente. Um convite é um dado do Auth; quem o emite é o Auth.

### 2. Quem já aceitou o convite não é reconvidado

O convite é um link de uso único para **definir** uma palavra-passe. Reemiti-lo a uma conta em uso seria,
na prática, uma reposição de palavra-passe sem as defesas que a recuperação tem (regra 1: uso único, uma
hora, e termina todas as sessões ativas). Por isso uma conta ativa recebe 409 `member_already_active`, com
a interface a encaminhar para a recuperação.

Verifica-se nos dois sítios, de propósito: no espelho (`app.users.status`) antes de falar com o Supabase,
e no próprio Supabase, que é quem sabe se o email foi confirmado. O espelho pode estar atrasado; o Auth
não.

### 3. Não há ação nova no `audit_logs`: o reenvio é um `member.invited` com `metadata.resent`

A lista de ações do `audit_logs` é fechada por um `check`, e cada migração reescreve-a inteira. Uma ação
nova obrigaria à migração 0018 e a aplicá-la em produção **antes** do deploy deste código — mais um passo
manual para o dono, para distinguir no histórico duas coisas que são a mesma: um convite que saiu.

Fica `member.invited` com `metadata: { resent: true }`, que distingue na mesma e não custa migração
nenhuma. Como o contrato da auditoria não devolve o `metadata` ao cliente, isto é verificado pela base de
dados no `docker-verificar.sh`.

### 4. O operador reenvia, mas continua sem ver listas de membros

`POST /api/companies/:id/admin-invite` reenvia aos administradores daquele cliente que ainda não aceitaram
e devolve **apenas a contagem**, nunca os endereços. Pelo ADR-0036 o operador não gere as listas de
membros dos clientes; aqui também não precisa de as ver para resolver o problema — o endereço foi ele que
o escreveu ao criar o cliente.

Zero por reenviar é 409 `no_pending_invites`, não 204: um 204 diria «feito» a quem não enviou email
nenhum.

### 5. Dois limites nossos, mais o do Supabase

- 3 reenvios por hora **por membro**, para o mesmo endereço não ser inundado;
- 10 por hora **por empresa**, para um administrador não transformar a plataforma num enviador de spam
  através de endereços que ele próprio escolhe;
- 3 por hora por cliente no caminho do operador.

Por cima destes continua a valer o limite do próprio Supabase entre dois emails para o mesmo endereço
(cerca de um minuto), que não é nosso e não o podemos encurtar: devolve-se 409 `invite_too_soon` com uma
mensagem que diz para esperar.

## Alternativas consideradas

- **Apagar e voltar a convidar.** Era o que havia. Num membro perde-se a ligação aos perfis de que é dono;
  num cliente perde-se tudo. Rejeitada.
- **Gerar o link e enviá-lo pelo Resend.** Dois caminhos para a mesma coisa (ponto 1). Rejeitada.
- **Ação própria no `audit_logs`.** Mais correta no papel, mas custa uma migração em produção para
  distinguir um convite de um convite (ponto 3). Rejeitada.
- **Mostrar o botão só quando há convites por aceitar, na lista de clientes.** Exigiria dizer ao operador
  quantos membros de cada cliente ainda não aceitaram, que é precisamente a informação que o ADR-0036 lhe
  retirou. O botão aparece sempre e o servidor responde. Rejeitada.

## Consequências

- Um convite perdido deixa de ser um beco: repete-se, da lista de membros ou da lista de clientes.
- O limite de email do Supabase passa a ser visível para quem usa o painel — com a conta gratuita são
  poucos emails por hora, e isso aparece como `invite_too_soon`. É mais um motivo para passar o SMTP para
  o Resend (T-BE-39), que por sua vez depende do domínio próprio.
- **O reenvio não corrige um link errado.** Se o Site URL do Supabase apontar para `localhost`, o convite
  reenviado aterra exatamente no mesmo sítio. Primeiro corrige-se a definição (T-BE-39,
  `docs/supabase-emails.md`), depois reenvia-se.

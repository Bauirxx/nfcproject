# ADR-0036 — O operador da plataforma deixa de aceder aos dados privados por ser operador

- Estado: aceite
- Data: 2026-12-15
- Requisitos: CLAUDE.md regras 2, 3, 5 e 11; tarefa T-BE-27; secção do pedido de evolução sobre a
  administração global («controla a prestação dos serviços, mas não deve possuir acesso indiscriminado aos
  dados privados dos clientes»)
- Relacionado: ADR-0027 (papel e empresa a partir de `app.users`), ADR-0034 (papel ∩ serviços; a isenção do
  operador que esta decisão vem fechar do lado dos dados), ADR-0035 (inventário sem entrar nos dados do
  cliente)

## Contexto

Desde a migração 0001 que todas as políticas RLS das tabelas de cliente começam por
`current_setting('app.is_platform_admin', true) = 'true' or ...`. Isso dá ao operador da plataforma acesso de
leitura e escrita a **tudo** o que é de todos os clientes, ao nível da base de dados, sem rasto nenhum.

Hoje a matriz de permissões não lhe dá endpoints para o fazer: o `platform_admin` não tem `profiles.view` nem
`contact.send`. Mas a proteção fica toda do lado da aplicação — um endpoint novo escrito sem cuidado, uma
consulta de suporte feita à mão, ou um acesso indevido à ligação do backend bastam para a contornar, e nada
disso deixa registo. O pedido de evolução é explícito neste ponto, e a arquitetura segura também: a defesa
tem de estar na camada que guarda os dados, não só na que os serve.

## Decisão

### Onde se traça a linha

Nem todos os dados de um cliente são privados no mesmo sentido, e fingir que são tornaria a plataforma
impossível de operar. A linha é esta:

- **Dados privados** — `app.profiles` (contactos, biografia, fotografia) e `app.contact_shares` (nome, email
  e telefone de terceiros que nunca usaram a plataforma, regra 5). O operador deixa de lhes aceder por ser
  operador: precisa de uma **delegação ativa** daquela organização.
- **Dados de operação** — `app.cards`, `app.analytics_events`, `app.audit_logs`, `app.companies`,
  `app.company_services`. É o que foi vendido, se está a funcionar, quanto é usado e quem fez o quê. Sem isto
  não há suporte, faturação nem prestação de contas. O operador continua a aceder.

Traçar a linha é a decisão; o resto é mecânica. Pôr `app.cards` do lado privado tiraria ao operador a
capacidade de responder a «o cartão que vendi está ativo?», que é o próprio serviço que ele presta.

### Uma delegação tem âmbito, motivo, prazo e autor

`app.access_grants`: a organização, a quem é dado o acesso, o motivo escrito (10 a 300 caracteres, verificado
pela base de dados e não só pelo Zod), a validade (no máximo 7 dias) e quem a concedeu. Expira sozinha. Fica
em auditoria ao ser criada e ao ser revogada, com o motivo nos metadados.

O mínimo de 10 caracteres é deliberado: «suporte» não é um motivo, e um campo que aceita uma palavra
transforma-se num campo que ninguém lê.

### As políticas passam a chamar uma função

```sql
create or replace function app.tem_delegacao(alvo text) returns boolean
language sql stable set search_path = app, pg_catalog as $$
  select exists (select 1 from app.access_grants g
    where g.company_id = alvo
      and g.grantee_id = nullif(current_setting('app.user_id', true), '')::uuid
      and g.revoked_at is null and g.expires_at > now());
$$;
```

`security definer` **não**, de propósito: a função corre com os privilégios de quem a chama e a própria
tabela tem RLS, por isso a leitura passa pela política que deixa cada um ver as suas delegações.
`search_path` fixo para não depender do caminho do chamador.

### A transparência é parte da funcionalidade, não um extra

A organização vê as delegações sobre os seus dados: quem acedeu, com que motivo e até quando (`access.view`,
que o `company_admin` tem). Sem essa parte, a delegação seria só burocracia interna da plataforma. Conceder e
revogar continuam a ser do operador, que é quem presta contas por elas — incluindo quando a revogação é
pedida pelo cliente, caso em que fica o registo de quem pediu e de quem revogou.

## Alternativas consideradas

- **Deixar como estava e confiar na matriz de permissões.** É o que havia. Rejeitada: a proteção fica numa só
  camada, e a camada que guarda os dados continuava a autorizar tudo.
- **Tirar o `is_platform_admin` de todas as políticas, sem exceções.** Mais puro e inoperável: sem acesso a
  cartões e a estatísticas não há suporte nem faturação, e o operador acabaria a usar a ligação de
  superutilizador — exatamente o contrário do pretendido. Rejeitada.
- **Pedir a aprovação do cliente antes de cada delegação.** Melhor em teoria. Rejeitada por agora: um
  incidente a meio da noite ficaria à espera de uma resposta que pode não vir, e a plataforma ainda não tem
  canal para esse pedido. A transparência a posteriori (o cliente vê tudo, com motivo) é o que se garante
  nesta versão; a aprovação prévia fica registada como evolução possível.
- **Cifrar os dados privados com uma chave por organização.** Resolveria mais do que isto, e não é
  compatível com a plataforma atual: a vista pública e o VCF são gerados no servidor a partir desses campos.
  Rejeitada, sem deixar de ser a direção certa a prazo.
- **Registar o acesso em vez de o impedir** (só auditoria, sem delegação). Rejeitada: um registo que ninguém
  lê não impede nada, e o pedido fala em não possuir acesso indiscriminado — não em registá-lo.
- **Delegação por perfil em vez de por organização.** Mais estreita, e pior: obrigaria o operador a saber que
  perfis existem antes de poder aceder a qualquer um, que é informação que ele não tem nem deve ter
  (ADR-0035).

## Consequências

- A migração 0013 **muda comportamento** — é a primeira desta série que muda. Depois de aplicada, uma sessão
  de `platform_admin` deixa de ler `app.profiles` e `app.contact_shares` de qualquer organização.
- **Efeito conhecido e aceite:** o painel de estatísticas do operador faz `left join app.profiles` para
  mostrar o nome do perfil de cada cartão. Passa a vir vazio para o operador; os cartões e os números
  continuam todos lá. É exatamente o comportamento pretendido, e está verificado nos dois lados.
- A página pública não é afetada: `app.public_profiles` corre com os privilégios do dono da vista
  (`security_invoker` desligado), e é verificado que continua assim.
- O cliente continua a ler os seus dados como antes: a delegação acrescenta um caminho, não substitui a regra
  normal (`company_id = current_setting('app.company_id')`).
- A isenção do `platform_admin` em `can()` (ADR-0034) continua a existir, e agora com menos alcance: mesmo
  isenta na matriz, uma sessão de operador não passa pela RLS dos dados privados sem delegação.
- Uma delegação expirada não precisa de ser limpa para deixar de valer — `expires_at > now()` está na
  função. As linhas ficam, que é o registo.
- Fica por fazer, e depende desta: notificar a organização por email quando uma delegação é concedida, e a
  aprovação prévia do cliente para os casos que a admitam.

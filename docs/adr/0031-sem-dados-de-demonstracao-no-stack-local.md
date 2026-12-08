# ADR-0031: O stack local sem dados de demonstração, e o Storage noutro projeto

- **Estado:** aceite
- **Data:** 2026-12-08
- **Requisito:** T-BE-19
- **Complementa:** [ADR-0029](0029-ambiente-local-em-docker.md) (ambiente local em Docker), [ADR-0030](0030-substitutos-locais-do-storage-e-do-email.md) (substitutos locais), [ADR-0027](0027-papel-e-empresa-em-app-users.md) (papel e empresa em `app.users`)

## Contexto

O stack local do ADR-0029 arrancava com dados de demonstração: duas empresas (`co_acme`, `co_beta`), um
perfil (`p_paula`), dois cartões com tokens fixos e cinco contas em domínios `.test`, todos inseridos por
SQL e com os mesmos identificadores da API simulada, para os endereços de
`docs/chaves-de-demonstracao.md` funcionarem nos dois modos.

Isso resolvia um problema real — ter o que ver ao abrir o painel — e criava três outros:

1. **A plataforma nunca era exercitada como é no primeiro dia.** O percurso que importa é: a primeira
   conta de administrador existe, cria-se a empresa, convida-se o administrador dela, e esse convida os
   seus editores. Com tudo semeado, esse percurso não corria nunca.
2. **A verificação funcional dependia dos dados semeados.** `verificar.mjs` usava `co_acme`, `p_paula` e
   o token `Zk3vQ9…`. Uma verificação que depende de dados que outro script escreveu só prova que os dois
   concordam entre si.
3. **Os identificadores fixos entravam num sistema que vai ser usado a sério.** Quem desenvolve e usa a
   mesma base de dados fica com `Acme Moçambique` ao lado dos dados verdadeiros.

Em paralelo, o ADR-0030 deixou os uploads e o email a funcionar em local com substitutos (disco e
ficheiro). Para correr **como foi desenhado** é preciso o Supabase Storage e o Resend verdadeiros — mas o
`SUPABASE_URL` servia ao mesmo tempo o Auth e o Storage, e apontá-lo ao projeto real levava o Auth com
ele: o stack deixava de ser local.

## Decisão

### 1. O stack local arranca vazio, com uma só conta real

`scripts/docker-local.sh` deixa de semear empresas, perfis, cartões e contas. Cria apenas a primeira conta
de `platform_admin`, porque **não há registo público** (regra 1) e alguém tem de ser o primeiro:

```sh
scripts/docker-local.sh          # pergunta o email e a palavra-passe, se ainda não houver conta
```

A conta é criada pela rota de administração do Supabase Auth, com o papel no `app_metadata` — exatamente
como o backend o faz nos convites. Só o email fica em `.docker/env`; **a palavra-passe não é escrita em
sítio nenhum**. Para trocá-la: `--repor-admin`. Sem terminal (CI, scripts), as variáveis
`ADMIN_EMAIL_NOVO` e `ADMIN_PASSWORD` fazem o mesmo.

Daí em diante é tudo na aplicação, como em produção: criar a empresa, convidar o administrador dela (o
link do convite sai no log do serviço `auth`), criar perfis e cartões.

### 2. A verificação funcional cria o que precisa, pela API

`scripts/docker/verificar.mjs` passou a ter uma secção 0 que monta o seu próprio mundo: cria uma conta de
plataforma, **configura-lhe o MFA**, cria duas empresas com `POST /api/companies` e usa as contas de
administrador que o backend convidou ao criar cada uma (põe-lhes uma palavra-passe pela rota de
administração, que é o que a aceitação do convite faz). Não importa nada de `apps/web/src/mocks/`.

Isto acrescentou verificações que antes não existiam, e são das mais importantes: **sem o segundo fator, o
`platform_admin` não cria empresas**; criar a empresa **convida** o administrador dela; e o papel e a
empresa desse convite são escritos pelo servidor.

Há um constrangimento que decidiu a forma final: o limite de **5 tentativas de login por minuto por IP**
(regra 1) dá para cinco sessões por execução. São exatamente as que a verificação usa — plataforma,
palavra-passe errada, editor, administrador e o segundo login dele. Por isso os recursos da segunda
empresa são criados pelo administrador dela, com a sessão que a secção do MFA já abriu, em vez de por uma
conta à parte.

### 3. O Storage pode estar noutro projeto que não o do Auth

Duas variáveis novas: `SUPABASE_STORAGE_URL` e `SUPABASE_STORAGE_SERVICE_ROLE_KEY`. Quando estão
preenchidas, o `SupabaseAdminService` usa um segundo cliente só para o Storage, e o endereço público das
imagens sai desse projeto. O Auth continua a ser o GoTrue do compose.

É o que permite, em local, `UPLOADS_DRIVER=supabase` com o Storage verdadeiro e `EMAIL_TRANSPORT=resend`
com o Resend verdadeiro, sem mover o Auth nem a base de dados. Em produção as duas ficam vazias e nada
muda: Auth e Storage são o mesmo projeto.

### 4. Uma variável vazia é uma variável não definida

`loadEnv` passou a descartar as variáveis com valor vazio antes de validar. O `docker compose` e os
painéis de alojamento passam `CHAVE=` para o que não está preenchido, e sem isto uma chave vazia fazia o
arranque falhar com `too_short` em vez de a aplicação seguir sem essa capacidade (que é o comportamento
desenhado: sem chave, 503).

## Alternativas consideradas

| Alternativa | Porque não |
|---|---|
| Manter os dados de demonstração e tirá-los «mais tarde» | «Mais tarde» é depois de o sistema estar em uso, quando apagar linhas é arriscado. E o percurso do primeiro dia continuava a não ser exercitado. |
| Semear atrás de uma opção (`--com-demo`) | Mais um caminho para manter e para a verificação ter de considerar. Quem quer dados vê-os em `pnpm dev` com a API simulada, que existe para isso. |
| Deixar a verificação a depender dos dados semeados | Uma verificação que depende de dados que outro script escreveu prova que os dois concordam, não que o sistema está certo. Já tinha dado um defeito: quatro testes de isolamento passavam por os ids serem `undefined`. |
| Apontar o `SUPABASE_URL` ao projeto real | Leva o Auth e a base de dados com ele: deixa de ser um stack local, e as contas locais e as remotas divergem. É um modo legítimo (o `apps/api/.env` com o `dev-local.sh`), mas é outro modo. |
| Uma lista de origens/projetos em vez de duas variáveis | Listas de exceções esquecem-se de limpar antes de produção. Duas variáveis explícitas, vazias por omissão, não se esquecem. |

## Consequências

**Boas.** O que corre em local é a plataforma como ela é no primeiro dia: sem linhas que ninguém criou.
A verificação funcional passou de 78 para **90 verificações** e deixou de ter dependências externas — e as
novas cobrem o percurso de arranque, que era o menos testado de todos. Quem usa o sistema a sério usa os
seus próprios dados desde o início.

**Custo.** Abrir o painel pela primeira vez já não mostra nada: há que criar a empresa e o resto. O
primeiro login obriga a configurar o MFA (é um administrador, regra 1), o que exige uma aplicação de
autenticação à mão. O `docs/chaves-de-demonstracao.md` passa a valer só para a API simulada.

**Uma propriedade que se descobriu ao escrever a limpeza:** **uma empresa com histórico não se apaga**,
nem pelo superutilizador, pela via normal. A chave estrangeira do `audit_logs` é `on delete set null`, e o
gatilho append-only recusa esse próprio UPDATE. A regra 11 é mais forte do que se tinha percebido: para
apagar as empresas que cria, a verificação desliga o gatilho dentro de uma transação, apaga só os
registos dessas empresas, apaga-as e volta a ligá-lo — e **confirma a seguir que ficou ligado**. É o
privilégio do dono do schema numa base de dados local, nunca da aplicação: o `app_backend` continua a ser
recusado, e o bloco 8 da verificação prova-o em cada execução.

Fica também registado, para a fase 5: **não há forma de desativar nem apagar uma empresa pela API**. Até
hoje não foi pedido; se for, tem de ser desativação (uma coluna de estado), não eliminação.

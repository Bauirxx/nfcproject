# PROJECT_STATE — NFC Business

Atualizado em 2026-12-09. **Para retomar noutro PC, comece pela secção «Registo de continuidade» no fim deste ficheiro.**

## Identificação

- Produto: NFC Business, plataforma de cartões de visita digitais por NFC e QR Code.
- Repositório: https://github.com/Bauirxx/nfcproject (público).
- Instruções obrigatórias: `CLAUDE.md` (prompt mestre) e `docs/prompts/FRONTEND.md`.
- Produção:
  - frontend: https://nfcproject-zeta.vercel.app (Vercel);
  - backend: https://nfcproject-im6b.onrender.com (Render, plano free);
  - Supabase: projeto `ughsgiqolymjyzdjkpks`, eu-west-1, **plano Free**.
- Fases: 1 (fundação) e 2 (gestão) cumprem o critério de saída; 3 (página pública e envio) feita, com o email limitado até haver domínio próprio; 4 (operação) em curso; 5 (publicação) por fazer.

## Resumo da arquitetura

- Monorepo pnpm:
  - `apps/web`: React 19, Vite 8, TypeScript 6, Tailwind 4;
  - `packages/shared`: schemas Zod, constantes, validadores, links, vCard e permissões;
  - `apps/api`: NestJS 11 com Express, empacotado com esbuild em `dist/server.cjs`.
- O frontend só chama `/api/*` na mesma origem (rewrite do Vercel para o Render), com `credentials: include` e `X-CSRF-Token`. Em produção não há API simulada; o MSW só existe em desenvolvimento e nos testes.
- Base de dados:
  - o backend liga-se como `app_backend`, sem BYPASSRLS, com RLS por transação (`app.company_id`);
  - a service_role só é usada no `SupabaseAdminService` (convites, membros, Storage; ADR-0017).
- **Três modos locais** (`docs/desenvolvimento-local.md`): API simulada (`pnpm dev`, MSW), backend leve (`scripts/dev-local.sh`, só a página pública) e **stack completo em Docker** (`scripts/docker-local.sh`, com Supabase Auth a sério — é o único onde o login funciona contra o backend real; ADR-0029 e ADR-0030, `docs/docker.md`). Nesse modo **funciona tudo**, sem nenhuma chave externa, e **sem dados de demonstração**: a base de dados arranca vazia e a primeira conta de administrador é criada por quem levanta o stack (ADR-0031).
- Decisões em `docs/adr/0001` a `0041`; grafo em `docs/codebase-graph.md`; requisitos em `docs/requirements.md`.
- Operação:
  - CI de segurança: `docs/ci.md`;
  - cópias de segurança: `docs/backup.md`;
  - incidentes: `docs/incident-response.md`;
  - deploy: `docs/deploy.md`.

## Módulos

auth, companies, members, cards, profiles, sharing (página pública e VCF), contact-sending, analytics, themes (dentro dos perfis, P-02), audit e uploads. Todos têm ecrãs e endpoints reais. Mais `diagnostics` (ADR-0032), que é de operação e não de domínio: só tem endpoint, sem ecrã. Desde a T-BE-24 (ADR-0033), `companies` descreve dois tipos de cliente — empresas e particulares — na mesma tabela e com as mesmas políticas; desde a T-BE-25 (ADR-0034), guarda também que serviços cada organização contratou, e a permissão efetiva de qualquer módulo é papel ∩ serviços. Dois módulos novos, ambos do operador da plataforma: `inventory` (T-BE-26, ADR-0035 — lotes, unidades físicas e a atribuição que liga uma unidade a uma organização e a um cartão dela) e `access` (T-BE-27, ADR-0036 — delegações com âmbito, motivo, prazo e auditoria, que são agora a única forma de o operador aceder aos dados privados de um cliente). Mais quatro, da evolução: `redirects` (T-BE-29, ADR-0037 — a lista de domínios de destino aprovados, que é da plataforma; o modo do cartão vive em `cards`), `leads` (T-BE-30, ADR-0038 — contactos deixados por visitantes no formulário da página pública), `domains` (T-BE-31, ADR-0039 — domínios próprios dos clientes, com posse provada por DNS) e `billing` (T-BE-32, ADR-0040 — o que foi faturado e o que foi pago, com confirmação manual).

## Funcionalidades concluídas

Cumprem a Definition of Done:

- T-FE-02 Pacote partilhado (`packages/shared`): schemas, validadores, links, permissões, contraste e imagens, com 82 testes, registado no grafo e nos ADR-0004, 0005 e 0009.
- T-FE-05 Estrutura do painel: router por objetos (`app/routes.tsx`) com guards por sessão, MFA e permissão, casca responsiva (`app/app-shell.tsx`) com menu por papel e seletor de tema, páginas de erro 403/404/500/sessão expirada, cliente do TanStack Query com avisos (toasts), sessão sobre `['session']` e `main.tsx` a arrancar a API simulada e a carregar o painel por `import()`. Os ecrãs internos são provisórios (`PlaceholderPage`) até às tarefas seguintes. 13 testes; build de produção verificado.
- T-FE-06 Autenticação: login, verificação MFA (TOTP e código de recuperação), configuração de MFA (QR local com `uqr` desenhado em SVG + chave manual + códigos de recuperação mostrados uma vez), recuperação e definição de palavra-passe (token do URL, retirado do endereço) e aceitar convite, sobre a API simulada e com respostas validadas por `apiParsed`. 19 testes.
- T-FE-10 Página pública (cartão por token `/c/:token` e perfil por endereço amigável `/p/:slug`): render estático e leve a partir de `main.tsx`, página neutra «Cartão indisponível» para tudo o que não seja um cartão ativo com perfil, ações (VCF, Ligar, WhatsApp, Email, Website, Localização) e redes sociais a partir de dados saneados, tema do perfil aplicado por estilos inline, eventos públicos (`view`, `whatsapp_click`, `email_click`, `vcf_download`), QR a pedido (`uqr` por `import()`) e partilha (`navigator.share` com cópia de link). 4 testes. Build confirmado: chunk inicial 78 KB gzip (sem router/TanStack Query/RHF/Zod); painel e QR carregam à parte. Falta o envio do dono (T-FE-11).
- T-FE-12/13 Cartões: lista com pesquisa (debounce), filtro por estado e paginação; criação (com perfil opcional); detalhe com endereço do chip (copiar), QR Code no ecrã e transferência em PNG e SVG, associação de perfil, ações de estado (ativar/desativar/perdido/bloquear) com confirmação nas irreversíveis e histórico. 8 testes (inclui `qr.test.ts`).
- T-FE-14/15/16 Perfis: lista (pesquisa com debounce, paginação, posse por papel), criar (nome e dono opcional), editor (nome/cargo/empresa/apresentação, interruptores de visibilidade, contactos e redes reordenáveis por arrastar e por botões, fotografia com recorte, dono) e editor de tema (modelo, três cores com verificação de contraste AA ao vivo que bloqueia o guardar, logótipo). 25 testes novos (inclui `image-validation`, `sortable-list`, `photo-crop-dialog`, `theme-editor`, `profiles-page`, `profile-editor-page`).
- T-FE-17/18 Envio de contacto: formulário reutilizável (`SendContactForm`) com perfil pré-selecionado, destinatário validado (email, ou telefone normalizado para E.164 com +258 por defeito), canal Email/WhatsApp/SMS, nota até 200 caracteres e pré-visualização da mensagem; Email envia pela API, WhatsApp abre `wa.me` e SMS abre `sms:`, todos registando o envio; histórico com destinatário mascarado e mensagem clara de limite (429). 4 testes.
- T-FE-11 «Enviar o meu contacto» na página pública: só aparece ao dono do perfil com sessão (verificado por `loadSession` + `GET /api/profiles/:id`); abre o `SendContactForm` embrulhado em `public-send-panel`, carregado por `import()` dinâmico para ficar fora do bundle público (chunk próprio de ~70 KB gzip). 3 testes novos na página pública.
- T-BE-01 (parcial) Fundação do backend `apps/api` (NestJS 11, Express): guard global negar-por-defeito com `@Public()`, filtro de erros no formato do contrato, validação do ambiente (Zod), cabeçalhos de segurança (helmet) e CORS fechado, e health público. 10 testes.
- T-BE-02 (parcial) Ligação ao Supabase Auth e login BFF: `SupabaseAuthService` (`getUser`/`signIn`), `.env` carregado no arranque, papel e empresa do `app_metadata`, sessão a validar o token real (ADR-0011); `AuthController` com `POST /api/auth/login` (põe cookies HttpOnly), `logout` e `GET /api/auth/session`. 12 testes novos. Falta criar o utilizador no Supabase e o schema `app`/RLS.
- T-FE-19 Empresas (só platform_admin): lista com contagens de cartões e membros, criar (convida o primeiro administrador por email), editar, cores da marca e logótipo. 5 testes. O ajudante de upload passou para `shared/lib/upload.ts` (usado por perfis, temas e empresas).
- T-FE-20 Membros (só company_admin): lista, convidar por email com papel, mudar papel em linha, remover com confirmação; o próprio não se altera nem se remove (desativado na interface, além da proteção da API). 6 testes.
- T-FE-21 Dashboard: totais dos últimos 30 dias (visitas, cliques, VCF, contactos enviados) de `GET /api/analytics/summary` e atalhos por papel (com «Enviar contacto» em destaque para o dono de perfil). 4 testes. Query de analytics partilhada em `features/analytics/queries.ts`.
- T-FE-22 Estatísticas: filtros por período, cartão e (platform_admin) empresa; quatro gráficos de linha em SVG local (pequenos múltiplos, uma cor por gráfico, dica por ponto focável); tabela por cartão; exportação CSV protegida contra injeção de fórmulas (`shared/lib/csv.ts`). 13 testes (gráfico, CSV e página). Skill `dataviz` seguido: pequenos múltiplos para evitar eixo duplo.
- T-FE-24 Auditoria (só administradores, `audit.view`): tabela paginada (mais recentes primeiro) com filtros por ação, por autor (nome ou email, com debounce) e por intervalo de datas (`De`/`Até`), sobre `GET /api/audit`; estados de carregamento, vazio e erro. platform_admin vê tudo; company_admin só a sua empresa (filtragem no handler). `features/audit/{queries,audit-page}.tsx`, `shared/i18n/panel/audit.ts`, rota `/painel/auditoria` ligada. 4 testes.

O que mais existe e está verificado:

- Ferramentas do repositório: workspace pnpm, TypeScript, ESLint (inclui `react/no-danger` e proibição de armazenamento do browser), configuração do Vite com CSP no `preview`.
- `packages/shared` completo: 77 testes a passar.
- Cliente da API com CSRF, renovação de sessão e tratamento de 401, 403 e 429: 23 testes a passar.
- TOTP da API simulada (RFC 6238): 8 testes a passar.
- Mecânica comum dos handlers da API simulada (CSRF, sessão, permissões, validação, limites): 7 testes a passar.
- Handlers de autenticação e conta da API simulada (`handlers/auth.ts`): 34 testes a passar.
- Handlers de uploads, empresas e membros da API simulada (`handlers/{uploads,companies,members}.ts`): 32 testes a passar.
- Handlers de cartões da API simulada (`handlers/cards.ts`): 18 testes a passar.
- Handlers de perfis da API simulada (`handlers/profiles.ts`): 18 testes a passar.
- Handlers de envio de contacto da API simulada (`handlers/contact-shares.ts`): 12 testes a passar.
- Handlers de estatísticas e auditoria da API simulada (`handlers/{analytics,audit}.ts`): 15 testes a passar.
- Handlers públicos da API simulada (`handlers/public.ts`) e gerador de vCard 4.0 (`mocks/vcard.ts`): 18 testes a passar.
- Junção de todos os handlers com 404 para `/api/*` desconhecidos (`handlers/index.ts`): 3 testes a passar.
- Servidor MSW global nos testes (`mocks/server.ts` ligado em `src/test/setup.ts`), arranque no browser (`mocks/browser.ts`) e captura do clique no link do VCF (`mocks/vcf-download.ts`): 5 testes a passar.
- **A 2026-12-17 passaram a Concluída, com as migrações aplicadas e o código a correr em produção:**
  T-BE-20 (papel e empresa a partir de `app.users`, fase B), T-BE-21 (desativar empresas), T-BE-23 (contas
  dos scripts locais), T-BE-24 (clientes particulares), T-BE-25 (serviços contratados), T-BE-26 (inventário
  de cartões), T-BE-27 (acesso delegado), T-BE-28 («Clientes» na interface), T-BE-29 (modo de
  redirecionamento), T-BE-30 (captação de contactos), T-BE-31 (domínio próprio), T-BE-32 (faturação), mais
  T-BE-05, T-BE-13 e T-BE-22. Os critérios de cada uma estão em `docs/requirements.md`.
  **Nota de processo, que não se apaga:** as migrações 0010 a 0017 deviam ter entrado **antes** do deploy do
  código e entraram no dia seguinte, porque o Auto-Deploy do Render estava ligado. A página pública esteve a
  responder 500 nesse intervalo. O resultado é o esperado; o caminho não foi.

## Em curso

| Tarefa | Estado | O que falta |
| --- | --- | --- |
| T-BE-41 Reenvio de convites (ADR-0043) | Em testes | O convite perdido deixava de ser um beco: reenvia-se da lista de membros (`company_admin`) ou da lista de clientes (`platform_admin`, que recebe só a contagem). 19 testes novos a passar. **Falta a verificação funcional** — a secção 17 do `verificar.mjs`, 16 afirmações, mais a do `metadata` pela base de dados — que depende do mesmo arranque do stack que a T-BE-40. **Atenção**: o reenvio não corrige um link errado; se o Site URL do Supabase apontar para `localhost`, o convite reenviado aterra no mesmo sítio (T-BE-39 primeiro) |
| T-BE-38 Aviso de pagamento em PDF (ADR-0042) | Em testes | O documento existe e está desenhado com o logótipo da Datatech, mas **ainda não foi verificado contra o stack real**: as 7 afirmações novas do `docker-verificar.sh` (200 e `%PDF-` para o cliente, `application/pdf`, `attachment`, `no-store`, `%%EOF`, 403 para quem não vê faturação) estão escritas e por correr, porque levantar o stack local parou na T-BE-40. Os 13 testes de unidade passam. **Falta ao dono preencher o `apps/api/src/billing/emitter.ts`**: NUIT, morada, telefone, email e dados de pagamento (M-Pesa, e-Mola, banco). Sem isso o documento sai com o nome e pouco mais — e as linhas por preencher estão marcadas «POR PREENCHER» de propósito, para não passarem despercebidas |
| T-BE-39 O convite leva para `localhost` e o email não é personalizado | Em testes | **A causa não é o nosso código.** Os emails de convite e recuperação saem do Supabase Auth, não do Resend. Medido a 2026-12-29 que o `PUBLIC_APP_URL` em produção é `https://nfcproject-zeta.vercel.app`: o guard de CSRF aceita essa origem e recusa qualquer outra com `origin_invalid`. O Supabase ignora o `redirectTo` quando o endereço não está na lista de permitidos e cai no **Site URL**, cujo valor por omissão é `http://localhost:3000`. **Tudo o que falta é no painel do Supabase, e só o dono lá entra**: `docs/supabase-emails.md` tem as duas definições a corrigir, os modelos de email em português para colar, e o caminho para passar o SMTP do Supabase para o Resend — que **depende do domínio próprio**, como tudo o resto do email |
| T-BE-40 O stack local só arrancava à primeira | Em testes | O `migrate` do compose reaplicava todas as migrações a cada subida e rebentava sobre uma base com dados (a 0001 nas vistas, a 0005 na lista de ações do `audit_logs`). Passa a haver registo do que já correu (`estado_local.migracoes`) e cada ficheiro aplica-se uma vez. **Falta correr com a base recriada**, e é o que bloqueia a verificação da T-BE-38 |
| T-BE-33 Segredo partilhado com o proxy do Vercel (ADR-0041) | Em testes | O backend passa a saber **por que porta o pedido entrou**. A T-BE-22 fechou com `TRUST_PROXY_HOPS=4` medido pelo caminho do Vercel, e a mesma medição mostrou o reverso: com um `X-Forwarded-For` forjado em cada pedido, o frontend bloqueou 15 de 25 e o **caminho direto ao Render aceitou 25 de 25**, cada um no seu cesto. Nenhum número resolve os dois — o `trust proxy` é por aplicação e as cadeias têm comprimentos diferentes (4 pelo Vercel, 3 direto). O proxy do Vercel passa a pôr um segredo em cada pedido (`routes` + `transform`, com `op: set`, que substitui o que o cliente envie) e o backend usa-o para decidir **em que cadeia acredita**, não para autorizar: sem ele, o IP é o da ligação e todo o tráfego direto cai num cesto só — limite mau, mas honesto, em vez de um cesto escolhido pelo cliente. **Quem não traz o segredo continua a ser servido**: nenhum 401, 403 ou 404 novo. Activação gradual: sem `EDGE_SHARED_SECRET` nada muda, e a ordem segura é Vercel primeiro, Render depois. Testes: 14 novos (12 do `client-ip`, 2 do `env`), 313 na API, 288 no verificador funcional depois de reconstruir a imagem. **Falta**, e é do dono: pôr `ORIGIN_SECRET` no Vercel (com Preview primeiro — isto mexe no encaminhamento do site), depois `EDGE_SHARED_SECRET` no Render, e confirmar com `check-production.sh --rate-limits`. A afirmação nova falha de propósito até lá |
| T-BE-17 Stack em Docker e imagens de deploy (ADR-0029) | Em desenvolvimento | Critérios 1 a 5 verificados em local a 2026-12-08 (login e painel contra o backend real, gitleaks limpo no que é versionado, `app_backend` sem BYPASSRLS, `DATABASE_SSL=disable` recusado em produção, as três cópias da CSP comparadas por teste). Falta: o job `images` correr no CI (depende do pull request) |
| T-BE-09 Cópias de segurança (ADR-0022) | Em testes | Critérios 1 e 2 cumpridos (scripts testados nos dois sistemas; primeira cópia feita a 2026-11-20). Falta ao dono: copiar a cópia para fora do Mac e o primeiro restauro num projeto Supabase de teste (`docs/backup.md`, secção 3) |
| T-BE-10 Plano de incidentes | Em revisão | Dono: preencher os contactos e fazer a primeira simulação |

## Pendentes

Funcionalidades:
1. **Gravar o primeiro chip** (critério 3 da T-BE-14). O procedimento está escrito (`docs/gravacao-dos-chips.md`) e já não depende de nenhuma resposta: serve qualquer NTAG21x e duas aplicações. Mas **só depois do domínio próprio** — o endereço fica no chip para sempre.
2. Lista de sessões ativas: o ecrã «Conta» só mostra a sessão atual (limitação do Supabase).

Qualidade:
- ~~Correr os 45 testes de integração neste Mac~~ — **feito a 2026-12-04** (T-BE-16): 45 dos 46 correm com `scripts/test-integration.sh`, sem `.env`, e estão no CI. Entre eles o caso de isolamento da reposição do MFA (T-BE-12), que nunca tinha sido executado. Falta **um** caso: a ida e volta por HTTPS ao Supabase Storage, que precisa do `.env` do dono (`DB_INTEGRATION=1 pnpm --filter @nfc-business/api test`).
- ~~Instabilidade dos testes sob carga~~ — **resolvida a 2026-12-02**. Voltou a acontecer (1 ficheiro do `web` em 46), sempre e só com os três pacotes em paralelo, nunca com o `web` isolado: era contenção de CPU, não um defeito. Os `findBy*` da Testing Library esperavam o valor por omissão de 1 s; `src/test/setup.ts` passou a `configure({ asyncUtilTimeout: 5_000 })`. Três execuções seguidas do `pnpm test` da raiz, todas verdes.

Fase 5 (antes de gravar os chips definitivos):
- domínio próprio com DNSSEC;
- SPF, DKIM e DMARC: sem eles o Resend só entrega no email da conta Resend, por isso **o email a clientes reais ainda não funciona**;
- plano Pro do Supabase e cópia diária automática noutro fornecedor (prazo do ADR-0022);
- staging, OWASP ZAP e aprovação manual para produção (T-BE-07);
- revisão externa ou pentest.

## Bloqueios

- ~~T-BE-05 e T-BE-22~~ — **desbloqueadas e concluídas a 2026-12-17**: a medição em produção deu 4 saltos, o painel do Render foi corrigido e `check-production.sh --rate-limits` passou nas 30. Ver «Problemas conhecidos».
- T-BE-07 (ZAP): não há ambiente de staging.
- Gravação dos chips definitivos: depende do domínio próprio (o endereço é permanente). O procedimento e o código já estão prontos (ADR-0026).

## Problemas conhecidos e pontos por confirmar

- **O CI está vermelho no `pnpm audit` desde 2026-12-30 e ficará até 2027-01-01, por uma regra nossa.**
  Advisory GHSA-p9q2-3w37-w9wr, severidade média: negação de serviço por tempo de compilação superlinear
  no `minimatch`, versões `>=11.0.0 <11.0.25`. Chega-nos por `typescript-eslint`, **só em
  desenvolvimento** — não entra no pacote do backend nem no do frontend, e o atacante teria de nos dar o
  padrão a compilar, o que no `eslint` quer dizer ter já acesso de escrita à configuração do repositório.
  O `overrides` do `pnpm-workspace.yaml` já fixa o `minimatch` em `11.0.10` por advisories anteriores;
  subir para `11.0.25` é uma linha. **O que o impede é o nosso próprio atraso mínimo de 7 dias**
  (regra 10, `minimumReleaseAge: 10080`): a `11.0.25` foi publicada a 2026-12-25 e o `pnpm` recusa-a com
  `ERR_PNPM_NO_MATURE_MATCHING_VERSION` até 2027-01-01 — experimentado, não deduzido. Duas saídas, e a
  escolha é do dono: esperar os dois dias (prazo da regra 10 para uma média: 30 dias, com folga), ou
  aprovar a exceção em `minimumReleaseAgeExclude`. Nada no CI deve ser silenciado para isto: enquanto
  estiver vermelho, lê-se por que razão.

- **AVARIA DE 2026-12-29, aberta cerca de 40 minutos: a API respondia 502 por detrás do Vercel.** Causada
  pela própria T-BE-33, assim que o PR #22 entrou no `main`. O `routes` com `transforms` tentava pôr o
  `x-origin-secret` com o valor de `ORIGIN_SECRET`, e o Vercel recusava o pedido inteiro com
  `TRANSFORM_INVALID_HEADER_VALUE`. **O backend nunca esteve em causa**: medido diretamente, o Render
  respondia `200` no `/api/health` e `404` num cartão inexistente, enquanto o mesmo pedido pelo Vercel dava
  `502`.

  Causa provável do valor inválido: o comando documentado para gerar o segredo,
  `openssl rand -hex 32 | pbcopy`, copia **também o fim de linha**, e uma quebra de linha não é um valor
  válido para um cabeçalho HTTP. O comando certo é `openssl rand -hex 32 | tr -d '\n' | pbcopy`.

  **Porque é que o preview não a apanhou**: o Preview Deployment foi construído *antes* de a variável
  `ORIGIN_SECRET` existir. Sem variável, o Vercel envia a cadeia literal `$ORIGIN_SECRET`, que é um valor
  de cabeçalho válido — por isso o preview passou nos três testes e mesmo assim produção partiu. **Um
  preview só prova o que exercita**: para valer, tem de ser construído depois de a configuração estar toda
  no lugar.

  Reposto por `9d23446`, que devolve o `vercel.json` ao estado de `452ad74`, campo a campo. Produção
  confirmada a seguir: `check-production.sh` com 26 de 26, zero falhas.

- **O Auto-Deploy do Render está LIGADO**, ao contrário do que ficou assumido a 2026-12-17. Visto no painel
  a 2026-12-29: o merge `4c45a8f` disparou um deploy do backend com `TRIGGER: Auto-Deploy`. Desta vez não
  fez mal (sem `EDGE_SHARED_SECRET` o backend comporta-se como antes), mas foi exatamente isto que causou a
  avaria de 2026-12-16, quando o código foi para produção sem as migrações.

- **O CI estava vermelho no `main` desde 2026-12-16 e ninguém deu por isso**, porque os deploys do Vercel e do
  Render não passam pelo CI. Descoberto a 2026-12-29 ao abrir o PR #22. Três jobs falhavam:
  1. **Base de dados** — resolvido pela T-BE-34 (as vistas públicas e o `pg_migracoes`) e pela T-BE-35. O
     erro das migrações escondia uma segunda avaria: cinco ficheiros de integração ficaram para trás da
     T-BE-27, que retirou ao operador da plataforma o acesso a `app.profiles` e `app.contact_shares`.
     Produção nunca esteve afetada.
  2. **Análise estática** — falso positivo do Semgrep sobre `EDGE_SECRET_HEADER`, resolvido ao renomear para
     `EDGE_HEADER`.
  3. **Vulnerabilidades** — resolvido pela T-BE-36, com `overrides`: `vite` (crítica, GHSA-p4f5-76q4-ffq7, RCE no servidor de
     desenvolvimento exposto à rede) e `parse5` (alta, negação de serviço). Ambas são dependências **de
     desenvolvimento**, transitivas por `vitest` e `vitest → jsdom`, e nenhuma afeta o build de produção. Nenhum
     dos PRs do Dependabot abertos as resolve. Os prazos da regra 10 contam desde 2026-12-16.

  Lição: um CI que ninguém olha não protege nada. Convém ligar notificação de falha ou proteger o `main`.

- **AVARIA RESOLVIDA A 2026-12-17, aberta durante menos de um dia: a página pública respondia 500 a todos os
  cartões.** O dono aplicou `supabase/aplicar-pendentes.sql` inteiro no SQL Editor e os três 500 passaram a
  404 — a resposta certa para um token inexistente. `scripts/check-production.sh` confirmou **26 de 26, zero
  falhas**. As migrações 0001 e 0005 a 0017 estão **aplicadas em produção**. Registo do que aconteceu: `GET https://nfcproject-im6b.onrender.com/api/public/cards/<token>` (token com o
  formato certo) devolve `{"error":{"code":"internal_error"}}`, e o `/contact.vcf` também. **Causa: o Render
  tinha o deploy automático ligado e o push de hoje levou para produção o código das T-BE-24 a T-BE-32 sem
  nenhuma das migrações 0010 a 0017.** O código lê colunas que a vista `app.public_cards` em produção ainda
  não tem (`mode` e `redirect_url` da 0014, os campos do formulário da 0015), a consulta rebenta e o
  tratamento de erros devolve 500 — como deve, sem expor nada. Confirmado também que o código novo lá está:
  `GET /api/public/hosts/:host` responde 500 em vez de 404 (a rota existe, a tabela `app.custom_domains`
  não), enquanto uma rota inventada dá 404 e o `/api/health` dá 200.
  **Impacto:** todos os cartões em circulação, lidos por NFC ou QR, mostram erro. É o núcleo do produto.
  **Correção aplicada:** `supabase/aplicar-pendentes.sql` inteiro no SQL Editor do Supabase (não destrutivo,
  idempotente, migrações 0001 e 0005 a 0017 pela ordem certa). Não foi preciso reverter o deploy: o código
  estava à frente do esquema, e aplicar o esquema alinhou os dois.
  **O que isto ensinou:** o item «confirmar o Auto-Deploy a Off no Render» estava na lista de pendências do
  dono como uma arrumação, e não era — era o que impedia exatamente isto. O `render.yaml` sozinho não chega.

- **DEFEITO RESOLVIDO E VERIFICADO EM PRODUÇÃO A 2026-12-17 (T-BE-22), aberto desde 2026-12-10: os limites por IP não valiam por cliente.** A medição deu **4** saltos (visitante, edge do Vercel, Cloudflare do Render, balanceador do Render); estava configurado 2. Com `TRUST_PROXY_HOPS=4` no painel do Render, `check-production.sh --rate-limits` passou de 3 falhas a **30 de 30**, com 58 aceites em 250 pelo frontend. Registo do que era: Pelo caminho do frontend, 250 pedidos à página pública em 13 segundos passam **todos**, sem um único 429; direto à API passam 224 antes de o limite engatar, ou seja cerca de 4 cestos de 60. O código está correto — o teste unitário do limite passa e o stack local em Docker devolve 429 — e o limitador funciona; o que está errado é a **chave**. O `clientIp(req)` devolve o IP de um proxy e não o do cliente, porque o `trust proxy` (`TRUST_PROXY_HOPS`) não corresponde à cadeia real. Afeta a regra 4, a metade por IP da regra 1 (a metade por email, que protege uma conta concreta, continua a funcionar) e a fiabilidade da deduplicação da regra 6. O ADR-0025 já aceitava isto no acesso direto ao Render; **pelo Vercel não está coberto e é o caminho dos utilizadores reais**. **Resolvido no código pelo ADR-0032**, que trocou a pergunta: em vez de escolher um número de saltos, mede-se o que a infraestrutura entrega. A razão é que a avaria é silenciosa (nada falha, os limites respondem 200 e passam a contar por proxy) e o erro tem dois sentidos opostos — um salto a menos torna o limite global, um salto a mais deixa o cliente escolher o seu IP, o que é pior. A medição foi feita a 2026-12-17 e fechou a tarefa. Detalhe e critérios na T-BE-22 de `docs/requirements.md`.
- **RISCO MEDIDO, COM CORREÇÃO ESCRITA À ESPERA DE CONFIGURAÇÃO (T-BE-33, ADR-0041): o endereço direto da API aceita um `X-Forwarded-For` forjado.** A segunda
  metade da confirmação do ADR-0032 (25 pedidos, cada um com um IP forjado diferente) deu: **pelo caminho do
  frontend, 15 dos 25 bloqueados** — forjar não cria cestos novos, logo o número 4 não está alto demais, que
  era o que se queria provar; **direto a `nfcproject-im6b.onrender.com`, os 25 passaram**. A razão é
  aritmética: por esse caminho a cadeia honesta tem 3 entradas e não 4, por isso a entrada forjada cai
  exatamente no índice que o `trust proxy = 4` devolve. **Isto mudou de forma com a correção**: antes, com 2,
  o caminho direto não era forjável — era globalmente limitado, o que é outra avaria, não uma proteção. O
  ADR-0025 já aceitava este risco no acesso direto ao Render e o ADR-0032 diz explicitamente que se mantém; a
  mitigação de fundo continua a ser a da fase 5 (domínio próprio com o backend atrás do mesmo edge). **Um
  único número de saltos não pode estar certo para os dois caminhos ao mesmo tempo**, e entre os dois
  escolheu-se o que os clientes usam.
  **Correção escrita a 2026-12-17 (T-BE-33, ADR-0041)**, e o que falta é configuração, não código: o proxy
  do Vercel põe um segredo em cada pedido que reencaminha, e sem esse segredo o backend deixa de ler a
  cadeia e usa o endereço da ligação. O código está em produção; o segredo não — e sem ele nada muda, de
  propósito. Passos em `docs/deploy.md`, secção 2.1, **pela ordem indicada**.
- **DEFEITO CORRIGIDO E VERIFICADO (T-BE-23), encontrado a 2026-12-10 ao tentar validar a T-BE-22 no stack local: nenhuma conta criada pelos scripts do stack local conseguia iniciar sessão.** O `docker-verificar.sh` falhava no primeiro login. Causa: `scripts/docker/criar-administrador.mjs` e `scripts/docker/verificar.mjs` criavam a conta só na rota de administração do Supabase Auth, com o papel no `app_metadata`; desde a migração 0007 (fase B do ADR-0027) o papel da sessão sai de `app.users`, e a migração 0006 é um preenchimento **único**, não um gatilho. Sem linha no espelho, o `SessionService` recusa a sessão e o login devolve 401 genérico. O stack local estava inutilizável desde essa migração, e nada o apanhava: o `pnpm test` não tem Auth e os testes de integração não têm GoTrue. O caminho normal da aplicação (convite por `MembersService.invite`) escreve o espelho e sempre esteve correto. Corrigido com `scripts/docker/espelho.mjs`, usado pelos dois scripts — e também no ramo da conta já existente, para destrancar uma conta que tenha ficado sem espelho. **Por confirmar em produção:** a conta atual foi espelhada pela 0006, mas uma conta nova criada por este caminho ficaria trancada.
- **Neste Mac o hook de pre-commit do gitleaks NÃO está ativo** (`core.hooksPath` não está definido) e o gitleaks não está no PATH — só existe em contentor. Confirmado a 2026-12-10: os commits locais não são verificados, e a rede de segurança é o CI. Ativá-lo sem instalar o gitleaks seria pior do que não o ter, porque o hook recusa o commit quando não encontra o binário (ADR-0020). A nota «neste PC o hook está ativo» nas sessões anteriores refere-se à máquina antiga. Para ativar: instalar o gitleaks 8.30.1 verificando o checksum e correr `git config core.hooksPath scripts/hooks` (`docs/ci.md`, secção 2).
- Os endpoints marcados como «inferidos» no ADR-0004 e os pressupostos P-01 a P-08 de `docs/requirements.md` precisam de confirmação quando o backend for desenhado.
- `apps/web/src/mocks/credentials.ts` tem palavras-passe e chaves TOTP fictícias (domínios `.test`): exceção feita linha a linha no gitleaks e mocks excluídos do Semgrep (ADR-0020).
- Tailwind 4 exige browsers recentes (Safari 16.4, Chrome 111, Firefox 128).
- `containsLink` pode recusar notas com um ponto sem espaço antes de palavras como «com» (aceite: erra para o lado seguro).
- O ficheiro `apps/web/mocks-static/mockServiceWorker.js` tem de acompanhar a versão do MSW (3.0.3); confirmar no browser quando `main.tsx` existir.
- Os ficheiros `cn.ts`, `parsed-api.ts` e os de `shared/i18n` passam no typecheck e no lint, mas ainda não têm testes próprios nem consumidores.

## Decisões

Ver `docs/adr/` (0001 a 0041). Os clientes particulares como organizações de um estão no ADR-0033. As quatro decisões da evolução: o modo de redirecionamento com lista de domínios aprovados e ecrã intermédio, no ADR-0037; a captação de contactos na página pública, no ADR-0038; o domínio próprio como porta adicional, com posse provada por DNS, no ADR-0039; e a faturação com confirmação manual do pagamento, sem corte de serviço, no ADR-0040. O número de saltos de proxy medido em vez de inferido está no ADR-0032, e o segredo partilhado com o proxy do Vercel — que diz ao backend por que porta o pedido entrou, e é o que fecha a forjabilidade do caminho direto — no ADR-0041. A estratégia de testes e a API simulada estão no ADR-0009; os códigos de erro da API simulada a confirmar pelo backend estão no complemento do ADR-0004. O ambiente local em Docker e as imagens de deploy estão no ADR-0029; os substitutos locais do Storage e do email, no ADR-0030; o arranque sem dados de demonstração, no ADR-0031.

Decisões da T-FE-05 (sem ADR próprio; impostas pela CSP estrita, ADR-0006):

- O menu no telemóvel é um painel colapsável (botão com `aria-expanded`/`aria-controls`), não um diálogo modal: o `react-remove-scroll` usado pelo `Dialog` do Radix injeta um `<style>`, incompatível com `style-src 'self'`. O Radix Dialog/DropdownMenu só será usado onde for mesmo preciso (confirmações de ações em cartões e membros) e a compatibilidade com a CSP é verificada nos e2e (ADR-0024: o fixture `page` falha com qualquer recusa da CSP, em todos os 54 testes).
- A conta e o terminar sessão estão no rodapé da barra lateral (visíveis), em vez de um menu suspenso, pela mesma razão e porque a gestão detalhada da conta tem ecrã próprio (T-FE-25).
- O tema é um store ao nível do módulo (`app/theme.ts`) sobre a única leitura de `localStorage` permitida (`shared/lib/theme-preference.ts`); o modo escuro é a classe `dark` em `<html>`.

## Alterações recentes

- 2026-12-30: **a imagem do backend não arrancava, e quem o disse foi o CI (T-BE-42).**
  - **O defeito veio da T-BE-38 e esteve dois dias escondido.** O `pdfkit` está marcado `external` no
    esbuild de propósito (lê as métricas `.afm` de dentro do seu próprio pacote em execução), mas o
    Dockerfile copiava à mão só a pasta do pnpm do `sharp`. Essa cópia traz as dependências **diretas**
    do pacote copiado e mais nada — por isso a imagem subia sem `pdfkit` e morria no arranque com
    `Cannot find module 'pdfkit'`. Nenhum teste nosso podia apanhar isto: os testes correm contra o
    código-fonte, não contra o pacote do esbuild dentro da imagem.
  - **Produção não foi afetada, e isso foi verificado, não assumido.** O Render não usa este Dockerfile:
    instala a árvore inteira (`pnpm install --frozen-lockfile`) e arranca `node apps/api/dist/server.cjs`,
    que resolve o `pdfkit` por `apps/api/node_modules`. A imagem serve o stack local de validação
    (ADR-0029) e qualquer alojamento que parta do Dockerfile.
  - **A correção tira a decisão de cima de quem escreve o Dockerfile:** `pnpm deploy --filter
    @nfc-business/api --prod /runtime` escreve a árvore de produção completa, com as dependências das
    dependências. Um `external` novo deixa de exigir que alguém se lembre deste ficheiro. Custo medido:
    278 MB → 335 MB, por levar pacotes que o pacote do esbuild já inclui — pago de bom grado para não
    repetir o mesmo defeito ao terceiro módulo nativo.
  - **Verificado neste Mac, não só no CI:** imagem construída, contentor levantado com os mesmos
    argumentos do CI (`/api/health` devolveu `{"status":"ok"}`) e, lá dentro, um PDF de 67 589 bytes
    gerado com o logótipo e a fonte Helvetica. A asserção do `node -e` ficou dentro do próprio build, por
    isso uma regressão volta a parar o CI em vez de aparecer no arranque.
  - **Fica por corrigir, por regra nossa, uma vulnerabilidade média: o `minimatch`** (ver «Problemas
    conhecidos»).

- 2026-12-29 (terceira parte): **T-BE-41, reenvio de convites (ADR-0043)** — pedido do dono, logo a seguir ao convite que aterrou em `localhost`.
  - **O reenvio já existia no Supabase e nós é que o tratávamos como erro.** Medido contra o GoTrue do stack local antes de escrever código: convidar um endereço que já existe mas **ainda não confirmou** devolve 200, com o mesmo `id` e um `confirmation_sent_at` novo. Não foi preciso mecanismo novo nenhum — foi preciso parar de devolver 409 `already_member` a esse caso.
  - **A alternativa rejeitada explica a decisão:** gerar nós o link e enviá-lo pelo Resend daria dois caminhos para a mesma coisa, com dois formatos de email e dois sítios onde o link expira de maneira diferente. Um convite é um dado do Auth; quem o emite é o Auth.
  - **Quem já aceitou não é reconvidado.** O convite é um link de uso único para *definir* a palavra-passe: reemiti-lo a uma conta em uso seria uma reposição sem as defesas da recuperação (regra 1). Verifica-se nos dois sítios de propósito — no espelho antes de falar com o Supabase, e no Supabase, que é quem sabe se o email foi confirmado.
  - **Dois caminhos, porque o convite que mais se perde é o do primeiro administrador de um cliente** e aí ninguém dessa empresa tem ainda sessão para o pedir. O do operador devolve **só a contagem**, nunca os endereços: pelo ADR-0036 ele não gere listas de membros, e aqui também não precisa de as ver.
  - **Sem migração nova, por escolha:** o reenvio é um `member.invited` com `metadata.resent`. A lista de ações do `audit_logs` é fechada e cada migração reescreve-a inteira, por isso uma ação nova obrigava a uma migração aplicada em produção antes do deploy — mais um passo manual para distinguir um convite de um convite.
  - **Um teste existente teve de mudar e vale a pena dizer porquê:** o da desativação de clientes clicava em `acmeRow.querySelector('button')`, o primeiro botão da linha. O botão novo passou a ser um deles. Passou a procurar pelo nome («Desativar»), que é o que o teste queria dizer desde o início.
  - **O reenvio não corrige um link errado**, e isso está escrito no ADR: se o Site URL do Supabase apontar para `localhost`, o convite reenviado aterra exatamente no mesmo sítio. Primeiro a definição (T-BE-39), depois o reenvio.
- 2026-12-29 (segunda parte): **o cliente passa a poder descarregar o que paga, e o convite por email tem dono conhecido.**
  - **T-BE-38, ADR-0042: aviso de pagamento em PDF, com a marca da Datatech.** A faturação vivia só no painel: um cliente não tinha documento nenhum para arquivar, imprimir ou mostrar ao contabilista.
  - **O nome do documento é a decisão mais importante e é deliberadamente modesto.** Chama-se «Aviso de pagamento», não «Factura». Uma factura fiscal em Moçambique exige NUIT das duas partes e numeração certificada, e a `app.companies` nem sequer guarda o NUIT do cliente. Chamar-lhe factura daria ao cliente um documento que não serve para nada onde interessa, e ao emitente a ideia errada de estar em conformidade. O rodapé di-lo por extenso.
  - **Desenhado no servidor, por coordenadas, com `pdfkit`.** Não há motor de marcação a interpretar campos vindos da base de dados — um nome de cliente com `<b>` é desenhado como texto, e há um teste a fixá-lo. A alternativa (HTML impresso por um Chrome sem ecrã) não cabe na instância do Render.
  - **Os 13 testes novos leem o PDF a sério**: descomprimem os fluxos e decodificam o texto, que o `pdfkit` escreve em hexadecimal dentro de arrays `TJ` e não entre parênteses. Um teste que apenas afirmasse «saiu um ficheiro» não provava nada. O fluxo do logótipo é descartado por ser binário, não por nome.
  - **Uma expectativa minha estava errada e o código certo**: `1_000_000_00` é 1 000 000,00 MZN e não 100 000 000,00. Corrigiu-se o teste.
  - **O logótipo foi extraído da capa do catálogo da Datatech**, com o símbolo e o nome recortados em separado — o primeiro recorte trazia o diagonal azul da capa e a linha `business tagline goes here`, que era texto de modelo que ninguém chegou a substituir. Fica em `src/billing/assets/` e o `esbuild.mjs` copia-o para o `dist`, porque o bundler não leva ficheiros que não sejam código (e o `pdfkit` passou a `external`: lê as métricas `.afm` de dentro do seu próprio pacote em tempo de execução).
  - **T-BE-39: o convite que aterrava em `localhost`.** Procurou-se a causa antes de mexer: o backend está certo, e provou-se pelo guard de CSRF em produção — a origem `https://nfcproject-zeta.vercel.app` é aceite e qualquer outra recebe `origin_invalid`, logo o `PUBLIC_APP_URL` é esse. Quem reescreve o link é o Supabase, que ignora o `redirectTo` fora da lista de permitidos e usa o **Site URL**, por omissão `http://localhost:3000`. **Não se resolve em código**: está em `docs/supabase-emails.md`, com os modelos em português e o caminho para o Resend como SMTP — que depende do domínio.
  - **Os modelos não levam imagens**, de propósito: os clientes de email bloqueiam-nas por omissão e um logótipo que não carrega fica pior do que logótipo nenhum.
  - **T-BE-40: o stack local só arrancava à primeira, e ninguém tinha reparado.** O `migrate` do compose reaplicava todas as migrações a cada subida; sobre uma base com dados isso não pode funcionar, pelas duas armadilhas já conhecidas (vistas que encolheram, lista fechada de ações do `audit_logs`). Produção e CI nunca foram afetados — ali as migrações correm uma vez sobre base nova. Passou a haver registo do que já correu e, numa base anterior ao registo, o serviço **pára e pede `--recriar`** em vez de adivinhar.

- 2026-12-16: **as quatro funcionalidades da evolução que faltavam (T-BE-29 a T-BE-32)** — modo de redirecionamento do cartão (ADR-0037, migração 0014), captação de contactos na página pública (ADR-0038, migração 0015), domínio próprio por cliente (ADR-0039, migração 0016) e faturação com confirmação manual (ADR-0040, migração 0017). **Nenhum endereço NFC muda e nenhum cartão em circulação é afetado**: o redirecionamento muda o que a plataforma responde, não o que está gravado, e o domínio próprio é uma porta adicional para a mesma página. As quatro migrações são aditivas e as duas que criam serviços criam-nos **não contratados**, por isso nada muda para nenhum cliente até o operador contratar.
- 2026-12-16: **«Empresas» passa a «Clientes» na interface (T-BE-28)** — a última tarefa que não dependia de uma decisão do dono. Só textos e rotas do painel: o endereço antigo `/painel/empresas` é reencaminhado, e nada muda na base de dados nem na API.
- 2026-12-15: **inventário de cartões físicos (T-BE-26, ADR-0035)** e **acesso delegado aos dados privados (T-BE-27, ADR-0036)** — o plástico passa a existir no modelo, separado do cartão lógico, e o operador da plataforma deixa de aceder aos perfis e aos envios de contacto dos clientes por ser operador.
- 2026-12-15: **serviços contratados por organização (T-BE-25, ADR-0034)** — o conflito arquitetural mais sério do diagnóstico, resolvido.
  - **A permissão efetiva passa a ser papel ∩ serviços contratados.** O papel fica em código, porque é a mesma regra em toda a plataforma; o serviço passa a dados, por organização. Dar ou tirar um serviço a um cliente é uma linha na base de dados, com auditoria, e não um deploy — que é o que a secção 2 do pedido exigia.
  - **Onde está a honestidade da decisão:** o que fica configurável sem código é *que cliente tem que serviço*. Criar um serviço novo continua a precisar de código, porque a funcionalidade em si é código. Está escrito no ADR-0034 em vez de prometido.
  - **Migração 0011 não muda comportamento nenhum:** contrata todos os serviços a todas as organizações que já existem. A ativação é gradual, como o pedido pede. O `not exists` do passo de retrocompatibilidade impede que uma reaplicação devolva um serviço que o operador tenha retirado à mão.
  - **A assinatura do `can()` mudou de propósito.** Deixar os serviços opcionais faria os pontos de chamada antigos continuar a compilar e a decidir *sem* a interseção. O compilador apontou os nove e cada um teve de ser decidido.
  - **Um teste apanhou uma regressão real:** `analytics.view` do `platform_admin` depende do serviço `analytics`, e o operador não contrata serviços — as estatísticas da plataforma desapareciam para quem a opera. Daí a isenção do operador, que é o modelo (não é cliente de si próprio) e tem um teste a fixar que não lhe dá nada que a matriz não dê.
  - **Os serviços são lidos a cada pedido, não guardados no cookie:** tirar um serviço tem efeito no pedido seguinte de uma sessão já aberta. Verificado de ponta a ponta contra o Auth real.
  - **Quem contrata é o operador**, nas políticas RLS e no papel: um `company_admin` que pudesse escrever em `app.company_services` contratava-se a si mesmo o que não paga. Verificado pela API e pela base de dados.
  - **Tirar um serviço não apaga dados nem desliga cartões em circulação**; restringe o painel. Suspender um cliente continua a ser o `status` da 0009.
  - **Verificado:** 729 testes unitários, 72 verificações no `test-migrations.sh` (16 novas) sobre 11 migrações, 127 funcionais no `docker-verificar.sh` (19 novas, na secção 10) e 14 pela base de dados, contra o stack local com Supabase Auth real.
- 2026-12-14: **empresas e clientes particulares no mesmo modelo (T-BE-24, ADR-0033)** — primeira tarefa da evolução para plataforma empresarial.
  - **Um particular é uma organização de um.** Coluna `kind` em `app.companies` (`company` por omissão, `individual`), migração `0010` **não destrutiva**: as organizações já criadas ficam `company`, que é o que são, e nenhuma política RLS, vista pública ou token é tocado. Os cartões já vendidos respondem exatamente como antes, que era uma exigência explícita do pedido.
  - **A alternativa rejeitada é a decisão central** e está no ADR-0033: uma tabela separada para titulares particulares obrigaria a um segundo caminho de autorização em cada endpoint, porque `company_id` é a única fronteira de isolamento da aplicação. O ganho seria cosmético; o custo seria duplicar a parte do sistema que não pode falhar.
  - **Regras no servidor, não no formulário:** `MembersService.assertCanInvite` recusa o segundo convite numa organização `individual` com 409 `individual_single_member`, lendo o tipo e a contagem de membros da base de dados; criar um particular dispensa o `adminEmail` e convida o `contactEmail`; passar a particular uma organização com vários membros é recusado antes de escrever; a mudança de tipo tem a ação própria `company.kind_changed` com os dois valores em `metadata`.
  - **Compatibilidade com quem já chama a API:** `kind` é opcional no pedido de criação e vale `company` por omissão. Um cliente que não conheça o campo continua a criar empresas exatamente como antes.
  - **Armadilha encontrada pela verificação nova:** cada migração reescreve a lista fechada de ações do `audit_logs` inteira, por isso reaplicar sozinha uma migração anterior remove as ações das posteriores — e o registo dessas ações passa a ser recusado pela base de dados. A secção 12 do `test-migrations.sh` verifica-o nos dois sentidos, e o cabeçalho do `aplicar-pendentes.sql` passou a dizê-lo.
  - **Verificado:** 705 testes unitários, 56 verificações no `test-migrations.sh` (12 novas) sobre 10 migrações, 108 verificações funcionais no `docker-verificar.sh` (11 novas, na secção 9) mais a do `metadata` pela base de dados, contra o stack local com Supabase Auth real. O `aplicar-pendentes.sql` inteiro foi aplicado ao PostgreSQL local sem erros, para confirmar que o colar único continua válido.
  - **Por fazer, do dono:** aplicar a 0010 em produção e o deploy do código.

- 2026-12-10 (segunda parte): **deploy manual, a cadeia de proxies medida em vez de inferida, e um defeito que trancava o stack local.**
  - **`autoDeploy: false`** no `render.yaml`, a pedido do dono: nenhum merge em `main` chega a produção sozinho. Fica a dúvida de sempre sobre se o serviço vem do blueprint — se não vier, o interruptor verdadeiro é no painel.
  - **ADR-0032 e T-BE-22.** Em vez de acertar o `TRUST_PROXY_HOPS` por dedução (a hipótese era 3, a partir da contagem dos cestos), trocou-se a pergunta: o número de saltos é propriedade da infraestrutura, muda sem aviso, e a avaria é **silenciosa**. Pior: o erro tem dois sentidos opostos — um salto a menos torna o limite global, um salto a mais deixa o cliente escolher o seu IP. Passou a medir-se, com `GET /api/diagnostics/forwarding` (só `platform_admin`, permissão nova `platform.diagnostics`). 19 testes novos, e a semântica do `proxy-addr` ficou fixada por testes com pedidos reais — era conhecimento que vivia só numa tabela do ADR-0025, à mercê de uma atualização do Express.
  - **T-BE-23, encontrado por acidente ao validar o ponto anterior no stack local:** `criar-administrador.mjs` e `verificar.mjs` criavam contas que **não conseguiam iniciar sessão**. Desde a migração 0007 o papel da sessão sai de `app.users`, e a 0006 é um preenchimento único, não um gatilho: sem linha no espelho o login dá 401 genérico. O stack local estava inutilizável desde essa migração e nada o apanhava — o `pnpm test` não tem Auth e os testes de integração não têm GoTrue. Corrigido com `scripts/docker/espelho.mjs`; `docker-verificar.sh` voltou a passar de ponta a ponta (97).
  - **Diagnóstico da evolução para plataforma empresarial** pedida pelo dono: oito conflitos com o `CLAUDE.md` identificados (clientes particulares sem lugar no modelo; o `or is_platform_admin` nas políticas RLS, que é uma camada só; a matriz de permissões compilada no código; domínio próprio contra o ADR-0026; pagamentos fora da stack; formulários públicos contra as regras 6 e 7; redireções contra a regra 4; e o `autoDeploy`, já corrigido). Decidido tratar os particulares como organizações de um. **Nada implementado.**

- 2026-12-10: **Merge do PR #17, primeiro deploy do pipeline completo, e um defeito real encontrado na verificação de produção.**
  - **Merge feito** com merge commit (`a42ad71`), não squash: os 25 commits são um por tarefa e um squash perdia esse histórico. O CI correu outra vez no `main` e ficou verde.
  - **Deploy automático do Render** (`autoDeploy: true`), concluído em cerca de 4 minutos. Confirmado com um detetor objetivo em vez de se esperar pelo painel: o `frameguard: { action: 'deny' }` desta entrega muda o `X-Frame-Options` de `SAMEORIGIN` para `DENY`, e o cabeçalho virou em produção — verificado em 5 pedidos seguidos para excluir oscilação entre instâncias. É o primeiro deploy em que o papel e a empresa da sessão vêm de `app.users` (fase B do ADR-0027).
  - **`scripts/check-production.sh`: 26 das 26 verificações de borda a passar** — cabeçalhos, HSTS, CSP sem `unsafe-*`, CORS fechado pelos dois caminhos, redireção de http, 404 neutro com `noindex` e `no-store`, ausência de stack traces, 401 sem sessão, TRACE recusado (405), corpo de 200 KB recusado (413). É a primeira vez que o critério 1 da T-BE-13 corre contra produção a sério. O `X-Frame-Options: DENY` passar aqui é confirmação independente do deploy, porque antes falhava.
  - **Com `--rate-limits`, falhou — e é um defeito a sério, não ruído.** Ver a T-BE-22. Resumo: pelo frontend passam 250 de 250 pedidos sem um 429; direto à API passam 224. O limitador funciona e o código está correto; a chave é que está errada, porque o `clientIp(req)` devolve o IP de um proxy. Diagnóstico fechado por eliminação, não por suposição: excluí a rota errada (li o caminho até ao `enforceRateLimit`), o escopo de pedido do NestJS (não existe no projeto), o tempo (os pedidos foram em paralelo, 4 s para 80), a cache do Vercel (`x-vercel-cache: MISS` em todos) e o `X-Forwarded-For` escolhido por mim (com um valor fixo o resultado não muda). O que fechou o caso foi o volume: a 250 pedidos aparecem 429 no acesso direto, e os ~224 aceites dividem-se por cerca de 4 cestos de 60 — o número de endereços da borda do Render.
  - **A verificação foi reforçada para não deixar isto passar outra vez.** A secção 8 do script olhava só para «apareceu algum 429?» em 70 pedidos **em série** — e em série 70 pedidos a 0,5 s saem da janela de 60 s, o que já era um falso OK à espera de acontecer. Agora dispara 250 pedidos **em paralelo**, mede **quantos** passam, separa os dois caminhos (o ADR-0025 aceita o acesso direto, o frontend não) e falha se passarem mais de 120. Com o limite a funcionar os aceites são ~60; hoje são 250 e 224.
  - **Documentação corrigida onde afirmava proteção que não existe:** as linhas de Spoofing e de Denial of service da modelação STRIDE da T-BE-05 deixaram de contar o limite por IP como mitigação. Na página pública o que protege é a entropia do token, e contra inundação o que resta é a cache de 60 s, o `statement_timeout` e o limite de 120 eventos/min **por cartão**, que é independente do IP e esse funciona. A T-BE-05 passou a **Bloqueada** e a T-BE-13 mantém o critério 1 aberto.

- 2026-12-09: **Primeiro CI completo (PR #17): 8 de 10 jobs verdes à primeira, dois corrigidos.**
  - O `gh` foi instalado (`brew install gh`), o branch `testes-locais-e-pendencias` subiu e o **PR #17** abriu. É a primeira vez que os jobs `images`, `e2e` e «Base de dados» correm fora deste Mac — e os três passaram (imagens 3m41s, Playwright 1m29s, base de dados 52s). Confirma o que o stack local já indicava: os dois Dockerfiles compilam num runner limpo, os 54 cenários de Playwright passam contra o build com a CSP de produção, e os testes de integração correm no PostgreSQL do CI como `app_backend`.
  - **Falharam dois**, ambos por ficheiros das sessões do Docker (ADR-0029/0030/0031) que nunca tinham passado pelo CI:
  - **`Vulnerabilidades em dependências` — 5 CVEs transitivas, todas de desenvolvimento.** Quatro do `cross-spawn` (uma crítica, duas altas: injeção de comandos e de argumentos **no Windows**), via `eslint`; duas do `minimatch` (média + regressão de tempo quadrático da 11.0.0), via `typescript-eslint`. Nada disto chega ao `dist/server.cjs` nem ao bundle do browser, e o backend corre em Linux — mas o repositório também é trabalhado num PC Windows, por isso corrigiu-se em vez de se documentar como aceite. Dois `overrides` novos no `pnpm-workspace.yaml` (`cross-spawn@<7.1.1: 7.1.1`, e o do `minimatch` subiu de `11.0.1` para `11.0.10`, que também fecha a GHSA-3924-r96c-gp9w que só existe na 11.0.8/11.0.9 — o `osv-scanner` falha a qualquer severidade). Depois: `pnpm audit` «No known vulnerabilities found» e `osv-scanner` 2.7.1 «No issues found».
  - **`Semgrep` — 9 ocorrências, todas falsos positivos, cada uma com justificação escrita.** Uma real a corrigir e oito a silenciar com `nosemgrep` por regra exata (nunca por pasta): (a) `scripts/docker/verificar.mjs` usava `Math.random()` num sufixo que entra na palavra-passe das contas que a verificação cria no GoTrue — **esta corrigiu-se a sério**, passou a `randomBytes`, porque um gerador previsível numa credencial é um defeito mesmo em local; (b) `object-store.ts`, ReDoS nas duas expressões do `isSafeObjectPath` — ancoradas nos dois extremos, só classes de caracteres com `*`, sem alternância nem quantificadores sobrepostos, tempo linear; (c) `web-nginx.conf`, `proxy_pass` com variável e `missing-internal` — `$destino_api` é a constante literal da linha acima (a variável existe só para o nome ser resolvido a cada pedido em vez do arranque, ADR-0031), e `internal` faria o `location` recusar os pedidos do browser que ele serve; (d) o cabeçalho Host nos dois ficheiros do nginx — **provado**, não assumido: `grep` de `headers.host|req.hostname` no backend não devolve nada, todos os endereços que ele produz saem do `PUBLIC_APP_URL` (ADR-0026).
  - **Exclusão nova no `.semgrep/nfc-business.yml`:** `apps/api/src/test/integration.ts` na regra da `service_role` (o helper da T-BE-16 cria contas em `auth.users`, o que a exige). Do **ficheiro exato, não da pasta `src/test/`** — qualquer outro teste que passe a usar a chave volta a disparar a regra. E verificou-se que não entra no publicado: o `esbuild.mjs` empacota de `src/main.ts` e `src/uploads/image-worker.ts`, e depois do build nem `testAccounts` nem `fakeStorage` aparecem no `dist/server.cjs`.
  - **Quarta exclusão da família `good_helmet_checks` no `ci.yml`:** `helmet_header_frame_guard`. As três irmãs já lá estavam; esta juntou-se quando o `frameguard: { action: 'deny' }` passou a ser explícito (por omissão o helmet punha `SAMEORIGIN`, que contradizia o `frame-ancestors 'none'` da CSP). Todas disparam por o cabeçalho **estar** configurado — são resultados «bons» que o ruleset marca como bloqueantes. A correção foi no `ci.yml`, onde as outras três estão, e não num `nosemgrep` no código.
  - **Verificado antes de subir, não depois:** Semgrep corrido na **imagem exata do CI por digest** (9 → 1 → 0 ocorrências), as duas configurações do nginx validadas com `nginx -t` dentro da imagem `nginx:1.29-alpine`, `pnpm -r typecheck` e `pnpm lint` limpos, e 676 testes a passar (213 api + 372 web + 91 shared).
  - **Resultado:** commit `614fca5`, e o CI ficou **inteiramente verde — as 10 verificações a passar**, com o PR `MERGEABLE` e `CLEAN`. Primeira vez que o pipeline completo passa de ponta a ponta. O merge fica para o dono, porque é o merge que desencadeia o deploy.

- 2026-12-09: **Desativar empresas (T-BE-21): `status` em `app.companies`, sem apagar e sem perder histórico.**
  - Lacuna funcional: o `platform_admin` conseguia criar e editar empresas, mas não podia desativá-las. Apagar não é uma opção — o `app.audit_logs` é append-only pelo privilégio e pelo gatilho (regra 11) e uma empresa com histórico ficaria preso. Suspender temporariamente, sim: migração `0009_company_status.sql` acrescenta a coluna `status` com default `active` (reversível). Semântica: `inactive` significa que nenhum membro entra, os cartões respondem com a mesma página neutra 404, e a empresa continua visível ao `platform_admin` para reativar. Dados preservados.
  - **Filtro nos cartões:** a vista `app.public_cards` passou a exigir `co.status = 'active'` no JOIN com `app.companies` — uma empresa desativada deixa de ter cartões a responder, sem precisar de tocar em cada linha de `app.cards`.
  - **Negação de sessão:** o `SessionService.readMirror` passou a fazer LEFT JOIN em `app.companies` para trazer o `status` junto com o papel e a empresa; o `toSession` devolve `null` quando a empresa é `inactive` (exceto `platform_admin`, que não tem empresa). Um membro de empresa inativa perde sessão ao primeiro pedido com `invalid_credentials` genérico, pelo mesmo caminho da T-BE-20 — não revela porquê.
  - **Política RLS nova:** `companies_self_read` em `app.companies` (SELECT-only, `to app_backend`, lê a empresa do próprio pela via de `app.users` quando `app.user_id` está posto). A `companies_read` da 0001 exige `app.company_id`, que o `readMirror` não tem na primeira transação — sem a política nova, o LEFT JOIN devolveria sempre `null` no `status` e todos os membros perdiam sessão.
  - **Auditoria:** nova ação `company.status_changed` na lista fechada do `audit_logs_action_check`. O `CompaniesController.update` regista-a com `{from, to}` em metadata quando o estado muda; se a alteração não toca no estado, continua a ser `company.updated`.
  - **Painel:** nova coluna «Estado» com badge (verde `Ativa` / neutro `Inativa`), e por linha um botão «Desativar»/«Reativar» que abre o `ConfirmDialog` com aviso explícito («Enquanto estiver inativa, nenhum membro consegue iniciar sessão, e os cartões respondem com a página neutra 404») antes de chamar o `PATCH /api/companies/:id` com `{ status }`.
  - **Testes:** 213 na API (3 novos no `toCompany` do `analytics.service.test.ts` e 2 novos no `session.service.test.ts`: empresa inativa nega sessão a membro, e não afeta `platform_admin`), 372 no web (1 novo no `companies-page.test.tsx`: fluxo completo de desativação com badge «Inativa», toast e `audit.company.status_changed`); `test-migrations.sh` subiu para 44 verificações com 8 novas na secção 11 (`status` existe, default `active`, enum válido, `public_cards` filtra, `audit_logs` aceita a nova ação, `companies_self_read` SELECT-only, lê a própria empresa com `app.user_id`, mutação de controlo que tira a política e confirma que nem a própria empresa é lida).
  - **Ordem:** o `supabase/aplicar-pendentes.sql` passou a incluir a 0009 (5 → 6 migrações). **Aplicado em produção pelo dono no mesmo dia**, verificado por quatro consultas diretas ao Supabase real: a coluna `status` existe, a política `companies_self_read` está ativa, o `public_cards` filtra por `co.status = 'active'`, e o `audit_logs_action_check` aceita `company.status_changed`. A migração sozinha não muda comportamento nenhum — é o `SessionService` que lê o `status`, e esse código entra com o deploy. A base de dados de produção tem zero empresas, por isso não há efeito nenhum à partida. Reativar uma empresa é pôr `status = 'active'`.

- 2026-12-09: **Fase B do ADR-0027 (T-BE-20): `app.users` passa a ser a fonte do papel e da empresa.**
  - A pendência «papel e empresa a partir de `app.users`: fase B» esteve aberta desde a fase A (2026-12-04) pelo risco de deixar o dono sem acesso num deploy em que o espelho não tivesse a sua linha. Os 45 testes de integração deixaram de ser um impedimento com a T-BE-16; faltava o código que trocasse a fonte. Está feito.
  - **Aplicado em produção pelo dono no mesmo dia:** o `aplicar-pendentes.sql` passou de 3 para 5 migrações e correu limpo. O relatório da 0006 veio vazio (só existe a conta `platform_admin` do dono e 1 empresa), a política `users_self_read` está ativa, e o espelho devolve a linha certa quando `app.user_id` é posto. Fase B viável a entrar em produção.
  - **Regressão apanhada no mesmo dia pela suite de integração contra o Supabase real: `migração 0008`.** A 0001 faz um `grant select, insert, update, delete on all tables in schema app to app_backend` amplo, e a 0002/0003 depois **revogam** certos privilégios (audit_logs append-only, vistas públicas só leitura, uploads sem delete, etc.). Ao reaplicar a 0001 sozinha pelo `aplicar-pendentes.sql`, os revokes foram anulados — regra 11 passou de dupla barreira (privilégio + gatilho) a simples (só gatilho). Apanhado por dois testes do `database.integration.test.ts` (`audit_logs é append-only` e `public_cards não aceita escrita`), que falhavam com o `app_backend` com privilégios a mais. Correção: migração `0008_privilegios_do_app_backend.sql`, dedicada, idempotente, que repõe o estado correto; `aplicar-pendentes.sql` passou a incluí-la; `scripts/test-migrations.sh` ganhou uma **secção 10** com 14 verificações dos privilégios e uma **mutação de controlo** (conceder update em audit_logs e confirmar que a verificação apanha, e que a 0008 repõe). Aplicada pelo dono em produção, verificada com 5 testes novos: estado correto confirmado.
  - **Migração 0007**: acrescenta a política `users_self_read` em `app.users` (SELECT-only, `to app_backend`, `id = nullif(current_setting('app.user_id', true), '')::uuid`). Soma-se à `users_rw` existente, e a visibilidade final é a UNIÃO: um utilizador vê a sua linha pelo `app.user_id` e, quando é da empresa, também as dos colegas pelo `app.company_id`. A policy sem contexto define-se em zero linhas (pelo `nullif` → `null`), por isso a página pública continua a não ver nada de `app.users`.
  - **`DatabaseService`**: `DbContext` ganhou um `userId?: string | null`; o `runInContext` passou a fazer um `set_config` triplo (`app.company_id`, `app.user_id`, `app.is_platform_admin`). O campo é opcional e o `null` → `''` → `nullif` → `null`, para quem chama sem sessão identificada (a página pública).
  - **`SessionService.toSession`**: deixou de ler o papel do `AuthIdentity` que o `mapSupabaseUser` devolveu. Em vez disso, abre uma transação com o `app.user_id` posto, lê a linha de `app.users` pela política nova, e usa o `role`/`company_id`/`name` daí. Se não houver linha ou se o papel não for um dos quatro válidos (defesa em profundidade), devolve `null`. Os três controladores que chamavam `toSession` tratam o `null` como sessão negada: no `AuthController.login`, com `invalid_credentials` genérico (o mesmo de uma palavra-passe errada), apagando os cookies, revogando a sessão no Supabase e deixando a razão só na auditoria (`metadata.reason = 'no_mirror'`).
  - **Ordem de deploy obrigatória**, por causa da RLS: primeiro a 0007 em produção (ou o `supabase/aplicar-pendentes.sql` inteiro, que a inclui agora), depois o deploy do código. Se for ao contrário, a resolução de sessão tenta ler `app.users` com `app.company_id` vazio, e **todos os logins são negados** com `invalid_credentials` apesar da palavra-passe estar certa — reverter o deploy ou aplicar a 0007 restaura o sistema. Está escrito tanto no cabeçalho do `aplicar-pendentes.sql` como no corpo do ADR.
  - **Testes novos:** 8 cenários novos no `session.service.test.ts` (sem espelho nega, espelho ganha sobre `app_metadata` em divergência, papel inválido no espelho nega, nome vazio no espelho cai no do Supabase, etc.), 1 no `auth.controller.test.ts` (login nega e apaga cookies sem espelho), 1 no `mfa.controller.test.ts` (verify sem espelho responde 401), 3 novos no `database.service.test.ts` (o `user_id` entra no `set_config`, é opcional, e o `set_config` passou a ser triplo), e 5 novos no `scripts/test-migrations.sh` (secção 9: a política existe e é SELECT-only, o próprio é lido com `app.user_id` posto, sem `app.user_id` nenhuma linha é lida, mutação de controlo que tira a política e confirma que nem o próprio se lê).
  - **Risco de regressão: zero por omissão.** O `userId` é opcional no `DbContext`, logo todos os chamadores existentes (controladores dos cartões, perfis, membros, empresas, envios, estatísticas, auditoria, uploads, público) continuam a funcionar sem mudar — simplesmente não beneficiam da política nova, porque não precisam dela.
  - 671 testes unitários a passar (91 shared + 209 api + 371 web), 45/46 integração (o skip é o do Storage HTTPS), 36/36 do `test-migrations.sh`. `typecheck`, `lint` e orçamento do bundle OK.

- 2026-12-08: **O stack local deixou de ter dados de demonstração (T-BE-19, ADR-0031).**
  - O pedido foi explícito: nada de mocks nem de valores fixos, o sistema a funcionar como foi desenhado. Convém separar o que havia: a API simulada (MSW) **nunca entrou no produto** — só existe com `__API_MOCKING__`, que o `define` do Vite elimina do build, e o `docker/web.Dockerfile` falha a compilação se o service worker aparecer no `dist`. O que existia de facto eram **dados semeados** no stack local: duas empresas, um perfil, dois cartões com tokens fixos e cinco contas `.test`, inseridos por SQL.
  - **Agora arranca vazio.** A única coisa criada é a primeira conta de `platform_admin` — porque não há registo público (regra 1) e alguém tem de ser o primeiro. É criada pela rota de administração do Auth, com o papel no `app_metadata`, como o backend faz nos convites. Só o email fica em `.docker/env`; a palavra-passe é pedida no terminal (ou vem em `ADMIN_PASSWORD`) e **não é escrita em ficheiro nenhum**.
  - **A verificação funcional deixou de depender de dados semeados.** Tem uma secção 0 que monta o seu próprio mundo pela API: conta de plataforma, MFA configurado, duas empresas criadas com `POST /api/companies`, e as contas de administrador que o backend convidou ao criar cada uma (a palavra-passe é posta pela rota de administração, que é o que a aceitação do convite faz). Isto acrescentou verificações que faltavam, e das boas: **sem o segundo fator o `platform_admin` não cria empresas**, criar a empresa **convida** o administrador dela, e o papel do convite é escrito pelo servidor. 78 → **90 verificações** pelos endpoints, mais 9 na base de dados.
  - **Um constrangimento desenhou a forma final:** o limite de 5 tentativas de login por minuto por IP (regra 1) dá cinco sessões por execução, e são exatamente as que a verificação usa. Por isso os recursos da segunda empresa são criados pelo administrador dela, com a sessão que a secção do MFA já abriu, em vez de por uma conta à parte.
  - **Uma propriedade descoberta ao escrever a limpeza: uma empresa com histórico não se apaga, nem pelo superutilizador.** A chave estrangeira do `audit_logs` é `on delete set null` e o gatilho append-only recusa esse próprio UPDATE — a regra 11 é mais forte do que se tinha percebido. A limpeza desliga o gatilho dentro de uma transação, apaga só os registos das empresas da verificação, apaga-as, volta a ligá-lo e **confirma que ficou ligado**. Fica registado para a fase 5: não há forma de desativar nem apagar uma empresa pela API; se for preciso, é desativação, não eliminação.
  - **O Storage pode agora estar noutro projeto que não o do Auth** (`SUPABASE_STORAGE_URL` + `SUPABASE_STORAGE_SERVICE_ROLE_KEY`): é o que permite, em local, as imagens no Supabase Storage verdadeiro e o email pelo Resend, sem levar o Auth e a base de dados para o projeto remoto. Em produção ficam vazias e nada muda.
  - **Uma variável vazia passou a ser uma variável não definida** no `loadEnv`: o compose e os painéis de alojamento passam `CHAVE=` para o que não está preenchido, e uma chave vazia fazia o arranque falhar com `too_short` em vez de a aplicação seguir sem essa capacidade.
- 2026-12-08: **Uploads e email a funcionar em local, sem nenhuma chave externa (T-BE-18, ADR-0030).**
  - O que faltava para o sistema ser utilizável na máquina de quem o desenvolve: o `UploadsService` grava no Supabase Storage e o `EmailService` faz POST para o Resend, por isso as fotos de perfil e o canal email respondiam 503 no stack local. Num produto que é um cartão de visita digital, não poder pôr uma foto não é um detalhe.
  - **Armazenamento:** o `UploadsService` deixou de depender do `SupabaseAdminService` e passou a depender de uma interface de três métodos (`uploads/object-store.ts`). Com `UPLOADS_DRIVER=local`, os objetos vão para `<UPLOADS_LOCAL_DIR>/<bucket>/<path>`. Tudo o que importa — posse, quarentena, re-codificação com o `sharp`, consumo único — continua onde estava. A interface não é nova: o teste de integração já passava um duplo com exatamente estes três métodos.
  - **A validação do nome passou a ser nossa:** no Storage o nome é uma chave, em disco é um caminho. `isSafeObjectPath` aceita um ou dois segmentos de `[A-Za-z0-9._-]` e recusa `..`, absolutos e barras invertidas; a gravação usa `flag: 'wx'`, o equivalente ao `upsert: false`.
  - **As imagens servem-se em `/api/public/images/<fim>/<uuid>.webp`**, por um controlador público só de leitura, com o nome validado outra vez antes de tocar no disco. É um **caminho**, não um URL absoluto: o `toSafeImageUrl` dos schemas partilhados só aceita `https:` ou caminhos próprios, logo um `http://127.0.0.1:8080/...` seria recusado e a imagem nunca apareceria — e um caminho funciona quer o frontend esteja no contentor quer no Vite.
  - **O email escreve-se num ficheiro** (`EMAIL_TRANSPORT=ficheiro`): um `.html` que abre no browser com o cabeçalho (de, para, assunto, anexo e o aviso de que não foi enviado) e o `.vcf` ao lado. O `configured` passa a ser verdadeiro, logo o fluxo completo é exercitado: limites, auditoria, máscara do destinatário e link de cancelamento.
  - **As duas variáveis são recusadas em produção no arranque**, como o `DATABASE_SSL`. As razões não são simétricas: imagens em disco num alojamento efémero desaparecem no deploy seguinte, e um email que fica num ficheiro é um email que o destinatário **nunca recebe** — uma falha silenciosa pior do que o 503 anterior.
  - **Um defeito meu, apanhado pela verificação dos bytes:** o controlador devolvia um `Buffer`, e o Nest serializa objetos devolvidos como JSON — a resposta saía com 200, `image/webp` e `{"type":"Buffer","data":[...]}` no corpo. Nenhuma imagem. Passou a devolver `StreamableFile`, e a verificação passou a conferir o `RIFF`/`WEBP`, não só o estado e o cabeçalho. Uma verificação que só olhasse para o 200 teria dito que estava tudo bem.
  - **Mais dois no caminho:** o «PNG de 1x1 em base64» que anda pela Internet é inválido para a libpng (a verificação falhava no processamento sem nada estar mal no servidor; passou a construir-se um PNG a sério, com os CRC certos), e uma verificação da imagem publicada **passava em vazio** quando o `photoUrl` vinha vazio, porque ia buscar o `index.html` do frontend e 200 em `text/html` contava como sucesso. Tem agora uma guarda que aborta.
  - 37 testes novos (`object-store.test.ts`, `local-images.controller.test.ts`, `email.service.test.ts` e os do `env`), incluindo travessia de caminhos, não-substituição e o escape do assunto no ficheiro do email. A verificação funcional passou de 67 para **86**.
- 2026-12-08: **Stack local completo em Docker, com login a funcionar (T-BE-17, ADR-0029).**
  - O buraco que isto tapa: **o painel contra o backend real nunca tinha corrido fora de produção.** A autenticação é feita pelo Supabase Auth do lado do servidor (regra 1) e não havia substituto local, por isso tudo o que depende de uma sessão — login, MFA, convites, RBAC, verificação de posse — só se via em testes ou em produção. Validar em produção o que nunca correu fora dela é a ordem errada, e no fim da fase 3 há coisas que não se desfazem (os chips gravam o endereço para sempre, ADR-0026).
  - `docker-compose.yml` com seis serviços: PostgreSQL 17 com os papéis do Supabase, **GoTrue (o Supabase Auth a sério, a mesma imagem que a Supabase corre)**, um gateway nginx de vinte linhas com a rota `/auth/v1`, a aplicação das migrações, o backend e o frontend com a CSP de produção. Sem o CLI do Supabase: não é ele que faz o deploy, e obrigava a instalar um CLI e a subir uma dúzia de contentores.
  - **Verificado a funcionar, não inferido:** login por `curl` e pela interface (cookies HttpOnly, refresh restrito a `/api/auth`); o fluxo completo de **MFA** (setup → código TOTP → confirm → `mfaEnabled: true`) contra o GoTrue real; RBAC (o `company_editor` recebe 403 em membros, empresas e auditoria); isolamento entre empresas (404); a página pública sem o contacto privado; e o painel no browser sem um erro de consola.
  - **Nenhum segredo no repositório** (regra 9): `scripts/docker/gerar-chaves.mjs` gera por máquina as passwords, o `JWT_SECRET` e as chaves `anon`/`service_role` para `.docker/env` (modo 600, no `.gitignore`). As contas de demonstração vêm de `apps/web/src/mocks/credentials.ts`, a fonte que já existia. O gitleaks 8.30.1 encontra 8 ocorrências, **todas em ficheiros que o Git ignora** (`.docker/env` e o `dist/` do build): zero no que seria commitado.
  - **As imagens são também o artefacto de deploy.** `docker/{api,web}.Dockerfile`, com as bases fixadas por digest, `--frozen-lockfile` e sem privilégios; a do backend traz a versão do Node, o comando de arranque, o `HEALTHCHECK` e `NODE_ENV=production`. Job `images` novo no CI, que as constrói e arranca cada uma. O `render.yaml` e o `vercel.json` **ficam como estão**: mudar o caminho do deploy é uma decisão à parte.
  - **`DATABASE_SSL`, uma exceção que não existe em produção.** O `sslOptions()` exigia TLS em tudo o que não fosse loopback, e na rede do compose o anfitrião é `db`. Em vez de alargar a regra a «redes privadas» — que não se deduz de um nome —, a exceção é declarada, e o `loadEnv` **recusa o arranque** com `NODE_ENV=production` e `DATABASE_SSL=disable`. 7 testes novos.
  - **A CSP deixou de ter três cópias à solta.** Saiu do `vite.config.ts` para `apps/web/content-security-policy.ts`, e `src/test/security-headers.test.ts` (12 testes) compara-a com o `vercel.json` e com o nginx do Docker, e confirma que cada `location` do nginx inclui os cabeçalhos — o nginx não os herda, e um `location` sem eles serviria ficheiros sem CSP nenhuma.
  - **Dois defeitos reais encontrados e corrigidos pelo caminho:**
    1. o contentor do frontend **não arrancava** se o backend não resolvesse: com o nome escrito no `proxy_pass`, o nginx resolve-o no arranque e recusa-se a subir. Em produção, a API em baixo levaria o frontend com ela, e a página pública (cujo HTML não precisa de backend) deixava de ser servida. O destino passou a estar numa variável com `resolver`: o frontend fica de pé e só `/api` dá 502;
    2. `scripts/test-integration.sh` usava uma porta fixa (55433) e morria com «could not start server» quando estava ocupada — foi o que aconteceu com um contentor PostgreSQL de outro projeto. `scripts/lib/postgres-temporario.sh` passou a procurar a primeira porta livre e a mostrar o log do `pg_ctl` quando falha.
  - **`scripts/docker-verificar.sh`: 99 verificações funcionais** contra o stack de pé, que é a única forma de provar o que exige a plataforma inteira — o `pnpm test` não tem servidor e os testes de integração têm PostgreSQL mas não têm Auth. Cobre o arranque da plataforma, sessão e CSRF, os cookies da regra 1, RBAC por papel, **MFA TOTP de ponta a ponta contra o GoTrue** (inclusive o segundo passo de um login seguinte), isolamento entre empresas pela API, ciclo de vida do cartão, página pública, VCF, eventos, uploads, email e os privilégios do `app_backend` na base de dados. Cria o seu próprio mundo pela API e apaga-o no fim (ADR-0031).
  - **Três defeitos no próprio script, encontrados e corrigidos** — vale registá-los porque todos faziam verificações passar ou falhar por motivos errados: (1) a conta da Beta era `company_admin`, que exige MFA, por isso o login ficava a meio, os recursos não nasciam e os quatro testes de isolamento **passavam por os ids serem `undefined`**, não por serem de outra empresa (agora é `company_editor` e o script aborta se os recursos não nascerem); (2) com `pipefail`, um `psql` que falha — o resultado *esperado* nos testes de privilégios — fazia o pipeline devolver erro mesmo quando o `grep` encontrava a mensagem, e três verificações diziam o contrário do que viam; (3) os testes de append-only do `audit_logs` corriam sem contexto de empresa, onde a RLS filtra tudo e um `update` afeta 0 linhas **sem erro**: não mediam nada. As três do bloco da base de dados foram depois confirmadas por mutação — conceder os privilégios ao `app_backend` fá-las falhar, e revogá-los volta a passar.
  - O script **reinicia o backend antes de começar**, de propósito: os limites de tentativas são contadores em memória (5 logins por minuto por IP, regra 1) e a verificação faz 5 logins. Sem o reinício, duas execuções no mesmo minuto davam vinte falhas sem relação aparente. Duas execuções seguidas passam.
  - Ficaram de fora os **uploads** e o **email**, as duas únicas partes que ainda apontavam para serviços externos. Resolvido no mesmo dia pela T-BE-18 (ADR-0030), na entrada acima.
- 2026-12-04: **Testes de integração sem Supabase (T-BE-16, ADR-0028): o critério de saída da fase 2 passa a ser verificado no CI.**
  - Os sete ficheiros `*.integration.test.ts` do backend só corriam com o `DATABASE_URL` de um projeto Supabase real. Consequência: **nunca correram no CI** (que não tem nem deve ter credenciais de uma base de dados a sério) e ficaram semanas sem correr em máquina nenhuma, por falta do `.env`. O critério de saída da fase 2 — «os testes de isolamento entre empresas passam» — era uma afirmação baseada numa execução manual de 2026-11-19 noutro computador.
  - O acoplamento era acidental. Cinco dos sete ficheiros só precisavam de PostgreSQL. Os outros dois pareciam precisar do Supabase, mas o que lhes faltava eram **duas capacidades que o `app_backend` não tem — e não deve ter**: criar linhas em `auth.users` (a chave estrangeira de `app.users`) e guardar ficheiros. O `isolation` chamava o Supabase Auth só para a primeira; o `SupabaseAdminService` já estava lá como duplo.
  - `scripts/test-integration.sh` levanta um cluster PostgreSQL 17 temporário, aplica as migrações e corre **os sete ficheiros: 45 dos 46 testes**, sem `.env`, sem segredos e sem rede. Inclui os casos de «a empresa B recebe 404» de todos os módulos, as oito tabelas que o `isolation` percorre à procura de fugas da RLS, e **o caso da reposição do MFA, escrito a 2026-11-20 e nunca executado até hoje**.
  - As duas capacidades vêm por um canal só dos testes (`apps/api/src/test/integration.ts`): `testAccounts()` cria as contas no Supabase Auth quando há `service_role` e, caso contrário, por uma **segunda ligação com o superutilizador** que só os testes recebem (`TEST_ADMIN_DATABASE_URL`, definida pelo script); `fakeStorage()` é um Storage em memória. **A aplicação não ganha privilégios**: o `DatabaseService` liga-se sempre como `app_backend`.
  - O arranque do cluster e o substituto mínimo do Supabase saíram do `test-migrations.sh` para `scripts/lib/postgres-temporario.sh`, partilhado pelos dois scripts.
  - **A ligação dos testes é com o `app_backend`, nunca com o superutilizador**, e o script verifica o `current_user` antes de arrancar. Um teste de RLS a correr como superutilizador passa sem provar nada — e é um erro fácil de cometer com um cluster criado na hora.
  - Consequência no código: o `DatabaseService` exigia sempre TLS verificado contra a CA do Supabase, e um cluster local não tem TLS. Passou a decidir em `sslOptions()`, que só liga em claro quando **as duas** condições se verificam: anfitrião de loopback (`localhost`, `127.0.0.1`, `::1` — não um nome que *contenha* `localhost`) **e** `NODE_ENV !== 'production'`. Um `DATABASE_URL` remoto nunca liga em claro; em produção nem o loopback o faz. Nunca há `rejectUnauthorized: false`. 4 testes fixam as quatro combinações.
  - CI: o job `migrations` passou a chamar-se **«Base de dados (migrações e testes de integração)»** e corre os dois scripts contra o mesmo `postgres:17-alpine` fixado por digest. Continuam a ser sete jobs.
  - **O que fica genuinamente de fora é um caso só**: que o Supabase Storage guarda o objeto publicado e o serve por HTTPS. O `uploads.integration.test.ts` passou a ter dois blocos — a máquina de estados e o processamento, que correm sempre, e a ida e volta por HTTPS, só com `service_role`. O bloco local afirma sobre os **bytes reais que o sharp produziu** (WebP, 512 px, sem o EXIF que a origem levava) e sobre a quarentena ter sido escrita e limpa, o que o teste antigo não verificava. Um Storage em memória não pode provar nada sobre o do Supabase, e nenhum dos blocos finge o contrário.
  - As asserções novas foram confirmadas por **duas mutações** no `UploadsService`: publicar o original em vez do processado (apanhada: «expected 'jpeg' to be 'webp'») e não limpar a quarentena (apanhada). O código foi restaurado e verificado igual ao commit.
  - **Risco registado:** existe uma variável `TEST_ADMIN_DATABASE_URL` que dá uma ligação privilegiada a quem a definir. Está fora do `envSchema` (a aplicação não a lê) e é definida só pelo script, mas **nunca deve aparecer em produção**. Mesmo risco e mesma mitigação que a `service_role`. E se o `UploadsService` passar a usar outra função do `SupabaseAdminService`, o `fakeStorage()` tem de acompanhar, senão o bloco local passa a provar menos do que diz.

- 2026-12-04: **Espelho de `app.users` e teste das migrações (T-BE-15, ADR-0027). Um defeito e uma melhoria nas migrações.**
  - A pendência «papel e empresa em `app.users`» estava parada pelo risco de trancar o acesso à produção: se a autorização passasse a ler `app.users` e a conta `platform_admin` do dono não estivesse espelhada, ele ficava fora da plataforma no primeiro deploy, sem forma de entrar para corrigir. Dividiu-se em duas fases e fez-se a **fase A**, que não muda comportamento nenhum.
  - `supabase/migrations/0006_espelho_de_users.sql`: alinha `app.users` com o papel e a empresa do `app_metadata`, sem tocar no `name` nem no `status` das linhas existentes; um `company_id` que aponte para uma empresa inexistente fica a `null` em vez de fazer a migração falhar na chave estrangeira. No fim mostra um **relatório** das contas que precisam de decisão humana (sem papel válido, empresa inexistente, papel de empresa sem empresa) — que de propósito não se corrige sozinho.
  - `scripts/test-migrations.sh`: levanta um **PostgreSQL 17 limpo e descartável**, cria o mínimo do Supabase de que as migrações dependem (`auth.users`, `storage.buckets`, os papéis), aplica todas as migrações **duas vezes** e corre 16 verificações, incluindo os sete cenários do espelho (platform_admin sem linha, papel divergente, empresa apagada, convite por aceitar, conta sem papel, conta apagada). As migrações não tinham teste nenhum.
  - **Defeito real encontrado: a `0001_foundation.sql` não era idempotente.** As políticas eram criadas sem `drop policy if exists` e a segunda passagem falhava em `companies_read`. Ao recuperar de um restauro (`docs/backup.md`), a migração parava a meio.
  - **Melhoria (corrigido a 2026-12-04: não era um defeito em produção).** As políticas da 0001 eram criadas sem cláusula `to`, o que para o PostgreSQL é `to public` — aplica-se a todos os papéis, incluindo `anon` e `authenticated`. Passaram a dizer `to app_backend`. **Não houve exposição:** a migração 0002 já as restringia nas suas primeiras linhas (`alter policy … to app_backend`), e as duas estão sempre aplicadas em conjunto. Verificado contra um cluster com a 0001 antiga: depois da 0002, nenhuma política ficava para `public`. O que isto corrige é a 0001 depender da 0002 para estar correta, o que importa num restauro parcial. O teste passou a rejeitar políticas para `public`.
  - CI: job **`migrations`** novo, com a imagem `postgres:17-alpine` fixada por digest (como as Actions são fixadas por hash). São agora sete jobs.
  - **A fase B — trocar a fonte do papel para `app.users` — não está feita**, e não se faz sem os 45 testes de integração: é o caminho de autenticação de toda a plataforma, e um erro aí não dá 500, tranca o acesso. O desenho está no ADR-0027.

- 2026-12-02: **Procedimento de gravação dos chips (T-BE-14, ADR-0026) e um defeito que estragava chips em silêncio.**
  - **Defeito: o endereço a gravar vinha do `window.location.origin`.** O painel mostrava o domínio da aba aberta, ou seja `http://localhost:5173/c/…` em desenvolvimento ou um domínio de pré-visualização do Vercel. Como a gravação do chip **não se desfaz**, copiar esse valor estragava o chip e nada avisava. O contrato do cartão passou a ter `chipUrl`, montado pela API com o `PUBLIC_APP_URL`; sem origem configurada é `null` e o campo fica vazio — melhor nenhum endereço do que um errado. 5 testes novos nos dois lados, incluindo um que confirma que o ecrã mostra o que o servidor enviou e **não** a origem da janela.
  - `docs/gravacao-dos-chips.md`: material, gravação, verificação caráter a caráter, bloqueio permanente, verificação do bloqueio, trabalho em lote, o que o bloqueio não protege (clonagem — a resposta é desativar o cartão) e problemas comuns. Fecha a pendência que estava «à espera do modelo do chip e da aplicação»: cobre toda a família NTAG21x e duas aplicações (NFC Tools e NXP TagWriter), por isso basta comprar os chips.
  - Decisões do ADR-0026: **NTAG213 basta** (144 bytes de memória contra os ~58 do nosso endereço); **um único registo URI**, porque registos a mais quebram a leitura automática do iPhone (XS e posteriores leem sem aplicação instalada); **bloqueio pelos lock bytes e não password** (a password é reversível e seria um segredo por chip); a aplicação é que escreve os lock bytes, nunca à mão.
  - **Aviso que ficou registado:** os cartões definitivos só se gravam **depois do domínio próprio**. O endereço fica no chip para sempre e hoje é um subdomínio `vercel.app` que não é do negócio.

- 2026-12-02: **Verificação da borda em produção (T-BE-13, ADR-0025): três defeitos encontrados e corrigidos.**
  - `scripts/check-production.sh`: 26 verificações contra um ambiente publicado, só com pedidos de leitura, pelos **dois** caminhos (pelo Vercel e diretamente no Render). Cabeçalhos da regra 9, CORS fechado, redireção de `http://`, página pública neutra com `noindex`, ausência de stack traces, 401 sem sessão, `TRACE` recusado e o limite do corpo. `--rate-limits` para os testes que disparam o 429.
  - **Defeito 1 — a CSP da API tinha `unsafe-inline`.** O helmet funde as diretivas dadas com as suas por omissão, por isso a API anunciava `style-src 'self' https: 'unsafe-inline'` e `font-src 'self' https: data:`, contra a regra 9. Agora `useDefaults: false` e a política de uma API que só devolve JSON, VCF e CSV: `default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`.
  - **Defeito 2 — `X-Frame-Options: SAMEORIGIN`**, o contrário do que a própria CSP dizia (`frame-ancestors 'none'`), nos browsers que só entendem o cabeçalho antigo. Agora `DENY`.
  - **Defeito 3 — um corpo de 200 KB respondia 500.** O limite de 100 KB da regra 7 vinha do valor por omissão do leitor do Nest e o erro subia como exceção não tratada: resposta 500, fora do contrato, e um erro a poluir os alertas. Agora o limite é explícito (`LIMITS.requestBodyMaxBytes`) e o leitor devolve 413 `payload_too_large` ou 400 `invalid_request`. Verificado contra o `dist/server.cjs` a correr: 200 KB → 413, 99 KB → passa, JSON malformado → 400.
  - **O IP do cliente não é uma identidade de confiança** (ADR-0025). O serviço do Render é público e, nesse caminho direto, `TRUST_PROXY_HOPS=2` deixa o cliente escolher o seu `X-Forwarded-For` — verificado com uma tabela de cenários num Express local. O login, a recuperação, o MFA e a palavra-passe já tinham chaves por email ou por utilizador, que não dependem do IP; acrescentou-se um limite de **120 eventos/min por cartão** para as estatísticas não serem infláveis. Não se acrescentou limite global ao `recover/confirm` nem ao `invite/accept`: seria uma arma de negação de serviço e o que os protege é a entropia do token. A mitigação definitiva (backend atrás do mesmo edge) fica para a fase 5.
  - Cabeçalhos e leitura do corpo saíram do `main.ts` para `common/{security-headers,request-body}.ts`, para poderem ser testados: **13 testes novos** com um servidor efémero e pedidos reais, sem dependências novas.
  - Suíte: **582 testes** (91 shared + 133 api + 358 web), mais 54 de ponta a ponta.

- 2026-12-02: **Testes de ponta a ponta com Playwright (T-FE-27, ADR-0024); fecha também a T-FE-01.**
  - `apps/web/playwright.config.ts`: Chromium, dois projetos — `desktop` e **`mobile-360`** (Pixel 5 com viewport de 360 px, RNF-FE-06) —, a correr contra o **build** servido pelo `vite preview`, que aplica a **CSP de produção**. Com `--mode e2e` a API simulada (MSW) vai no bundle: não é preciso backend, base de dados nem segredos.
  - `apps/web/e2e/fixtures.ts`: o fixture `page` escuta a consola e **falha o teste com qualquer recusa da CSP** ou erro de JavaScript não tratado — não há um teste de CSP, há a guarda em todos. Mais `expectNoAxeViolations` (axe num browser real, aí **com** `color-contrast`), `signIn` (incluindo o TOTP) e `openMenuIfCollapsed`.
  - Cinco ficheiros, um por fluxo (RNF-FE-09): login com MFA, criar/associar/ativar/bloquear cartão, editar o perfil e ver na página pública, página pública (QR local, VCF descarregado, página neutra), envio de contacto (email mascarado, `wa.me`, nota sem links). **27 testes × 2 projetos = 54, todos a passar**, ~19 s.
  - **Três defeitos reais de acessibilidade apanhados** (nenhum deles visível em jsdom):
    1. **Contraste.** Os badges `success` e `warning` tinham **3,93:1 e 3,87:1** sobre o próprio fundo tingido a 15%, abaixo dos 4,5:1 do WCAG AA. `--success` passou de `#15803d` para `#166534` e `--warning` de `#a16207` para `#854d0e` no tema claro (5,44:1 e 5,24:1; o tema escuro já estava bem, 5,1 a 9,0:1). O comentário do `index.css` dizia «pares de cor verificados para contraste» — os pares dos badges nunca tinham sido verificados.
    2. **Nome acessível duplicado.** No `ColorField`, o seletor nativo de cor tinha o **mesmo** nome acessível que o campo de texto ao lado («Cor do texto»), o que é ambíguo para quem usa leitor de ecrã. Passou a `commonTexts.colorPicker(label)` («Cor do texto: seletor visual»).
    3. **Contraste no tema escuro.** O axe num browser só mede o que aparece nos fluxos testados — e o badge `warning` (cartão perdido) não aparece em nenhum, nem o tema escuro é exercitado nos e2e. Acrescentou-se `apps/web/src/styles/tokens.test.ts` (**28 testes**), que lê os tokens do próprio `index.css` e calcula o contraste de **todos** os pares nos dois temas, incluindo a mistura a 15% dos badges. Apanhou `--destructive` no tema escuro com **4,47:1** sobre `muted` tingido: `#f87171` passou a `#fca5a5`. Corre em Node (lê um ficheiro), por isso está no `tsconfig.node.json` e fora do `tsconfig.json`.
  - CI: job **`e2e`** novo (instala o Chromium do Playwright, corre as 54 execuções, guarda o relatório HTML como artefacto quando falha). `actions/upload-artifact` fixada por hash (v7.0.2), como as outras.
  - Suíte completa: **568 testes** de componentes/unidade a passar (91 shared + 119 api + 358 web) e 54 de ponta a ponta; `typecheck`, `lint`, build e orçamento do bundle (77,2 KB gzip) sem erros.

- 2026-11-20: **Acessibilidade com axe (T-FE-26) e documentação alinhada com o código.**
  - `apps/web/src/test/axe.ts`: helper próprio sobre o axe-core (ADR-0007 rejeitou o `jest-axe`), só com as regras **WCAG 2.2 A/AA**, que falha com as violações em texto legível. O `color-contrast` fica desligado porque o jsdom não calcula cores: o contraste é verificado por cálculo em `contrast.test.ts`, bloqueado no editor de temas e medir-se-á num browser real na T-FE-27.
  - `apps/web/src/test/accessibility.test.tsx`: **22 casos** sobre 18 ecrãs e estados — autenticação, os nove ecrãs do painel, diálogo modal e confirmação (nos modos claro e escuro), 403, página pública (com o QR aberto) e página neutra, mais os estados que só aparecem com interação: formulário com erros visíveis (confirma `aria-invalid`), erro de credenciais, lista filtrada vazia e menu do telemóvel (`aria-expanded`).
  - **Defeito real apanhado e corrigido:** no dashboard, os `dt`/`dd` estavam dentro de `Card` + `CardContent`, ou seja a dois níveis de `div` dentro da `dl`. É HTML inválido e confunde leitores de ecrã (axe: `definition-list` e `dlitem`, impacto *serious*). Cada métrica passou a ser um único `div` dentro da `dl`, com as mesmas classes.
  - **Documentação corrigida** (contradizia o código): `docs/chaves-de-demonstracao.md` dizia que o projeto não tinha nenhuma chave real e listava códigos de recuperação de MFA que o ADR-0016 eliminou — passou a avisar que há segredos reais desde 2026-11-18 e a dizer onde vivem; o RF-FE-04 e o modelo de ameaças deixaram de falar em códigos de recuperação; o `docs/deploy.md` dizia que os endpoints do painel não existiam; o grafo estava com a data, as contagens de testes e o estado do backend desatualizados, listava `check-bundle-size.mjs` como «sem código» e mencionava o `placeholder-page.ts`, já apagado.
  - Suíte completa: **540 testes** a passar (91 shared + 119 api + 330 web), `pnpm check` em exit 0.

- 2026-11-20: **Reposição do MFA por um administrador (T-BE-12, ADR-0023).** Fecha a pendência que o ADR-0016 deixou aberta e a única ação do cenário 5.2 do plano de incidentes que não existia no produto.
  - **Dois âmbitos, duas permissões** (nenhum papel tem as duas): `members.resetMfa` para o company_admin (membros da sua empresa, no ecrã de Membros, com confirmação) e `companies.resetAdminMfa` para o platform_admin (administradores de empresa, **por email**, num diálogo na página de Empresas).
  - **Por email, e não por lista, de propósito** (decisão do dono): assim o platform_admin não passa a ver os nomes e emails dos membros das empresas clientes. Só o papel `company_admin` é alvo; um email desconhecido e um de outro papel dão a mesma resposta (404).
  - **Posse e isolamento:** `id` + `company_id` da sessão além da RLS (404 entre empresas) e o próprio nunca se repõe (409 `cannot_change_self`).
  - **O que faz:** apaga os fatores verificados com `auth.admin.mfa.deleteFactor`, que **o próprio Supabase usa para terminar todas as sessões ativas** — não era preciso terminá-las à parte (e a API não o permitiria). Sem fator verificado: 409 `mfa_not_enabled`, mostrado dentro do diálogo onde a ação foi pedida. Auditoria `member.mfa_reset`.
  - A `service_role` continua confinada ao `SupabaseAdminService` (+`listMfaFactors`, +`deleteMfaFactor`).
  - O `ConfirmDialog` ganhou uma prop `error` opcional (usado também em cartões e conta; os 20 testes desses ecrãs repetidos e a passar).
  - **Defeito apanhado na leitura completa do repositório, no mesmo dia:** a lista de ações de `app.audit_logs` é fechada por um `check` na base de dados (migração 0002) e não tinha `member.mfa_reset`. Em produção a reposição funcionaria **sem ficar auditada** (o `AuditService` só regista a falha no log), contra a regra 11 e contra o próprio ADR-0023. Corrigido com a **migração `0005_audit_mfa_reset.sql`**, que o dono tem de aplicar. O grafo passou a dizer que uma ação nova em `AUDIT_ACTIONS` exige sempre essa migração.
  - **Testes: 19 novos** (1 shared, 5 api, 13 web), suíte completa **518 a passar** com `pnpm check` em exit 0. **Por executar:** o caso novo em `common/isolation.integration.test.ts` precisa do `.env` e de `DB_INTEGRATION=1`, que este Mac ainda não tem.

- 2026-11-20: **Cópias de segurança em macOS e Linux (T-BE-09, ADR-0022).** A cópia deixou de depender do PC Windows.
  - `scripts/backup/backup-db.sh` e `restore-db.sh`: equivalentes aos `.ps1`, com as mesmas proteções (recusa a palavra-passe no URL, exige pg_dump ≥ 17, TLS `verify-full` contra a CA do Supabase, sem cópia em claro no disco, `.sha256`, retenção de 35 dias; o restauro recusa o projeto de produção, verifica o SHA-256 e apaga sempre a cópia decifrada). **Mesmo formato de ficheiro: uma cópia feita no Mac restaura-se no Windows e vice-versa.**
  - Acrescentado em relação ao `.ps1`: `umask 077` (cópia só legível pelo dono), deteção da falha do `pg_dump` **dentro do pipe** (`PIPESTATUS`, o erro mais fácil de deixar passar em bash), procura do `pg_dump` nos sítios habituais do Homebrew e do Postgres.app, e recusa de nomes de ficheiro repetidos.
  - `scripts/backup/test-backup-scripts.sh`: **17 testes, todos a passar**, com `pg_dump`/`pg_restore` falsos e o gpg verdadeiro (não toca na base de dados). Verificam as recusas, a cifra AES-256 real, a frase-passe errada, as permissões 600, o SHA-256, a retenção e que não sobra nenhuma cópia decifrada. `shellcheck` 0.11.0 sem avisos nos três scripts.
  - `docs/backup.md`: secção 1 com as ferramentas por sistema, comandos das duas plataformas nas secções 2, 3 e 5, e a nova secção 6 (verificar os scripts).
  - Corrigido no primeiro ensaio real do dono (duas falhas ao mesmo tempo): o gpg falhava com «Inappropriate ioctl for device» porque o `GPG_TTY` não estava definido (os scripts passam a defini-lo, e ficou também no `~/.zshrc` do Mac); com o `GPG_TTY` resolvido, o `pinentry-curses` passou a falhar com «Screen or window too small», por isso o Mac passou a usar o **`pinentry-mac`** (janela gráfica), com o Keychain desativado (`defaults write org.gpgtools.common DisableKeychain -bool yes`) para a frase-passe das cópias não ficar guardada. Além disso, uma palavra-passe errada só dava erro **depois** de o gpg pedir a frase-passe. Os scripts passam a **verificar a ligação com o `psql` antes de cifrar**, com uma mensagem que diz que a palavra-passe é a do utilizador `postgres`, não a do `app_backend`. Testes: 19 (dois novos para este caminho). `docs/backup.md` ganhou a secção 7 (problemas comuns).
  - **Primeira cópia de segurança do projeto feita pelo dono a 2026-11-20** (critério 2 da T-BE-09 cumprido): `~/nfc-backups/nfc-business-20261120-1335.dump.gpg`, 30 056 bytes. Verificado: SHA-256 igual ao do `.sha256`, permissões 600, AES-256 (cipher 9) com s2k 3 e SHA-512. O tamanho é pequeno porque a base de dados ainda só tem a conta platform_admin.
  - **Continua a faltar (dono):** (a) **copiar a cópia para fora do Mac** — enquanto estiver só no Mac não protege contra a perda da máquina; (b) o primeiro restauro num projeto Supabase de teste (critério 3 da T-BE-09).

- 2026-11-19: **Testes de isolamento entre empresas (T-BE-11). Critério de saída da fase 2 cumprido.**
  - `common/isolation.integration.test.ts`, 15 testes:
    - **RLS sozinha nas 8 tabelas por empresa:** consultas sem filtro no contexto da empresa A não veem nada de outras; `update`/`delete` sobre linhas da B afetam 0 linhas; inserir na B ou criar empresas é recusado pela RLS;
    - **membros:** mudar papel ou remover um membro da B dá 404 sem chamar o Supabase Auth;
    - **empresas:** 403 pelo papel para o company_admin;
    - **uploads:** B não envia nem consome ficheiros da A.
  - Cria duas contas temporárias no Supabase Auth (sem email) e apaga-as no fim.
  - Suíte completa com `DB_INTEGRATION=1`: **158/158** contra o Supabase real.
  - O dono configurou `RESEND_API_KEY` e `ALERT_EMAIL_TO` no Render; o primeiro envio real por email ainda não foi confirmado.

- 2026-11-19: **Plano de resposta a incidentes (T-BE-10, `docs/incident-response.md`).**
  - Conteúdo: gravidade SEV-1 a SEV-3, fases, interruptores de emergência (suspender o Render, voltar a versões anteriores, revogar chaves, `app_backend nologin`, desativar cartões) e 9 cenários. A tabela de rotação de segredos refere o efeito do `IP_HASH_SECRET` (invalida os links de cancelamento já enviados e os tokens CSRF).
  - **Registado como incidente aberto INC-0001:** a palavra-passe do `app_backend` exposta numa captura (2026-11-18), por rodar.
  - Ao verificar o plano contra o código, corrigi duas afirmações: «Bloqueado» é definitivo (só «Perdido» se reativa) e o platform_admin não remove membros (P-06).
  - **Falta (dono):** preencher os contactos e fazer a primeira simulação de mesa.

- 2026-11-19: **Cópias de segurança (T-BE-09, ADR-0022), exceção temporária à regra 11.**
  - **Contexto:** o dono decidiu ficar só com o Supabase por agora, mas o projeto está no **plano Free, que não tem cópias automáticas nem PITR** (documentação do Supabase). Na prática, não havia nenhuma cópia.
  - **Feito:**
    - `scripts/backup/backup-db.ps1`: pg_dump de `app` e `auth` → gpg AES-256, sem cópia em claro no disco, TLS verificado;
    - `scripts/backup/restore-db.ps1`: só num projeto de teste, verifica o SHA-256, exclui `auth.schema_migrations`;
    - `docs/backup.md`: preparar, copiar, teste mensal, verificação por contagens, incidente;
    - `.gitignore` recusa ficheiros de cópia.
  - **Verificado:** sintaxe e proteções. **Por verificar:** a primeira cópia e o primeiro restauro, que dependem do dono.
  - **Prazo da exceção:** antes da fase 5 e de gravar os chips definitivos (plano Pro/PITR e fornecedor para a cópia diária automática).

- 2026-11-19: **Logs JSON com `request_id` e alertas (T-BE-08, ADR-0021).**
  - Logger JSON global; `X-Request-Id` em todas as respostas; log de acesso com a rota padrão (sem tokens, query string nem IP).
  - Alertas no log (campo `alert`) e por email para `ALERT_EMAIL_TO`, no máximo 1 por tipo e chave a cada 15 min:
    - 5xx;
    - pico de envios (50 por empresa ou 200 na plataforma em 15 min, valores assumidos);
    - 429 no envio;
    - 429 na autenticação.
  - `EmailService` passou para o `CoreModule`; esbuild com `keepNames`; `.env.example` atualizado (as opcionais comentadas, porque vazias falham a validação).
  - Testes: 114 unitários na API (+9). Verificado com o `dist/server.cjs` em local: arranque e pedidos em JSON, o mesmo `request_id` no cabeçalho e no log, e o token do caminho e a query string ausentes.
  - **Falta (dono):** definir `ALERT_EMAIL_TO` no Render (requer `RESEND_API_KEY`).

- 2026-11-19: **CI de segurança (T-BE-06, ADR-0020, `docs/ci.md`).**
  - `.github/workflows/ci.yml` com cinco jobs:
    - gitleaks em todo o histórico;
    - tipos, lint, testes e builds;
    - `pnpm audit` e osv-scanner;
    - Semgrep (conjuntos públicos e 6 regras próprias em `.semgrep/`);
    - SBOM com syft.
  - Fixação e permissões: Actions fixadas por hash, binários verificados por SHA-256, Semgrep por digest, versões com 7 ou mais dias, `permissions: {}`/`contents: read`. Dependabot com `cooldown` de 7 dias. Hook `scripts/hooks/pre-commit` com o gitleaks.
  - **Corrigido nesta análise:** multer 2.4.0 → 2.5.0 (GHSA-q7qp-rjg7-q26m, **alta**, em produção via NestJS) e minimatch → 11.0.1 (GHSA-g3hv-75wg-m249, média, só em desenvolvimento), por `overrides`.
  - Endurecido: `blockExoticSubdeps` e `trustPolicy: no-downgrade`.
  - Histórico do git sem segredos reais; as 4 ocorrências eram dados fictícios, com exceção por impressão digital e `gitleaks:allow`.
  - Verificado em local, tudo sem resultados: gitleaks no histórico, `pnpm audit`, osv-scanner, Semgrep, typecheck, lint, testes (90 + 105 + 295) e builds.
  - **Primeiro run no GitHub (commit `f43ab2c`): os cinco jobs a verde.** T-BE-06 concluída.
  - **Falta:**
    - ações do dono: proteção da `main` e Auto-Deploy «After CI Checks Pass» no Render (`docs/ci.md`, secção 1);
    - T-BE-07 (ZAP e aprovação manual para produção), bloqueada sem staging.
  - Neste PC o hook de pre-commit está ativo (`core.hooksPath`): os commits precisam do gitleaks no PATH.

- 2026-11-19: O dono aplicou a migração 0004. Os testes de integração do envio de contacto (`DB_INTEGRATION=1 vitest run src/contact-sending`) passam contra o Supabase real (7/7): registo mascarado, `contact_sent`, 409 sem cartão ativo, 404 entre empresas e 429 com `scope: hour` ao 11.º envio. O canal email só falta ligar com `RESEND_API_KEY` (ação do dono).

- 2026-11-18: **Envio de contacto no backend (ADR-0019).**
  - `POST`/`GET /api/contact-shares`: posse do perfil, cartão ativo obrigatório e limites duráveis na base de dados (10/h e 50/dia por utilizador, 500/dia por empresa) com lock por utilizador.
  - Registo mascarado, `contact_sent` e auditoria.
  - Email pelo Resend: modelo fixo escapado, VCF em anexo, List-Unsubscribe; 503 sem `RESEND_API_KEY`.
  - Cancelamento `/api/public/unsubscribe` (GET confirma, POST `@SkipCsrf` com HMAC); o filtro de erros passa a devolver o `scope` e o `Retry-After`.
  - Testes: 105 unitários.
  - **Defeito apanhado pelo teste de integração:** a chave estrangeira `contact_shares.sender_user_id → app.users` impedia o envio a utilizadores não espelhados. A migração `0004_contact_shares_sender.sql` corrige-o (aplicada a 2026-11-19).
  - Nota do ambiente: o Node portátil do scratchpad foi apagado pela limpeza dos temporários do Windows; foi reposto (v24.22.2, checksum oficial verificado) e o `corepack enable` foi refeito.

- 2026-11-18: O dono aplicou a migração 0003 e configurou `SUPABASE_SERVICE_ROLE_KEY` (tipo `sb_secret_`) no `.env` e no Render. Verificado: chave válida, buckets `uploads-quarantine` (privado) e `public-images` (público), `app.uploads` com RLS. `uploads.integration.test.ts` passa contra o Supabase real: WebP de 512 px sem EXIF servido pela URL pública, consumo único, SVG recusado.

- 2026-11-18: **Uploads de imagens (ADR-0018).**
  - `POST /api/uploads/sign` e `PUT /api/uploads/:fileId`: magic bytes, 2 MB, tamanho exato, quarentena, sharp numa worker isolada (`env: {}`) e WebP sem EXIF no bucket público.
  - Os perfis (fotografia e logótipo do tema) e as empresas (logótipo) consomem o `fileId` uma única vez.
  - Migração `supabase/migrations/0003_uploads.sql` (tabela `app.uploads` com RLS e buckets `uploads-quarantine` e `public-images`), **por aplicar pelo dono**.
  - Novas dependências: `sharp` 0.35.5 (binários por plataforma no lockfile, Linux incluído) e `express` 5.2.1 direto.
  - Verificado: 100 testes unitários (EXIF removido, SVG e tipos disfarçados recusados) e a worker empacotada a processar um JPEG real sem variáveis de ambiente.

- 2026-11-18: **Convites, empresas e membros no backend real (ADR-0017: service_role isolada, decisão do dono).**
  - `SupabaseAdminService` é o único com a chave e só faz `invite`, `setRole` e `deleteUser`.
  - `POST /api/companies` cria a empresa e convida o primeiro administrador na mesma transação.
  - `GET`/`POST`/`PATCH`/`DELETE /api/members`: convite, mudança de papel e remoção; o próprio é protegido.
  - `POST /api/auth/invite/accept`: `verifyOtp` do convite, password vazada recusada, conta ativada em `app.users`.
  - Testes: 96 unitários.
  - **Falta o dono:** pôr `SUPABASE_SERVICE_ROLE_KEY` no `.env` e no Render, acrescentar o Redirect URL `/convite` e mudar o modelo do email de convite (`docs/deploy.md`, secção 5).

- 2026-11-18: **Recuperação da palavra-passe no backend real.** `POST /api/auth/recover` responde sempre 202 e tem 5/min por IP e por email; `POST /api/auth/recover/confirm` usa `verifyOtp` com o token_hash (uso único, 1 h), recusa passwords vazadas antes de consumir o token, termina todas as sessões e audita. **Falta a configuração no Supabase pelo dono** (Site URL, Redirect URL e modelo do email, ver `docs/deploy.md` secção 4). Testes: 90 unitários.

- 2026-11-18: **Sessão e conta no backend real.**
  - Sessão: `POST /api/auth/refresh` (rotação do refresh token do Supabase; a sessão já não cai aos 15 minutos), `refreshable` em `GET /api/auth/session` e logout que revoga a sessão no Supabase e regista `auth.logout`.
  - Conta (`auth/account.controller.ts`): `PATCH /api/auth/account` (nome no `user_metadata`), `POST /api/auth/password` (confirma a atual, 5 tentativas/min e recusa passwords vazadas via Have I Been Pwned por k-anonimato, `common/breached-password.ts`), `GET`/`DELETE /api/auth/sessions`.
  - Limitação conhecida: o Supabase só lista as sessões de um utilizador pela API de administração (service_role, regra 3), por isso a lista mostra só a sessão atual. «Terminar todas» revoga mesmo todas (`signOut` global).
  - Se o HIBP não responder, a verificação deixa passar e regista um aviso (os 12 caracteres mínimos continuam a aplicar-se).
  - Testes: 88 unitários.

- 2026-11-18: **Perfis no backend real** (`apps/api/src/profiles/profiles.controller.ts`):
  - lista com pesquisa e paginação; o dono de perfil só vê os seus (P-04);
  - criação com slug único entre empresas (a base de dados garante a unicidade; em conflito tenta-se um sufixo, com savepoint);
  - edição de campos, visibilidade, contactos, redes e tema (só com `themes.manage`); o dono só é atribuído pelo company_admin (P-10);
  - `activeCardToken` e `cardsCount`; auditoria;
  - a fotografia e o logótipo só podem ser removidos, até existirem os uploads.

  `profiles.integration.test.ts` verifica contra o Supabase real: slug, edição, campos privados ausentes da página pública, permissões e isolamento entre empresas.

- 2026-11-18: **Cartões no backend real** (`apps/api/src/cards/cards.controller.ts`): lista com pesquisa, filtro e paginação; criação com token de 128 bits; edição (rótulo e perfil da mesma empresa); ativar, desativar, perdido e bloquear com as transições de `CARD_TRANSITIONS` (não se ativa um cartão sem perfil e `blocked` é terminal); histórico em jsonb; auditoria. Posse por `id` e `company_id` da sessão, além da RLS. `cards.integration.test.ts` verifica contra o Supabase real, incluindo o isolamento entre empresas (404 em todas as operações). Com `DB_INTEGRATION=1`, o tempo limite dos testes passa a 60 s.

- 2026-11-18: **Primeiros endpoints do painel no backend real**, todos com o contexto RLS da sessão e as permissões partilhadas:
  - `GET /api/analytics/summary` (`analytics/analytics.service.ts`): agregação por cartão e dia civil (Africa/Maputo), visibilidade por papel, `byCompany` só para o platform_admin e 404 para um cartão de outra empresa;
  - `GET /api/audit` (`audit/audit.controller.ts`): filtros e paginação;
  - `GET`/`PATCH /api/companies[/:id]` (`companies/companies.controller.ts`). O `POST /api/companies` responde 501 `invites_unavailable`: convidar o primeiro administrador exige a API de administração do Supabase (service_role, regra 3) e **precisa de uma decisão do dono**. O logótipo fica à espera do módulo de uploads.

  Verificado contra a base de dados real (`analytics/panel.integration.test.ts`): isolamento entre empresas e totais. Com `DB_INTEGRATION=1`, os ficheiros de teste correm em série.

- 2026-11-18: **MFA TOTP no backend (ADR-0016).** Endpoints `/api/auth/mfa/{setup,confirm,verify,disable}` com a API de MFA do Supabase, sempre na sessão do utilizador e sem `service_role`. Também:
  - limites de 5 tentativas por minuto: no login por IP e por email (regra 1) e nos códigos de MFA por utilizador e por IP;
  - `AuditService` com `auth.login`, `auth.login_failed` e `auth.mfa_enabled`;
  - decisão do dono: **sem códigos de recuperação na v1**; o contrato, o frontend, a API simulada e os testes foram atualizados.

  Testes: 461 (90 shared, 295 web, 76 api). Falta verificar a configuração do MFA no site publicado com uma aplicação de autenticação real.

- 2026-11-18: **Correção de segurança da sessão (ADR-0015).** No site publicado, o login mostrava erro apesar de a password estar certa, e o painel abria com "Olá, undefined". Causa: o backend devolvia o utilizador fora do contrato e o frontend não validava a sessão.
  - Backend: sessão completa no contrato (nome, empresa, `mfaEnabled`, `mfaRequired`, `csrfToken`).
  - Backend: MFA obrigatório aplicado no servidor (`aal`, `mfaPending`, 403 `mfa_setup_required` fora das rotas `@AllowWithoutMfa`).
  - Backend: `CsrfGuard` global (X-CSRF-Token com HMAC da sessão e Origin = `PUBLIC_APP_URL`).
  - Frontend: o `loadSession` valida o utilizador e falha fechada.
  - Testes: 67 api e 296 web; bundle público 77,2 KB.
  - Consequência: os administradores sem MFA ficam limitados à configuração do MFA, cujos endpoints são a próxima tarefa.

- 2026-11-18: **T-BE-05, página pública no backend real (ADR-0014).** Acrescentados:
  - `apps/api/src/public/{public.controller,public-card.service,public.module}.ts`, com cartão e VCF por token e por slug e com `POST /api/public/events`;
  - `common/rate-limiter.ts` (60 pedidos/min por IP) e `common/ip-hash.ts` (HMAC com sal diário);
  - `trust proxy` configurável (`TRUST_PROXY_HOPS`) e as variáveis `IP_HASH_SECRET` (obrigatória em produção) e `PUBLIC_APP_URL`;
  - o gerador de vCard passou para `packages/shared/src/vcard.ts`, partilhado com a API simulada.

  Verificado contra a base de dados real: teste de integração de `public_cards` com rollback (só o cartão ativo e só os campos públicos) e pedidos HTTP ao servidor compilado (404 neutro com `noindex` e `no-store`; evento inexistente dá 204; evento fora da lista dá 422). Testes: 440 (90 shared, 295 web, 55 api) e mais 10 de integração. Análise STRIDE em `docs/requirements.md`.

- 2026-11-18: **Migração 0002** (`supabase/migrations/0002_sharing_analytics_audit.sql`), **aplicada e verificada** (pg_cron ativo):
  - corrige a 0001, restringindo as políticas ao `app_backend` (antes valiam para `PUBLIC`) e revogando o acesso de `anon` e `authenticated` ao schema `app`;
  - cria `contact_shares` (anonimização aos 90 dias via pg_cron), `email_suppressions` (hash do email), `analytics_events` (lista fechada, `ip_hash`, índice de deduplicação) e `audit_logs` (append-only, por privilégios e por trigger);
  - cria a vista `public_cards` (só cartões ativos e só campos públicos, para a página pública sem contexto).

  Mais 4 testes de integração que verificam a 0002 depois de aplicada.
- 2026-11-18: **Ligação do backend à base de dados (ADR-0013).** O dono aplicou a migração 0001 no Supabase, ativou o login do `app_backend` (sem BYPASSRLS), pôs o `DATABASE_URL` (Session pooler) no `apps/api/.env` e ativou o "Enforce SSL". Acrescentados `apps/api/src/database/database.service.ts` (pool `pg`, TLS verificado com `apps/api/certs/supabase-ca.crt`, contexto RLS por transação com `set_config(..., true)`), `DATABASE_URL` e `DATABASE_POOL_MAX` no env (o `DATABASE_URL` é obrigatório em produção), `pg-native` como externo no esbuild, `DATABASE_URL` no `render.yaml` e no `docs/deploy.md`. +9 testes unitários e 5 de integração verificados contra a base de dados real (papel `app_backend`, contexto local à transação, RLS a bloquear escritas, sem acesso ao schema `auth`).
- 2026-11-18: T-FE-28 — `apps/web/scripts/check-bundle-size.mjs` (`pnpm --filter @nfc-business/web check:bundle`): soma o JavaScript inicial do `index.html` de produção em gzip e falha acima de 100 KB. Resultado atual: 77,0 KB.
- 2026-11-18: T-FE-23 temas — `features/themes/themes-page.tsx` (escolher o perfil e editar o tema com o `ThemeEditor` existente; sem requisitos novos), `shared/i18n/panel/themes.ts`, rota `/painel/temas` ligada. Removido `app/placeholder-page.tsx` (já nenhum ecrã é provisório). 3 testes (409). **Todos os ecrãs do frontend (T-FE-05 a T-FE-25) estão feitos.**
- 2026-11-18: T-FE-25 conta — `features/account/{queries,account-page}.tsx`, `shared/i18n/panel/account.ts`, rota `/painel/conta` ligada: dados pessoais, palavra-passe, estado do MFA (ativar/desativar conforme o papel) e sessões ativas com «terminar todas». 5 testes (406 no total).
- 2026-11-13: **T-FE-24 Auditoria concluída** — `features/audit/{queries,audit-page}.tsx`, `shared/i18n/panel/audit.ts` (`auditActionLabels`, `auditTexts`), rota `/painel/auditoria` ligada (substitui o `PlaceholderPage`). Tabela paginada com filtros por ação, autor (debounce) e datas sobre `GET /api/audit`. +4 testes → 401 (82 shared + 295 web + 24 api). `typecheck` 0, `lint` 0. Grafo e requisitos atualizados.
- 2026-11-13: fundação da base de dados — `supabase/migrations/0001_foundation.sql` (schema `app`, papel `app_backend`, tabelas `companies`/`users`/`profiles`/`cards`, vista `public_profiles`, RLS por `current_setting('app.company_id')`) e `supabase/README.md`. Por aplicar e verificar no Supabase.
- 2026-11-13: login real do Supabase verificado de ponta a ponta (utilizador Arsénio Baquir = platform_admin). Backend tornado executável: empacotado com esbuild num `dist/server.cjs` (resolve o arranque e o consumo do pacote partilhado), DI explícita com `@Inject`, `CoreModule` global; a correr localmente (`/api/health` 200, `/api/auth/session` `{user:null}`). Configuração de deploy: `render.yaml` (backend), `vercel.json` (frontend, com rewrite `/api` e cabeçalhos de segurança), `docs/deploy.md` e ADR-0012.

- 2026-11-13: login BFF no backend (`POST /api/auth/login` com cookies HttpOnly, `logout`, `GET /api/auth/session`), a autenticar pelo Supabase. +4 testes (397). Falta criar o utilizador no Supabase para o login real.
- 2026-11-13: backend ligado ao Supabase Auth (ADR-0011): config por `ENV`, `.env` carregado com `process.loadEnvFile`, `SupabaseAuthService`, `SessionService` a validar o token real; `SUPABASE_URL` normalizado para a origem. Chaves do projeto do dono confirmadas por um teste de ligação (HTTP 200). +8 testes (393).

- 2026-11-13: T-FE-22 estatísticas (filtros, 4 gráficos de linha SVG, tabela por cartão, exportação CSV protegida), 13 testes (385). Skill `dataviz` aplicado.
- 2026-11-13: T-FE-21 dashboard (totais dos últimos 30 dias e atalhos por papel) e `features/analytics/queries.ts`, 4 testes (372).
- 2026-11-13: T-FE-20 membros (lista, convidar, mudar papel, remover com confirmação; o próprio protegido), 6 testes (368).
- 2026-11-13: T-FE-19 empresas (lista, criar com convite do administrador, editar, marca e logótipo), 5 testes; `uploadImage` movido para `shared/lib/upload.ts`. +5 testes (362).
- 2026-11-13: `ZodValidationPipe` no backend, a validar com os schemas Zod partilhados de `@nfc-business/shared` (422 `validation_failed`); confirma que o backend consome o contrato partilhado. +2 testes (357).
- 2026-11-13: início do backend `apps/api` (NestJS 11, fase 1 fundação): segurança, guard global negar-por-defeito, filtro de erros do contrato, validação do ambiente e health público, com 10 testes. ADR-0010; requisitos e grafo atualizados. Dependências do NestJS adicionadas ao lockfile.
- 2026-11-13: T-FE-11 (envio do dono na página pública) **concluída**. `features/contact-sending/public-send-panel.tsx` (lazy, providers próprios) e o botão do dono em `features/public-card/public-card-page.tsx`. +3 testes (345 no total); build confirmado: a página pública mantém-se em ~79 KB gzip e o formulário de envio é um chunk separado. Grafo atualizado.
- 2026-11-13: T-FE-17/18 (envio de contacto) **concluída**. `features/contact-sending/*` (queries, `SendContactForm` reutilizável, `ContactHistory`, página) e `shared/i18n/panel/contact.ts`; rota `/painel/enviar-contacto` ligada. +4 testes (342 no total); build de produção confirmado (página pública 78,9 KB gzip). Grafo atualizado.
- 2026-11-13: T-FE-14/15/16 (perfis) **concluída**. Acrescentados `features/profiles/{profile-create-dialog,profiles-page,theme-editor,profile-editor-page}.tsx` e os testes de `image-validation`, `sortable-list`, `photo-crop-dialog`, `theme-editor`, `profiles-page` e `profile-editor-page`; rotas `/painel/perfis` e `/painel/perfis/:id` ligadas. +25 testes (338 no total); build de produção confirmado (página pública 78 KB gzip). Grafo e requisitos atualizados.
- 2026-11-13: T-FE-14/15/16 (perfis) — checkpoint WIP (ainda **não concluída**). Escritos os blocos base, todos a passar no `typecheck` e no `lint`, sem afetar os 313 testes existentes (nenhum ficheiro anterior foi alterado): textos (`shared/i18n/panel/profiles.ts`), componentes base (`shared/components/ui/{switch,textarea,color-field}.tsx`), validação de imagem no cliente (`shared/lib/image-validation.ts`), fluxo de upload (`features/profiles/upload.ts`), queries (`features/profiles/queries.ts`), lista reordenável (`features/profiles/sortable-list.tsx`), recorte de foto (`features/profiles/photo-crop-dialog.tsx`) e campo de foto (`features/profiles/photo-field.tsx`). Falta o resto (ver registo de continuidade).
- 2026-11-12: cliente da API e testes; textos centralizados (`shared/i18n`); início da API simulada; primeiro commit no GitHub.
- 2026-11-12: handlers de autenticação e conta da API simulada (sessão, login, MFA, recuperação, convite, conta, sessões) com 34 testes; `endCurrentSession` no domínio; helper `handlers/testing.ts` para os testes dos handlers.
- 2026-11-12: handlers de uploads (URL assinado, magic bytes, `consumeUpload`), empresas e membros com 32 testes; `inviteUser` e `emailTaken` no domínio; `uploadImage` no helper de testes.
- 2026-11-12: handlers de cartões (lista com pesquisa, filtro e paginação; criar; editar; ativar, desativar, perdido e bloquear; histórico) com 18 testes.
- 2026-11-12: handlers de perfis (lista com pesquisa e posse, criação com endereço amigável único, edição de campos, contactos, redes sociais, visibilidade, dono, fotografia e tema com logótipo) com 18 testes.
- 2026-11-12: handlers de envio de contacto (registo com destinatário mascarado, limites por hora e por dia, evento `contactsSent`, auditoria, histórico com posse) com 12 testes; `bumpCounter` e `counterKey` no domínio.
- 2026-11-12: handlers de estatísticas (série diária determinística mais eventos registados, por cartão e por empresa, com posse e filtros) e de auditoria (filtros por ação, autor e datas; isolamento por empresa) com 15 testes.
- 2026-11-12: handlers públicos (cartão por token e por endereço amigável, VCF, eventos com deduplicação) e gerador de vCard 4.0 com escape e dobragem de linhas, com 18 testes.
- 2026-11-12: `handlers/index.ts` junta todos os handlers e responde 404 `not_found` a qualquer outro `/api/*`, com 3 testes (inclui a verificação de que não há método e caminho repetidos).
- 2026-11-12: documentação da T-FE-04: ADR-0009 (estratégia de testes e API simulada), `docs/codebase-graph.md`, pressupostos P-09 a P-11 e estados das tarefas em `docs/requirements.md`, complementos aos ADR-0004 (códigos de erro) e ADR-0005 (renovação, `refreshable`, CSRF).
- 2026-11-12: `mocks/server.ts` ligado em `src/test/setup.ts` (todos os testes correm sobre a API simulada completa; `useMockServer` passou a acrescentar rotas ao servidor global antes de cada teste), `mocks/browser.ts` (`startMockApi`) e `mocks/vcf-download.ts` com 5 testes.
- 2026-11-12: T-FE-12/13 — cartões. Componentes base de listas/detalhe (`dialog` acessível sem Radix + `use-scroll-lock`, `confirm-dialog`, `page-header`, `badge`, `empty-state`, `error-state`, `table`, `pagination`, `select`); `features/cards` (queries, lista, criação, detalhe, badge de estado, descarga de QR); `shared/lib/{qr,download}`; hooks `use-debounced-value` e `use-document-title`; marca «Opcional» agora desligável (`hideOptional`) para filtros. 8 testes.
- 2026-11-12: T-FE-10 — página pública. `main.tsx` ramifica por caminho e importa estaticamente `features/public-card/mount` (import relativo); `public-card-page` (fetch + estados carregar/indisponível/pronto), `parse-public-card` (guarda de tipo sem Zod + saneamento de cores), `public-events` (lista fechada) e `public-qr` (uqr por `import()`). Chunk inicial 78 KB gzip. 4 testes.
- 2026-11-12: T-FE-06 (completa) — configuração de MFA (QR local `uqr` em SVG via `shared/components/ui/qr-code.tsx`, chave manual e códigos de recuperação mostrados uma vez), recuperação e definição de palavra-passe (token lido do URL com `useUrlToken` e retirado do endereço) e aceitar convite. Schemas de formulário (`features/auth/schemas.ts`) com confirmação de palavra-passe. Mais 13 testes.
- 2026-11-12: T-FE-06 (parcial) — login e verificação MFA. Componentes de formulário (`input`, `label`, `text-field`, `password-field`, `card`, `alert`), textos de autenticação, `AuthLayout`, `LoginPage` e `MfaVerifyPage` (TOTP e código de recuperação) sobre a API simulada, com `apiParsed` a validar as respostas. Rótulos marcam o campo opcional (não o obrigatório). 6 testes.
- 2026-11-12: T-FE-05 — estrutura do painel. Preferência e store de tema, textos do painel (`shared/i18n/panel`), componentes base (`shared/components/ui`: button, spinner, skeleton, toaster + toast-store), sessão e aviso de expiração (`app/session.ts`, `app/session-events.ts`), cliente do TanStack Query, providers, guards, páginas de erro, casca com menu por papel e seletor de tema, rotas, router, `app/entry.tsx` e `main.tsx`. 13 testes (casca, páginas de erro, tema, expiração) e build de produção verificado (`main.tsx` 1,2 KB gzip; painel 130 KB gzip à parte; API simulada fora do build).

## Estado dos testes

Verificado a 2026-12-10; as linhas que não dizem a data são de verificações anteriores e não foram
repetidas desde então (o gitleaks em contentor e os e2e).
- `pnpm typecheck`: sem erros (2026-12-16, 3 pacotes).
- `pnpm lint`: sem erros nem avisos (2026-12-16). **É na raiz**, não `pnpm -r lint`: o `packages/shared` não tem esse script e o recursivo falha logo ali.
- `pnpm -r test`: **972 testes a passar** (165 em `packages/shared`, 469 em `apps/web`, 338 em `apps/api`; mais 46 de integração ignorados sem `DB_INTEGRATION=1`). Verificado a 2026-12-29. Os 19 mais recentes são da T-BE-41 (6 do controlador de membros, incluindo o quarto reenvio da mesma hora a dar 429 antes de se falar com o Supabase; 6 do serviço do caminho do operador; 4 do painel; 3 da API simulada, que fixam que o link antigo deixa de servir). Os 13 anteriores são da T-BE-38, e são os únicos do projeto que **abrem um ficheiro binário para o ler**: descomprimem os fluxos do PDF e decodificam o texto hexadecimal dos arrays `TJ` do `pdfkit`, o que permite afirmar o que lá está escrito (referência, valor, cliente, emitente, o aviso do rodapé) e não apenas que saiu um ficheiro. Entre eles, um que fixa que uma marcação no nome do cliente é desenhada como texto e não interpretada. Os 14 anteriores são da T-BE-33: 12 do `client-ip` (o pedido com o segredo, sem ele, com outro, com prefixo, repetido e vazio; e os três IPs forjados a caírem todos no mesmo cesto) e 2 da validação do `EDGE_SHARED_SECRET`. Antes deles, 3 do `hostnameOf` e da origem `http` no `sameHost`. Os 130 anteriores são das T-BE-29 a T-BE-32: 10 do `sameHost` e do modo do cartão no contrato, 4 do ecrã intermédio do redirecionamento e 4 do destino na página do cartão (T-BE-29); 11 do contrato do formulário público, 5 do controlador, 5 do formulário e 6 da página dos contactos recebidos (T-BE-30); 8 do contrato, 12 do controlador e do serviço de DNS — com o `node:dns` substituído — e 7 da página dos domínios (T-BE-31); 12 dos conversores da faturação (incluindo o `bigint` que o driver entrega como texto), 12 do contrato e 8 da página de faturação (T-BE-32); mais 20 de permissões e validadores partilhados. Três fixtures tiveram de crescer com os contratos (o cartão com `mode`, a resposta pública com `leadForm`, as estatísticas com `leads`) e o `src/test/setup.ts` passou a limpar o store de avisos entre testes — sem isso, um aviso de um teste aparecia no seguinte e os `findByText` encontravam dois. Antes deles, 2 da T-BE-28 (os endereços antigos de `/painel/empresas` a reencaminharem). Antes deles, 62 das T-BE-26 e T-BE-27, 24 da T-BE-25, 10 da T-BE-24 e 19 do módulo `diagnostics`.
- `scripts/test-migrations.sh`: **185 verificações a passar** contra um cluster PostgreSQL 17 temporário (2026-12-16; eram 130 antes das T-BE-29 a T-BE-32). As quatro secções novas (16 a 19) somam 49: o cartão antigo em modo perfil com o token intacto, o estado incoerente recusado pela base de dados, o formulário público ligado só com o serviço contratado, a vista dos domínios a esconder o que não está verificado, a moeda fixa e o cliente com faturas que não se apaga. A secção 3 (idempotência) passou a largar as vistas públicas antes da segunda passagem: `create or replace view` **não pode retirar colunas**, e as vistas cresceram com a 0014 e a 0015 — é a mesma «armadilha da ordem» da lista de ações do `audit_logs`.
- `scripts/docker-local.sh`: **11 verificações a passar** e o stack completo de pé (2026-12-10). `scripts/docker-verificar.sh`: **288 afirmações a passar, 0 falhas** contra o stack recriado com as 17 migrações (2026-12-16; 251 funcionais escritas mais 31 pela base de dados, algumas dentro de ciclos). Foi a **primeira execução das secções 13 a 16** (T-BE-29 a T-BE-32) e deu 3 falhas, todas corrigidas antes deste registo: (1) um cartão a apontar para a nossa própria origem devolvia 422 em vez de 409 e (2) o domínio da própria plataforma era aceite como domínio de cliente (201 em vez de 404) — a mesma causa nas duas, `parseHttpsUrl(PUBLIC_APP_URL)` devolve `null` quando a origem é `http`, como é em local, e as duas defesas estavam **desligadas em silêncio**; passaram a usar o novo `hostnameOf`; (3) «nem regista pagamentos a si própria» dizia PASSOU sem provar nada, porque o `insert ... select from app.invoices` corria no contexto do cliente, que não via fatura nenhuma, e inserir zero linhas não viola política nenhuma — uma experiência controlada confirmou que a política está certa (`new row violates row-level security policy for table "payments"`), e a afirmação passou a criar a fatura antes. Antes desta execução: 171 funcionais mais 24 pela base de dados (2026-12-15), 127 mais cedo no mesmo dia, 108 a 2026-12-14 e 97 a 2026-12-10). **Estava a falhar no primeiro login desde a migração 0007** e ninguém o sabia — ver T-BE-23; voltou a correr de ponta a ponta depois da correção. Inclui 4 verificações novas do `GET /api/diagnostics/forwarding`: 403 ao `company_editor`, 200 ao `platform_admin`, a cadeia devolvida sem filtragem, e uma cadeia forjada que não é tomada como IP do cliente.
- gitleaks 8.30.1 (em contentor): 8 ocorrências, **todas em ficheiros ignorados pelo Git** (`.docker/env` e `apps/web/dist/`); zero no que seria commitado.
- `pnpm --filter @nfc-business/web test:e2e`: **54 execuções a passar** (27 testes × `desktop` e `mobile-360`), contra o build com a CSP de produção.
- Builds: web com o orçamento do bundle (página pública ~77 KB gzip, abaixo de 100 KB) e api (`dist/server.cjs`, que arranca e responde em JSON).
- `scripts/check-production.sh` contra produção (**2026-12-17, depois de as migrações 0010 a 0017 serem aplicadas: 26 das 26 a passar**; também 26/26 a 2026-12-10). Com `--rate-limits`: **3 falhas**, que são o defeito aberto da T-BE-22 e não ruído do teste — pelo frontend passam 250 de 250 pedidos sem um 429, e direto à API passam 224.
- CI no GitHub (**PR #17**, 2026-12-09): **8 de 10 verificações verdes à primeira**, com o `images`, o `e2e` e o passo de integração do job «Base de dados» a correrem fora deste Mac pela primeira vez — e a passarem. As duas que falharam (`Vulnerabilidades em dependências`, `Semgrep`) estão corrigidas; ver «Alterações recentes».
- A instabilidade sob carga dos `findBy*` está resolvida (`asyncUtilTimeout` de 5 s em `src/test/setup.ts`); três execuções seguidas do `pnpm test` da raiz, verdes.
- `scripts/test-migrations.sh`: **130 verificações a passar** sobre **13 migrações** (aplicadas duas vezes num PostgreSQL 17 limpo, regra 3; inclui os sete cenários do espelho da 0006, os 14 privilégios da 0008, as 8 do `status` da 0009, as 12 do `kind` da 0010, as 16 dos serviços da 0011, as 22 do inventário da 0012 e as 22 do acesso delegado da 0013, com mutação de controlo em cada bloco novo). Verificado a 2026-12-15. A secção 12 apanhou uma armadilha real: reaplicar sozinha uma migração anterior **remove da lista fechada do `audit_logs` as ações das posteriores**, porque cada uma reescreve a lista inteira — fica verificado nos dois sentidos.
- `scripts/test-integration.sh`: **45 dos 46 testes de integração a passar** contra um PostgreSQL 17 temporário local, com a aplicação ligada como `app_backend` — RLS, isolamento entre empresas (oito tabelas, membros, empresas, uploads), cartões, perfis, envio de contacto, painel e a máquina de estados dos uploads. Sem `.env` e sem segredos; corre também no job «Base de dados» do CI.
- **Medido outra vez a 2026-12-14 neste Mac, e o número acima não se reproduz: 29 passam, 16 ficam por correr e 1 falha.** Não é regressão — confirmado por `git stash`: o mesmo resultado sem nenhuma alteração desta sessão. É o ambiente: o `apps/api/.env` deste Mac não tem credenciais utilizáveis do Supabase (verificado só pela estrutura — tem as 11 chaves —, nunca pelos valores). Dois efeitos: o `isolation.integration.test.ts` inteiro (16 casos) não chega a correr, porque o `testAccounts()` tenta criar as contas no Supabase Auth e recebe `invalid JWT: token contains an invalid number of segments`; e o 2.º bloco de `uploads.integration.test.ts` **falha** em vez de ser ignorado, porque o driver local responde «o Storage não faz parte do stack local». Para repor os 45: preencher o `apps/api/.env` com os valores do Supabase (ponto 2 das ações do dono). O isolamento entre empresas continua coberto pela API no `docker-verificar.sh`, que o exercita contra o stack real.
- O **46.º** é a ida e volta por HTTPS ao Supabase Storage (2.º bloco de `uploads.integration.test.ts`): continua ignorado neste Mac, porque o `apps/api/.env` está vazio. A última execução contra o Supabase real foi no PC do trabalho a 2026-11-19 (158 asserções), antes da reposição do MFA.

## Registo de continuidade

### Retomar aqui (sessão de 2026-12-30)

**Última tarefa: T-BE-42 (a imagem do backend não arrancava).** O commit da T-BE-41 foi enviado para o
`main` (`9b9b016..97112be`) e o CI da corrida 52696791292 reprovou em dois trabalhos:

- **«Imagens Docker»**, com `Cannot find module 'pdfkit'` — defeito real, da T-BE-38, **corrigido nesta
  sessão** (`docker/api.Dockerfile` passa a usar `pnpm deploy`; ver «Alterações recentes» de 2026-12-30).
  Verificado neste Mac: imagem construída, `/api/health` a devolver `{"status":"ok"}` dentro do
  contentor e um PDF gerado lá dentro com o logótipo.
- **«Vulnerabilidades em dependências»**, pelo `minimatch` — **por corrigir até 2027-01-01**, travado
  pelo nosso próprio atraso mínimo de 7 dias. Está explicado em «Problemas conhecidos»; é decisão do
  dono esperar ou aprovar a exceção.

**Ficheiros desta sessão:** `docker/api.Dockerfile`, `docs/adr/0029-stack-local-em-docker.md`,
`docs/requirements.md` (linha T-BE-42) e este ficheiro.

**O que falta, por ordem:**

1. Enviar o commit da T-BE-42 e confirmar que o CI fica verde nos «Imagens Docker» (o `pnpm audit`
   continuará vermelho até 2027-01-01, por desenho).
2. **Dono, antes de reenviar qualquer convite:** Supabase → Authentication → URL Configuration, com
   Site URL `https://nfcproject-zeta.vercel.app` e Redirect URLs `https://nfcproject-zeta.vercel.app/**`.
   O reenvio manda o mesmo link que esta configuração produz; não o corrige.
3. **Dono:** colar os modelos de `docs/supabase-emails.md` em Authentication → Email Templates.
4. **Dono:** Render → nfc-business-api → Manual Deploy → Deploy latest commit. Sem isso o botão
   «Reenviar convite» aparece no painel e o endpoint ainda não existe no servidor.
5. Correr a verificação funcional do stack local (`scripts/docker-local.sh --recriar` e depois
   `scripts/docker-verificar.sh`): continua a ser o que fecha a T-BE-38 (7 afirmações), a T-BE-40
   (3 critérios) e a T-BE-41 (16 afirmações da secção 17 e a do `metadata` pela base de dados).
6. **Dono:** preencher `apps/api/src/billing/emitter.ts` (NUIT, morada, telefone, email, M-Pesa/e-Mola/
   banco) e comprar o domínio, que continua a destrancar o Resend, o SPF/DKIM/DMARC e o primeiro chip.

### Sessão anterior (2026-12-29)

**Última tarefa: T-BE-38 (aviso de pagamento em PDF, ADR-0042)**, pedida pelo dono —
«deve permitir o download das facturas no formato PDF com a nossa logo da Datatech». Na mesma sessão,
e antes dela: a avaria de produção do próprio dia (ver «Problemas conhecidos»), a T-BE-37
(manter o backend acordado), a T-BE-39 (o convite que aterrava em `localhost`) e a T-BE-40
(o stack local que só arrancava à primeira).

**Estado exato: tudo escrito, nada por verificar no stack real.** O que está feito e provado:

- `pnpm typecheck` e `pnpm lint` limpos; `pnpm -r test` com **953 a passar** (eram 940), dos quais 13 novos
  do PDF.
- O PDF foi **desenhado e visto duas vezes** com uma fatura de exemplo. A segunda correção foi de
  desenho: o bloco «PARA» colidia com a linha da referência.
- `pnpm --filter @nfc-business/api build` deixa o logótipo em `dist/assets/datatech-logo.png`.

**Nesta sessão entrou ainda a T-BE-41 (reenvio de convites, ADR-0043)**, pedida logo a seguir: 19 testes
novos a passar, e as 16 afirmações funcionais da secção 17 do `verificar.mjs` por correr, pelo mesmo motivo
que as do PDF.

**O que falta, e é por esta ordem:**

1. **Correr a verificação funcional** (`scripts/docker-local.sh --recriar` e depois
   `scripts/docker-verificar.sh`), que prova os critérios 6 e 7 da T-BE-38 — as 7 afirmações novas do
   `GET /api/invoices/:id/pdf` —, a secção 17 inteira (T-BE-41) e, de caminho, os 3 critérios da T-BE-40. **O `--recriar` é obrigatório
   desta vez**: a base local é anterior ao registo de migrações e o serviço `migrate` pára de propósito a
   pedi-lo. Apaga só dados locais de teste.
2. **O dono preencher `apps/api/src/billing/emitter.ts`**: NUIT, morada, telefone, email e dados de
   pagamento. As linhas estão marcadas «POR PREENCHER» e o documento sai sem elas.
3. **O dono corrigir o Supabase** (T-BE-39), que é o que o incomodou: **Site URL** =
   `https://nfcproject-zeta.vercel.app` e **Redirect URLs** = `https://nfcproject-zeta.vercel.app/**`,
   e colar os modelos de email de `docs/supabase-emails.md`. Sem o primeiro, **todos os convites continuam
   a aterrar em `localhost`** — é uma definição do painel, não código nosso.

**Erros conhecidos nesta sessão, para não serem procurados outra vez:**

- O `docker-local.sh` sem `--recriar` **não serve** enquanto a base local for a antiga: o `migrate` sai
  com código 2 e a mensagem diz exatamente o que fazer.
- O `scripts/lib/postgres-temporario.sh` **perdeu o bit de execução** (755 → 644) quando foi reescrito a
  2026-12-29; é cosmético (os scripts chamam-no por `source`) e o push de reposição foi recusado.

### Sessão anterior (2026-12-16, segunda parte)

**Última tarefa: T-BE-32 (faturação e pagamentos, ADR-0040).** Na mesma sessão, e antes dela, **T-BE-29
(modo de redirecionamento do cartão, ADR-0037), T-BE-30 (captação de contactos na página pública,
ADR-0038) e T-BE-31 (domínio próprio por cliente, ADR-0039)** — as quatro funcionalidades da evolução para
plataforma empresarial que ainda estavam por fazer. Foram feitas de seguida, a pedido expresso do dono
(«fazer tudo e depois testar tudo passo a passo»), e por isso os testes correram **todos no fim** e não
tarefa a tarefa.

**A restrição que mandou em tudo**: não alterar os endereços NFC existentes nem obrigar ninguém a
reprogramar cartões em circulação. É ela que explica as duas decisões mais importantes:

- **O redirecionamento muda o que a plataforma responde, não o que está gravado** (T-BE-29). O chip
  continua a apontar para `<origem>/c/<token>`; o que muda é a resposta. O destino tem de estar num
  domínio que o operador aprovou (`app.redirect_domains`), a própria origem da plataforma é recusada, e a
  plataforma **não responde com um 302**: mostra quem é o cartão e para onde vai, e deixa o visitante ficar
  no cartão. O perfil é sempre o destino de reserva — garantido nos dois sentidos (a base de dados recusa
  `mode = 'redirect'` sem destino; a vista pública despromove um destino que já não passe na validação).
- **O domínio próprio é uma porta adicional, não um endereço novo** (T-BE-31). `cartao.exemplo.co.mz` serve
  a mesma página do mesmo perfil, e a posse prova-se com um registo TXT. Era a única forma de atender o
  pedido sem contrariar o ADR-0026. O «mini-site» é a página pública e nada mais: não há construtor de
  páginas nem HTML de terceiros, que mexeria com a regra 7 e com a CSP.

**As outras duas decisões:**

- **A captação de contactos é a única escrita que um visitante sem sessão faz numa tabela de cliente**
  (T-BE-30), e o caminho é apertado por isso: o alvo é o cartão (a organização resolve-se no servidor), a
  mensagem não aceita links nem HTML, há campo-armadilha, limite por IP e por cartão, e a resposta é
  **sempre 204** — um formulário público que distingue casos é um enumerador de cartões. O formulário só
  aparece com o serviço contratado **e** o interruptor do perfil ligado, e as duas condições são cruzadas
  dentro da vista `app.public_profiles`, não no código.
- **A faturação regista, não cobra** (T-BE-32). Nem o M-Pesa nem o e-Mola têm interface pública que se
  possa assumir sem contrato, e inventar um adaptador seria inventar uma dependência. O que existe é o
  registo do que foi faturado e do que foi pago, com método e referência da transação; quando houver
  contrato, um adaptador cria o mesmo registo. O estado `paid` vem da **soma dos pagamentos**, não de um
  botão. E **uma fatura por pagar não corta serviço nenhum**: quem lê um cartão não tem contrato com a
  plataforma, e o chip está gravado.

**Estado exato.** `main` em `6baecaf`, **com push feito**: os 12 commits que estavam por empurrar mais os
quatro desta série, um por tarefa (`aeadbd4` T-BE-29, `fd09397` T-BE-30, `078f9c4` T-BE-31, `6baecaf`
T-BE-32). A série foi construída em quatro estados verificados um a um — typecheck, lint e testes em cada um
(832, 861, 888 e 923 testes) —, e a árvore do último commit é bit a bit igual ao trabalho verificado.
Como as quatro tarefas tocam os mesmos ficheiros transversais (permissões, constantes, `endpoints.ts`, menu,
base de dados simulada, scripts), a divisão obrigou a separar esses ficheiros linha a linha; a documentação
que descreve as quatro em conjunto está toda no último commit, e isso está dito no corpo do primeiro. Testes: 185 no `test-migrations.sh` sobre **17 migrações**, typecheck e
lint limpos.

Depois do push, o Docker arrancou e o verificador funcional **correu de ponta a ponta pela primeira vez com
as secções 13 a 16**: `scripts/docker-local.sh --recriar` subiu o stack com as 17 migrações e
`scripts/docker-verificar.sh` deu 3 falhas. As três estão corrigidas e a verificação está
agora em **288 OK, 0 falhas**, com **926 testes unitários**. As correções, que são código de produção e não
do verificador:

1. `hostnameOf` novo em `packages/shared/src/validators.ts` — o host de uma origem **seja qual for o
   esquema**. `sameHost` (cartões, T-BE-29) e `ownHost` (domínios, T-BE-31) liam a nossa própria origem com
   `parseHttpsUrl`, que devolve `null` quando a origem é `http`. Em local a origem é
   `http://127.0.0.1:8080`, por isso as duas defesas — um cartão não aponta para a plataforma, e o domínio
   da plataforma não se regista como domínio de cliente — estavam **desligadas sem erro nenhum**. Qualquer
   ambiente servido por http tinha o mesmo buraco. Dois testes novos fixam isto.
2. A afirmação «nem regista pagamentos a si própria» **passava sem provar nada**: o
   `insert into app.payments ... select from app.invoices` corria no contexto do cliente, que não via fatura
   nenhuma, e inserir zero linhas não viola política nenhuma. Uma experiência controlada (fatura criada como
   `postgres`, `insert` no contexto do cliente) devolveu `new row violates row-level security policy for
   table "payments"` — **a política está certa, a verificação é que era frouxa**. Agora a fatura é criada
   antes e apagada depois, como já fazia o bloco do `app.leads`.
3. A secção 13 do `verificar.mjs` aprova de propósito o host da plataforma como domínio de destino e afirma
   o 409 com `redirect_loop`; a 15 passou a afirmar também o código `domain_not_allowed`.

**Documentação em dia.** Nesta sessão ficaram escritos os ADR-0037 a ADR-0040, as quatro linhas novas de
`docs/requirements.md` (com os critérios de cada tarefa e o que deles está verificado), o
`docs/codebase-graph.md` (pacote partilhado, handlers, funcionalidades, controladores, endpoints, tabelas,
migrações 0014 a 0017 e três regras novas na secção «Testes a repetir») e a **secção 8 nova do
`docs/deploy.md`**, com os cinco passos do domínio próprio — incluindo o único que a plataforma não pode dar
sozinha, acrescentar o domínio ao projeto do alojamento. Corrigiu-se também uma consequência do ADR-0039 que
já não era verdade (dizia que a resolução do domínio ficava em `sessionStorage`).

**Cinco coisas desta sessão que vale a pena lembrar:**
1. **O store de avisos sobrevivia entre testes.** É um store ao nível do módulo com 6 s de desaparecimento
   automático, e nada o limpava entre testes: um aviso de um teste aparecia no seguinte e os `findByText`
   encontravam dois elementos — o que a Testing Library transforma num *timeout*, não num erro claro.
   Resolvido com `resetToasts()` no `src/test/setup.ts`. Custou meia hora a diagnosticar porque a falha
   parecia lentidão.
2. **`create or replace view` não pode retirar colunas.** A secção 3 do `test-migrations.sh` (reaplicar
   tudo) falhava na 0001, porque a vista já tinha as colunas que a 0014 e a 0015 lhe acrescentaram. É a
   mesma «armadilha da ordem» da lista de ações do `audit_logs`, agora nas vistas.
3. **`gen_random_bytes` é do pgcrypto**, que o cluster de teste não tem. O segredo da verificação de
   domínio passou a vir de `gen_random_uuid()`, como os ids desta base de dados — mesma aleatoriedade, sem
   depender de uma extensão.
4. **O formulário do cliente novo deixou de marcar tudo.** `DEFAULT_SERVICES` (os cinco serviços base)
   separa o que um cliente novo traz marcado do catálogo inteiro: `leads` e `custom_domain` são serviços
   acrescentados e ninguém os ganha sem os pedir — é o mesmo critério do `default_contracted` das
   migrações 0015 e 0016.
5. **Duas regras do lint apanharam código que eu tinha escrito mal**: um `setState` dentro de um efeito
   (o domínio do destino é um cálculo puro e passou a ser feito na renderização) e o uso de
   `sessionStorage` para guardar a resolução do domínio — que é estado da aplicação no armazenamento do
   browser (regra 1). O cache passou a ser o do próprio browser, que a resposta já traz
   (`Cache-Control: public, max-age=60`) e que expira sozinho quando o domínio muda de dono.

**O que falta, por ordem — os primeiros são todos do dono:**
1. ~~Correr o verificador funcional com o Docker a correr~~ — **feito a 2026-12-16**:
   `scripts/docker-local.sh --recriar` e `scripts/docker-verificar.sh`, agora em **288 OK, 0 falhas**.
   Apanhou duas defesas desligadas em silêncio e uma afirmação frouxa; ver «Estado exato».
2. ~~Push dos commits locais~~ — **feito a 2026-12-16** (16 commits, `a20700e..6baecaf`). O pull request
   continua a ser do dono: o `gh` não está instalado neste Mac.
3. ~~Aplicar `supabase/aplicar-pendentes.sql` em produção~~ — **feito pelo dono a 2026-12-17**, e fechou a
   avaria da página pública. As migrações 0001 e 0005 a 0017 estão aplicadas em produção, e o
   `scripts/check-production.sh` confirmou **26 de 26, zero falhas** (antes falhavam 4).
4. ~~Iniciar sessão em produção e confirmar que entra~~ — **feito a 2026-12-17, entrou**. Fecha o risco da
   fase B do ADR-0027 (T-BE-20): o papel e a empresa da sessão vêm agora de `app.users` e o login funciona.
   O painel mostra os menus novos (Redirecionamentos, Acessos, Domínios, Faturação) e a página de Domínios
   carrega com estado vazio em vez de erro — as T-BE-29 a T-BE-32 estão vivas em produção.
5. ~~Medir a cadeia de proxies e fechar a T-BE-22~~ — **feito a 2026-12-17**: medido 4, posto no painel do
   Render e no `render.yaml`, deploy manual feito, e `check-production.sh --rate-limits` em **30 de 30**.
   Fechou também a T-BE-05.
6. **As regras de ordem das migrações**, que valem para o ponto 3 e para qualquer migração futura: aplicar uma migração anterior depois de
   uma posterior tira as ações da posterior da lista fechada do `audit_logs` e pode reverter as vistas
   públicas; a **0011 tem de estar aplicada antes do deploy do código da T-BE-25**; e cada uma das 0012 a
   0017 antes do deploy do código da tarefa correspondente — sem as tabelas, os endpoints novos respondem
   com erro. **Esta última regra foi violada hoje**, e o resultado está em «Problemas conhecidos»: a página
   pública inteira a responder 500. A 0013 é a única que muda comportamento ao ser aplicada. As 0015 e 0016 criam serviços **não
   contratados**: depois de aplicadas, nenhum cliente ganha nada até o operador contratar o serviço no
   formulário do cliente.
7. **Acrescentar cada domínio próprio ao projeto do alojamento** (Vercel ou Cloudflare Pages) e emitir o
   certificado, à medida que forem registados. A plataforma não pode fazer este passo sozinha; está
   documentado no `docs/deploy.md`.
8. **Confirmar o interruptor do deploy automático no painel do Render** (Settings → Build & Deploy →
   Auto-Deploy → Off), porque a alteração ao `render.yaml` **é inerte** — está provado: o `autoDeploy: false`
   está no ficheiro desde 2026-12-10 e o push de 2026-12-16 foi deployado na mesma. Enquanto este
   interruptor estiver ligado, qualquer push pode repetir a avaria.
9. Resto das pendências do dono, inalteradas: cópia de segurança fora do Mac e primeiro teste de restauro
   (critério 3 da T-BE-09), contactos e simulação do plano de incidentes (T-BE-10), proteger o `main` no
   GitHub, alertas do Dependabot, «After CI Checks Pass» no Render, e os modelos de email e Redirect URLs
   no Supabase Auth.

**O que ficou por fazer dentro destas quatro tarefas** (registado aqui para não se perder):
- **Verificação periódica dos domínios próprios**: um domínio verificado que deixe de apontar para o
  alojamento continua `verified` na base de dados. Não há reverificação automática.
- **Avisos de vencimento e relatório de dívida por cliente**: a faturação regista, mas não avisa ninguém.
- **Série fiscal**: a referência `FT-<ano>-<6 hex>` é deliberadamente não sequencial e **não** é uma série
  fiscal. Se tiver de o ser em Moçambique, é um ADR novo e provavelmente software certificado.
- **Envio de SMS pelo servidor** e o resto do que já estava pendente, sem alterações.

**Como verificar em local**: `bash scripts/test-migrations.sh` (185 verificações, 17 migrações);
`pnpm -r test` (926); `pnpm typecheck` e `pnpm lint` (o lint é na raiz, **não** `pnpm -r lint`: o
`packages/shared` não tem esse script). Com Docker: `bash scripts/docker-local.sh --recriar` e
`bash scripts/docker-verificar.sh` (288 OK). Contra produção: `bash scripts/check-production.sh` (26 OK) e
`--rate-limits` (3 falhas conhecidas até a T-BE-22 fechar).

---

### Sessão anterior (2026-12-15, segunda parte, continuada a 2026-12-16)

**Última tarefa: T-BE-28 («Empresas» passa a «Clientes» na interface).** Antes dela, na mesma sessão,
**T-BE-26 (inventário de cartões físicos, ADR-0035) e T-BE-27 (acesso delegado aos dados privados,
ADR-0036)** — a terceira e a quarta tarefas da evolução para plataforma empresarial, feitas juntas porque
partilham a série de migrações, a matriz de permissões, a navegação e os scripts de verificação.

**A T-BE-28** era a última coisa pendente que não dependia de uma decisão do dono: a interface ainda dizia
«Empresas» a uma lista que, desde a T-BE-24, tem empresas e particulares. Mudaram os textos do painel e a
rota (`/painel/clientes`); `/painel/empresas` e `/painel/empresas/<id>` continuam a responder, agora
reencaminhados em `app/legacy-redirects.tsx`. **Nada mudou na base de dados nem na API**: a tabela é
`app.companies`, o endpoint é `/api/companies` e a permissão é `companies.manage` — renomear também esses
obrigaria a uma migração e a um deploy coordenado, sem nada a ganhar.

**Estado exato.** `main` em `d5b822e`, com **11 commits por fazer push** (os 7 de sessões anteriores, os 2
da T-BE-25 e os 2 das T-BE-26 e T-BE-27), e o commit da T-BE-28 por cima — **12 ao todo à espera do dono**.
Testes: 793 unitários, 130 no
`test-migrations.sh` sobre **13 migrações**, 171 verificações funcionais no `docker-verificar.sh` mais 24
pela base de dados, typecheck e lint limpos. Tudo verificado contra o stack local em Docker, com Supabase
Auth real (o stack foi recriado do zero, `--recriar`, para apanhar as migrações 0012 e 0013).

**A decisão da T-BE-26** é separar o **plástico** do **cartão lógico**. Pôr o número de série em
`app.cards` não servia: uma unidade existe antes de ser vendida e `app.cards.company_id` é `not null` por
ser a única fronteira de isolamento. Daí três tabelas com donos diferentes e **duas fases** — a plataforma
vende a unidade à organização, e é o cliente que a liga a um cartão seu. Essa segunda fase é o que cumpre a
exigência de a administração global não ter acesso indiscriminado aos dados dos clientes: o operador gere o
inventário todo e continua a não conseguir listar os cartões de ninguém (verificado).

**A decisão da T-BE-27** é traçar a linha entre dados privados (perfis, envios de contacto) e dados de
operação (cartões, estatísticas, auditoria, organizações, contratos), e exigir uma delegação com âmbito,
motivo, prazo e autor para os primeiros. É a primeira migração desta série que **muda comportamento**, e
fecha o `or current_setting('app.is_platform_admin')` que estava nas políticas desde a 0001.

**Quatro coisas desta sessão que vale a pena lembrar:**
1. **Um `join` pode esconder uma linha por RLS e fazer desaparecer o que o cliente tinha de ver.** A lista
   de delegações vinha vazia para o cliente porque o `SELECT` fazia `join app.users` para ir buscar o email
   do operador — e o operador não é da organização dele, por isso a RLS escondia-lhe a linha e a delegação
   saía com ela. Corrigido desnormalizando `grantee_email` e `created_by_email` na própria delegação, pelo
   mesmo motivo do número de série nas atribuições. Só a verificação funcional contra o stack apanhou isto.
2. **A convenção dos códigos de estado tinha de ser seguida.** As ações novas (atribuir, devolver, ligar,
   desligar, revogar) devolviam 201 por ser o default do Nest para `@Post`; as ações do cartão já usavam
   `@HttpCode(200)`. A API simulada dizia 200 e o backend 201 — divergência apanhada pela verificação.
3. **Um `insert` que a RLS recusa dá erro; um `select` que ela filtra não.** A verificação «o cliente não
   cria atribuições» passava sem provar nada, porque o `insert ... select from app.card_units` lia zero
   linhas (a RLS esconde as unidades ao cliente) e inseria zero sem erro. O id da unidade passou a vir de
   uma consulta privilegiada, de propósito. É a mesma armadilha do `delete` dos contratos, na T-BE-25.
4. **A armadilha da ordem das migrações repetiu-se duas vezes**, como era de esperar: as secções 14 e 15 do
   `test-migrations.sh` verificam-na nos dois sentidos, tal como a 12 e a 13.

**O que falta, por ordem — os primeiros são todos do dono:**
1. **Push dos commits locais** (9 feitos, mais os destas duas tarefas). Push e pull request são do dono;
   o `gh` não está instalado neste Mac.
2. **Iniciar sessão em produção e confirmar que entra.** Continua a ser a pendência mais importante: é o
   risco da fase B do ADR-0027. **Se não entrar:** reverter o deploy no Render; as migrações não precisam
   de ser desfeitas.
3. **Medir a cadeia de proxies e fechar a T-BE-22** — `GET /api/diagnostics/forwarding` com sessão de
   `platform_admin`, usar o `recommendedHops` como `TRUST_PROXY_HOPS` no painel do Render **e** no
   `render.yaml`, redeployar, e fechar com `bash scripts/check-production.sh --rate-limits`.
4. **Aplicar as migrações 0010 a 0013 em produção** (`supabase/aplicar-pendentes.sql` inteiro, que já as
   inclui, é o caminho recomendado). **Três regras de ordem:** aplicar uma migração anterior depois de uma
   posterior tira as ações da posterior da lista fechada do `audit_logs`; a **0011 tem de estar aplicada
   antes do deploy do código da T-BE-25**; e a **0012 e a 0013 antes do deploy das T-BE-26 e T-BE-27**.
   A 0013 é a única que muda comportamento ao ser aplicada: o operador deixa de ler perfis e envios de
   contacto dos clientes, e o nome do perfil desaparece do painel de estatísticas dele. Reverte-se
   devolvendo às políticas `profiles_rw` e `contact_shares_rw` a forma antiga, que está no ADR-0036.
5. **Confirmar o interruptor do deploy automático no painel do Render** (Settings → Build & Deploy →
   Auto-Deploy → Off), porque a alteração ao `render.yaml` pode ser inerte.
6. Resto das pendências do dono, inalteradas: cópia de segurança fora do Mac e primeiro teste de restauro
   (critério 3 da T-BE-09), contactos e simulação do plano de incidentes (T-BE-10), proteger o `main` no
   GitHub, alertas do Dependabot, «After CI Checks Pass» no Render, e os modelos de email e Redirect URLs
   no Supabase Auth.

**O que falta decidir ao dono, antes de haver mais desenvolvimento nesta evolução** (nada disto foi
implementado, e nenhuma delas se faz sem uma decisão que não está nas fontes):
- **Domínio próprio por cliente / mini-site**: conflita com o ADR-0026 (o token é o endereço do chip e não
  se regrava). Precisa de decisão sobre se é um domínio que aponta para a mesma página ou uma página nova.
- **Pagamentos (M-Pesa, e-Mola)**: precisa de fornecedor, contrato e um ADR; nenhum dos dois tem API
  pública documentada que se possa assumir.
- **Formulários públicos de captação de contactos**: mexe nas regras 6 e 7 (lista fechada de eventos, sem
  escrita anónima em tabelas de cliente) e precisa de modelação de ameaças própria.
- **Modo de redirecionamento do cartão** (o chip a apontar para um URL do cliente): precisa de uma lista de
  domínios permitidos e de decidir o que acontece quando o destino morre (regra 4).

**Como verificar em local**: `bash scripts/test-migrations.sh` (130 verificações, 13 migrações);
`pnpm -r test` (793); `pnpm typecheck` e `pnpm lint` (o lint é na raiz, **não** `pnpm -r lint`: o
`packages/shared` não tem esse script). Com Docker: `bash scripts/docker-local.sh --recriar` (preciso
depois de migrações novas) e `bash scripts/docker-verificar.sh` (171 funcionais + 24 pela base de dados).
Contra produção: `bash scripts/check-production.sh` (26 OK) e `--rate-limits` (3 falhas conhecidas até a
T-BE-22 fechar).

---

### Sessão anterior (2026-12-10, Mac novo — segunda parte)

**Última tarefa: T-BE-22 (correção escrita e verificada em local) e T-BE-23 (defeito novo, corrigido).**

**Estado exato.** `main` em `a20700e` mais o trabalho desta sessão, **por commitar**. Em produção corre
a fase B do ADR-0027 e as 26 verificações de borda do `check-production.sh` passam. O stack local voltou
a funcionar: `docker-verificar.sh` dá **97 verificações funcionais**, o que não acontecia desde a
migração 0007 (ver T-BE-23). Testes: 695 (91 shared, 232 api, 372 web), typecheck e lint limpos.

**O que foi feito nesta sessão:**
1. **Deploy automático desligado** (`autoDeploy: false` no `render.yaml`), como o dono pediu: nenhum
   merge em `main` chega a produção sozinho. **Atenção:** se o serviço do Render não vier do blueprint,
   isto não tem efeito nenhum e o interruptor verdadeiro está no painel (Settings → Build & Deploy →
   Auto-Deploy → Off). É a mesma dúvida do `TRUST_PROXY_HOPS`, e o indício é forte: o `render.yaml`
   define `'2'` e em produção vale 1.
2. **T-BE-22 resolvida no código, pelo ADR-0032.** A pergunta mudou: em vez de escolher um número de
   saltos por dedução, mede-se o que a infraestrutura entrega. Razão — a avaria é **silenciosa** e o
   erro tem dois sentidos opostos: um salto a menos torna o limite global, um salto a mais deixa o
   cliente escolher o seu IP, o que é pior. Ficheiros novos em `apps/api/src/diagnostics/`, permissão
   nova `platform.diagnostics` (só `platform_admin`), 19 testes, e a semântica do `proxy-addr` passou
   a estar fixada por testes com pedidos reais — era conhecimento que vivia só numa tabela do ADR-0025.
3. **T-BE-23, defeito novo encontrado ao tentar validar o ponto 2 em local:** os scripts do stack local
   criavam contas que **não conseguiam iniciar sessão**, desde a migração 0007. Corrigido com
   `scripts/docker/espelho.mjs`. Detalhe em «Problemas conhecidos».

**O que falta, por ordem — os três primeiros são do dono:**
1. **Iniciar sessão em produção e confirmar que entra.** Inalterado e ainda a pendência mais importante:
   é o risco da fase B do ADR-0027. A linha do espelho foi verificada por consulta direta ao Supabase a
   2026-12-09, por isso a expectativa é que entre sem nada de especial. **Se não entrar:** reverter o
   deploy no Render para a versão anterior; as migrações **não** precisam de ser desfeitas.
2. **Medir a cadeia de proxies e fechar a T-BE-22.** Depois de entrar, com a sessão de `platform_admin`:

   ```
   GET https://nfcproject-zeta.vercel.app/api/diagnostics/forwarding
   ```

   Usar o `recommendedHops` da resposta como `TRUST_PROXY_HOPS` — no painel do Render **e** no
   `render.yaml` — e redeployar. Confirmar com o mesmo pedido mais `-H 'X-Forwarded-For: 1.2.3.4'`: o
   `resolvedIp` tem de continuar a ser o IP real. Se devolver `1.2.3.4`, o número está um salto acima do
   real e a cadeia é forjável — descer um. Fechar com
   `bash scripts/check-production.sh --rate-limits`: os aceites têm de ser ~60 e não ~250.
3. **Confirmar o interruptor do deploy automático no painel do Render** (ponto 1 do que foi feito).
4. Resto das pendências do dono, inalteradas: cópia de segurança fora do Mac e primeiro teste de
   restauro (critério 3 da T-BE-09), contactos e simulação do plano de incidentes (T-BE-10), proteger
   o `main` no GitHub, alertas do Dependabot, «After CI Checks Pass» no Render, e os modelos de email
   e Redirect URLs no Supabase Auth.

**Depois disto, a evolução pedida pelo dono a 2026-12-10** (plataforma empresarial: controlo global,
inventário, encomendas, serviços configuráveis, verificação, campanhas, oportunidades). O diagnóstico
está feito e os oito conflitos com o `CLAUDE.md` estão identificados; a decisão tomada foi tratar os
clientes particulares como organizações de um (coluna `kind` em `app.companies`), por ser uma migração
não destrutiva que não toca na RLS. Primeira tarefa da fase 1: **T-BE-24** (a numeração subiu, porque a
T-BE-23 ficou para o defeito do espelho). **Nada disso começou.**

**Como verificar em local**: `bash scripts/test-migrations.sh` (44 verificações, 9 migrações);
`pnpm -r test` (695); `pnpm typecheck` e `pnpm lint` (o lint é na raiz, **não** `pnpm -r lint`: o
`packages/shared` não tem esse script). Com Docker: `bash scripts/docker-local.sh` e
`bash scripts/docker-verificar.sh` (97). Contra produção: `bash scripts/check-production.sh` (26 OK) e
`--rate-limits` (3 falhas conhecidas até o ponto 2 fechar).

---

### Sessão anterior (2026-12-10, primeira parte)

**Última tarefa: T-BE-13, verificação da borda em produção — e um defeito aberto, a T-BE-22.**

**Estado exato.** O **PR #17 está merged** (`a42ad71` em `main`, merge commit) e o **deploy do Render
está feito e confirmado**. O código da fase B do ADR-0027 está em produção: o papel e a empresa da
sessão vêm agora de `app.users`. As 26 verificações de borda do `check-production.sh` passam.

**O que falta, por ordem:**
1. **O dono tem de iniciar sessão em produção e confirmar que entra.** É a única coisa que não consigo
   verificar sem as credenciais, e é precisamente o risco da fase B: se o espelho `app.users` não
   tivesse a linha da conta, o acesso ficava trancado em vez de dar erro. A linha foi verificada por
   consulta direta ao Supabase a 2026-12-09, por isso a expectativa é que entre sem nada de especial.
   **Se não entrar:** reverter o deploy no Render para a versão anterior. As migrações **não** precisam
   de ser desfeitas — sozinhas não mudam comportamento nenhum.
2. **Decidir o que fazer na T-BE-22** (defeito dos limites por IP, detalhe em `docs/requirements.md`).
   Duas opções: (a) acertar o `TRUST_PROXY_HOPS` no painel do Render e reconfirmar com
   `bash scripts/check-production.sh --rate-limits`, que agora tem um critério nítido — os aceites têm
   de ser ~60 e não 250; (b) entrada única de confiança, com o rewrite do Vercel a pôr um cabeçalho
   secreto que a API exige, o que torna a cadeia de proxies determinística e retira o acesso direto.
   A (b) resolve de raiz e também retira o risco que o ADR-0025 tinha aceitado, mas precisa de ADR.
   **Suspeita a confirmar primeiro, e é de graça:** o `render.yaml` define `TRUST_PROXY_HOPS: '2'`, mas
   se o serviço no Render foi criado à mão e não a partir do blueprint, esse valor nunca foi aplicado e
   vale o default, 1. Ver o painel do Render antes de mexer em código.
3. Resto das pendências do dono, inalteradas: cópia de segurança fora do Mac e primeiro teste de
   restauro (critério 3 da T-BE-09), contactos e simulação do plano de incidentes (T-BE-10), proteger
   o `main` no GitHub, alertas do Dependabot, «After CI Checks Pass» no Render, e os modelos de email
   e Redirect URLs no Supabase Auth.

**Como verificar em local**: `bash scripts/test-migrations.sh` (44 verificações, 9 migrações);
`pnpm -r test -- --run` (676); `pnpm -r typecheck` e `pnpm lint`. Contra produção:
`bash scripts/check-production.sh` (26 OK) e `--rate-limits` (3 falhas conhecidas, a T-BE-22).

---

### Sessão anterior (2026-12-09, Mac novo)

**Última tarefa: T-BE-21, desativar empresas, em revisão.**

**Estado exato.** **Commitado** em dois commits temáticos no branch `testes-locais-e-pendencias`:
`b268922` («A fonte do papel e da empresa passa para app.users», T-BE-20) e o commit da T-BE-21 que o
segue. As migrações 0005/0006/0007/0008/0009 estão **aplicadas em produção** pelo dono, verificadas por
quatro consultas diretas ao Supabase real (coluna `status`, política `companies_self_read`, filtro do
`public_cards`, `company.status_changed` na lista fechada). A T-BE-21 toca nestes ficheiros:
- Migração nova: `supabase/migrations/0009_company_status.sql`.
- `supabase/aplicar-pendentes.sql` atualizado (5 → 6 migrações; cabeçalho explica a 0009).
- Backend: `apps/api/src/common/session.service.ts` (`readMirror` com LEFT JOIN em `app.companies`,
  `toSession` nega `inactive` exceto `platform_admin`); `apps/api/src/companies/companies.controller.ts`
  (campo `status` no `CompanyRow`, no `SELECT` e no `UPDATE`; audit `company.status_changed`).
- Shared: `packages/shared/src/schemas/companies.ts` (`companyStatusSchema`, `status` no `companySchema`
  e no update), `packages/shared/src/constants.ts` (`company.status_changed` em `AUDIT_ACTIONS`).
- Frontend: `apps/web/src/features/companies/companies-page.tsx` (coluna «Estado», botão
  «Desativar/Reativar», diálogo); `apps/web/src/shared/i18n/panel/{companies,audit}.ts`.
- API simulada do painel: `apps/web/src/mocks/{db,handlers/companies,seed}.ts` (`status` em `DbCompany`,
  update altera o estado e regista `company.status_changed`, seeds com `status: 'active'`).
- Testes: `apps/api/src/common/session.service.test.ts` (+2 cenários), `apps/api/src/analytics/analytics.service.test.ts`
  (+2 cenários no `toCompany`), `apps/web/src/features/companies/companies-page.test.tsx` (+1 fluxo),
  `scripts/test-migrations.sh` (secção 11 nova, 8 verificações + mutação de controlo).

**Push e PR feitos.** O `gh` está instalado e autenticado (`Bauirxx`), o branch subiu e o
**PR #17** está aberto: https://github.com/Bauirxx/nfcproject/pull/17. Inclui a T-BE-17 em diante.
O `origin/main` continua intocado em `4d408f7`.

**Estado do CI no PR #17.** À primeira passagem, **8 de 10 verificações verdes**, incluindo as três que
nunca tinham corrido fora deste Mac (`images` 3m41s, `e2e` 1m29s, «Base de dados» 52s). Falharam duas,
`Vulnerabilidades em dependências` (5 CVEs transitivas de desenvolvimento) e `Semgrep` (9 ocorrências),
ambas por ficheiros das sessões do Docker. **Corrigidas as duas** — ver «Alterações recentes» para o
detalhe de cada ocorrência e da sua justificação. Ficheiros tocados: `pnpm-workspace.yaml`,
`pnpm-lock.yaml`, `.semgrep/nfc-business.yml`, `.github/workflows/ci.yml`, `scripts/docker/verificar.mjs`,
`docker/web-nginx.conf`, `docker/supabase-gateway.conf`, `apps/api/src/uploads/object-store.ts`.

**CI inteiramente verde** no commit `614fca5`: as **10 verificações a passar**, zero falhas,
`mergeable: MERGEABLE` e `mergeStateStatus: CLEAN`. É a primeira vez que o pipeline completo passa.

**O que falta:**
1. **O merge é do dono, e é o passo seguinte.** É o merge que desencadeia o deploy no Render; nada
   aqui o faz. O PR está pronto: https://github.com/Bauirxx/nfcproject/pull/17
2. **Depois do deploy**, correr `scripts/check-production.sh` (critério 1 da T-BE-13) e confirmar o
   `TRUST_PROXY_HOPS=2` nos logs (T-BE-05).
3. **Atenção à ordem no deploy:** as migrações 0005–0009 já estão em produção e o código ainda não. A
   partir do merge, o `SessionService` passa a ler o papel e a empresa de `app.users` (fase B do
   ADR-0027) e a negar sessão a membros de empresa `inactive`. A base de dados de produção tem **zero
   empresas** e **uma conta** (o `platform_admin` do dono), cuja linha no espelho está verificada —
   por isso não há efeito nenhum à partida, mas é o primeiro deploy em que o login depende do espelho.

**Nota sobre a ordem**: as migrações já estão em produção e o código ainda não. Isto é a ordem segura
(a 0009 sozinha não muda comportamento nenhum, porque é o `SessionService` que lê o `status`). Quando o
deploy entrar, qualquer empresa que esteja `inactive` passa a bloquear os seus membros — hoje a base de
dados de produção tem **zero empresas**, por isso não há efeito nenhum à partida.

**Como verificar em local**: `bash scripts/test-migrations.sh` (44 verificações OK, 9 migrações);
`pnpm --filter @nfc-business/api test -- --run` (213); `pnpm --filter @nfc-business/web test -- --run` (372);
`pnpm --filter @nfc-business/shared test -- --run` (91). `pnpm -r typecheck` e `pnpm lint` limpos.

---

### Sessão anterior (2026-12-08, Mac novo)

**Última tarefa: T-BE-17, stack local completo em Docker (ADR-0029), em desenvolvimento.**

**Estado exato.** Tudo funciona em local e **está tudo commitado e empurrado**: os 6 commits temáticos
desta sessão (`3c4990f`, `ea81739`, `c88634d`, `7beb326`, `1b25a5d`, `b2eaf84`) juntam-se aos 8 de
2026-12-04 no branch `testes-locais-e-pendencias`. Falta **abrir o pull request**:
https://github.com/Bauirxx/nfcproject/pull/new/testes-locais-e-pendencias. Sem o PR o CI não corre,
porque o workflow só dispara em `push` para `main` e em `pull_request` — e é só aí que o job `images`
compila as duas imagens pela primeira vez fora deste Mac. Em `main` não foi tocado nada, por isso o
Render não faz deploy. O `gh` não está instalado neste Mac, por isso o PR tem de ser aberto no browser
(ou `brew install gh`).

**Ficheiros desta sessão, por área.**
- Stack: `docker-compose.yml`, `.dockerignore`, `docker/{api,web}.Dockerfile`,
  `docker/{web-nginx,web-security-headers,supabase-gateway}.conf`, `docker/db-init/00-papeis-e-schemas.sh`,
  `scripts/docker-local.sh`, `scripts/docker-verificar.sh`, `scripts/docker/{gerar-chaves,criar-administrador,verificar}.mjs`, `.gitignore` (`.docker/`).
- Código: `apps/api/src/config/env{,.test}.ts` e `apps/api/src/database/database.service{,.test}.ts`
  (`DATABASE_SSL`), `apps/api/src/test/integration.ts`, `apps/web/content-security-policy.ts`,
  `apps/web/vite.config.ts`, `apps/web/src/test/security-headers.test.ts`, `apps/web/tsconfig{,.node}.json`,
  `eslint.config.mjs`, `scripts/lib/postgres-temporario.sh` (porta livre automática).
- CI e documentação: `.github/workflows/ci.yml` (job `images`), `docs/adr/0029-…`, `docs/docker.md`,
  `docs/desenvolvimento-local.md`, `docs/deploy.md`, `docs/requirements.md` (T-BE-17),
  `docs/codebase-graph.md` (secção 6.5), este ficheiro.

**Para arrancar o ambiente, num comando:**
```sh
scripts/docker-local.sh        # http://127.0.0.1:8080
```
Da primeira vez pergunta o email e a palavra-passe do primeiro administrador (ADR-0031): não há dados de
demonstração nem contas fictícias. No primeiro login a aplicação obriga a configurar o MFA, porque é um
administrador (regra 1), e a chave é gerada pelo GoTrue. Tudo em `docs/docker.md`.

**O que falta nesta tarefa:** só o job `images` correr no GitHub, o que depende de abrir o pull request.

**Atenção, uma coisa que não é do projeto:** ao arrancar o Docker Desktop subiu também um contentor de
outro projeto seu, `baquirxxxx-postgres-1`, na porta 55433 — era a porta fixa do `test-integration.sh`,
que por isso falhava. O script passou a procurar uma porta livre, mas o contentor continua a correr: pare-o
se não precisar dele (`docker stop baquirxxxx-postgres-1`). Não o parei por não ser meu.

### Sessão anterior (2026-12-04, Mac novo)

**Estado exato.**
- **Tudo commitado e empurrado** a 2026-12-04 e a 2026-12-08, no branch `testes-locais-e-pendencias` (14 commits temáticos, 114 ficheiros). **Falta abrir o pull request** — sem ele o CI não corre, porque o workflow só dispara em `push` para `main` e em `pull_request`: https://github.com/Bauirxx/nfcproject/pull/new/testes-locais-e-pendencias. Em `main` não foi tocado nada, por isso o Render ainda não fez deploy. Em local, verde: `typecheck`, `lint`, `pnpm test` (593), `test:e2e` (54), `scripts/test-migrations.sh`, `scripts/test-integration.sh` (45 testes de integração), build e orçamento do bundle.
- **As correções dos cabeçalhos da API e do limite do corpo só valem depois do deploy**, e o deploy só acontece quando o branch entrar em `main`. Até lá a produção continua a anunciar a CSP com `unsafe-inline`, o `X-Frame-Options: SAMEORIGIN` e a responder 500 a corpos acima de 100 KB. Depois do deploy, correr `scripts/check-production.sh`: as 26 verificações têm de passar.
- Última tarefa: **T-BE-16, testes de integração sem Supabase** (ADR-0028), concluída: **45 dos 46** testes de integração passaram a correr contra um PostgreSQL temporário local e no CI, incluindo todos os de isolamento entre empresas e o da reposição do MFA, que nunca tinha sido executado. O critério de saída da fase 2 deixou de depender de quem tem as credenciais. Fica um caso a precisar do `.env`: a ida e volta por HTTPS ao Supabase Storage. Antes: **T-BE-15, espelho de `app.users` e teste das migrações** (ADR-0027, fase A), em testes — falta ao dono aplicar a 0006 e ler o relatório. Antes: **T-BE-14, gravação dos chips** (ADR-0026), em testes — falta ao dono gravar o primeiro chip, e isso só depois do domínio próprio. Antes: **T-BE-13, verificação da borda em produção** (ADR-0025), em testes — falta correr o script depois do deploy. Antes: **T-FE-27, testes de ponta a ponta com Playwright** (ADR-0024), concluída, que fecha também a T-FE-01. Antes, na mesma sessão: T-FE-26 (axe), a reposição do MFA por um administrador (T-BE-12, ADR-0023) e os scripts de cópia de segurança em bash (`scripts/backup/*.sh`), com a primeira cópia real feita e verificada a 2026-11-20.
- **Por commitar**, por área: Playwright (`apps/web/playwright.config.ts`, `apps/web/e2e/`), acessibilidade (`apps/web/src/test/{axe.ts,accessibility.test.tsx}`), reposição do MFA (`packages/shared/src/{permissions,constants}.ts`, `schemas/companies.ts`, `apps/api/src/{members,supabase}/*`, `apps/web/src/features/companies/reset-admin-mfa-dialog.tsx`, `supabase/migrations/0005_audit_mfa_reset.sql`), correções de contraste e de nome acessível (`apps/web/src/styles/{index.css,tokens.test.ts}`, `shared/components/ui/{color-field,confirm-dialog}.tsx`, `shared/i18n/panel/common.ts`, `tsconfig*.json`), `asyncUtilTimeout` (`apps/web/src/test/setup.ts`), o job `e2e` (`.github/workflows/ci.yml`), o espelho de `app.users` (`supabase/migrations/{0001_foundation,0006_espelho_de_users}.sql`, `scripts/test-migrations.sh`, job `migrations` no CI), os testes de integração sem Supabase (`scripts/lib/postgres-temporario.sh`, `scripts/test-integration.sh`, `apps/api/src/test/integration.ts`, `apps/api/src/database/database.service{,.test}.ts`, `apps/api/src/common/isolation.integration.test.ts`, `apps/api/src/uploads/uploads.integration.test.ts`, passo novo no job «Base de dados»), a gravação dos chips (`docs/gravacao-dos-chips.md`, `packages/shared/src/schemas/cards.ts`, `apps/api/src/cards/cards.controller{,.test,.integration.test}.ts`, `apps/web/src/features/cards/card-detail-page{,.test}.tsx`, `apps/web/src/mocks/handlers/cards.ts`), a verificação da borda (`scripts/check-production.sh`, `apps/api/src/main.ts`, `apps/api/src/common/{security-headers,request-body}{,.test}.ts`, `apps/api/src/public/public.controller{,.test}.ts`, `packages/shared/src/constants.ts`), os scripts de backup e a documentação (ADR-0023, ADR-0024, ADR-0025, grafo, requisitos, backup, incidentes, deploy, modelo de ameaças).

**Ações que só o dono pode fazer, por ordem de urgência.**
1. **Aplicar as migrações.** Atalho novo: cole `supabase/aplicar-pendentes.sql` inteiro no SQL Editor — junta a `0001` corrigida, a `0005` e a `0006` por ordem, e foi testado contra um cluster com o estado da produção. Uma a uma, se preferir: **`0005_audit_mfa_reset.sql` e `0006_espelho_de_users.sql`.** Sem a 0005, a ação `member.mfa_reset` é recusada pelo `check` de `app.audit_logs` e a reposição do MFA falha. A 0006 não muda comportamento, mas **leia o relatório que ela mostra no fim** (`docs/deploy.md`, secção 7): cada linha é uma conta que precisa de uma decisão sua. Reaplique também a `0001_foundation.sql`: foi corrigida (idempotente e com as políticas restritas ao `app_backend`), e agora pode correr-se mais do que uma vez.
2. **Preencher `apps/api/.env`** (está com 0 bytes). Já não é preciso para os testes de integração — 45 dos 46 correm sem ele (`scripts/test-integration.sh`) —, mas é para o 46.º (a ida e volta por HTTPS ao Supabase Storage) e para arrancar o backend aqui.
3. **INC-0001:** rodar a palavra-passe do `app_backend`.
4. **Copiar a cópia de segurança para fora do Mac** e fazer o primeiro restauro de teste (`docs/backup.md`, secção 3).
5. Configurar os modelos de email e os Redirect URLs no Supabase Auth; proteger o `main` no GitHub e pôr o Render em «After CI Checks Pass».

**1. Preparar o PC de casa (uma vez)**
1. `git pull`, depois `nvm use 24.22.2`, `corepack enable` e `pnpm install --frozen-lockfile`.
2. **`apps/api/.env`.** Não vai para o git. Tem de ter estas variáveis, com os valores tirados do Render ou do Supabase, nunca colados no chat:
   - `NODE_ENV=development` e `PORT=3000`;
   - `SUPABASE_URL` e `SUPABASE_ANON_KEY`;
   - `DATABASE_URL`: Session pooler, papel `app_backend`;
   - `SUPABASE_SERVICE_ROLE_KEY`;
   - `RESEND_API_KEY` e `ALERT_EMAIL_TO`;
   - locais, nunca as do Render: `PUBLIC_APP_URL=http://127.0.0.1:5173` (**não** `localhost`: o Vite serve em `127.0.0.1` e é essa a origem que o browser envia; com `localhost` o `CsrfGuard` recusa todos os POST com `origin_invalid`), `TRUST_PROXY_HOPS=0` e um `IP_HASH_SECRET` próprio (48 bytes aleatórios em base64url).

   Variável presente mas vazia = o backend não arranca: comente as que não tiver. Modelo em `apps/api/.env.example`.
3. **Hook de pre-commit (opcional, recomendado).** Instale o gitleaks 8.30.1, verificando o checksum, e corra `git config core.hooksPath scripts/hooks` (`docs/ci.md`, secção 2).
4. **Para as cópias de segurança:** instale as ferramentas do seu sistema (`docs/backup.md`, secção 1): no Windows o PostgreSQL 17 command line tools; no Mac já estão instaladas (`brew install gnupg postgresql@17`, feito a 2026-11-20).
5. **Verificar:**
   - `pnpm typecheck && pnpm lint && pnpm test`;
   - `scripts/test-migrations.sh` e `scripts/test-integration.sh`: não precisam de `.env` nem de rede, só do PostgreSQL 17 instalado;
   - em `apps/api`, com `DB_INTEGRATION=1`: `pnpm exec vitest run`. Corre os 46 contra o Supabase do `.env` (o `testAccounts()` passa a criar as contas no Supabase Auth); é o único modo que corre a ida e volta por HTTPS ao Storage.

**2. Ações do dono, por urgência**
0. **Aplicar a migração `supabase/migrations/0005_audit_mfa_reset.sql`** (SQL Editor do Supabase). Sem ela, a reposição do MFA não fica registada em `audit_logs`.
1. **INC-0001: trocar a palavra-passe do `app_backend`.** Ficou exposta numa captura de ecrã a 2026-11-18. Passos:
   - SQL Editor: `alter role app_backend with password '…'`;
   - atualizar o `DATABASE_URL` no Render e no `.env` dos dois PCs;
   - fechar o INC-0001 em `docs/incident-response.md`.
2. **Cópias de segurança:** a primeira foi feita a 2026-11-20 com o `backup-db.sh`. Falta **levá-la para fora do Mac** (disco externo ou outra máquina) e fazer o primeiro teste de restauro num projeto Supabase separado (`docs/backup.md`, secção 3). Repetir a cópia pelo menos uma vez por semana e sempre antes de uma migração.
3. **GitHub e Render:** proteger a `main` (os 5 jobs), ativar os alertas do Dependabot e, no Render, Auto-Deploy «After CI Checks Pass» (`docs/ci.md`, secção 1).
4. **Supabase Auth:** modelos de email (Reset Password, Invite user), Site URL e Redirect URLs `/definir-password` e `/convite` (`docs/deploy.md`, secções 4 e 5).
5. **Testar o email:** no painel, «Enviar contacto» por email para o **email da conta Resend**. Até haver domínio, é o único destino que o Resend entrega. Deve chegar com o VCF em anexo.
6. **Plano de incidentes:** preencher os contactos (secção 1).
7. **Chips NFC:** nada a decidir — o procedimento está em `docs/gravacao-dos-chips.md` e serve qualquer NTAG21x (o 213 basta). Compre os chips quando quiser, mas **só grave os definitivos depois do domínio próprio**: o endereço fica no chip para sempre.
8. **PC do trabalho:** o disco C está cheio (0 MB livres antes da limpeza; ~400 MB depois). Convém libertar espaço.

**3. Para ver o sistema a correr neste Mac, sem segredos** (`docs/desenvolvimento-local.md`):
- `pnpm dev` — painel completo com a API simulada e as contas de demonstração. Verificado a 2026-12-04: login, 20 cartões, perfis e estatísticas, sem erros de consola.
- `scripts/dev-local.sh` + `API_MOCKING=false pnpm dev` — a página pública servida pelo **backend real** contra PostgreSQL local, com a RLS ligada. Verificado: a página, o VCF (vCard 4.0 com o link do cartão), o cartão bloqueado a devolver a página neutra com 404, o contacto privado ausente da página e do VCF, e o evento `view` registado com o IP só em hash. O login não funciona neste modo: precisa do Supabase Auth.

**4. Próximas tarefas (Claude), por ordem.** Ver «Próxima tarefa, por ordem» abaixo.

**5. Notas de ambiente.**
- **PC do trabalho:**
  - o Node 24 portátil, o gitleaks e o osv-scanner ficam no scratchpad, e a limpeza do Windows apaga-os; reinstalar sempre com checksum;
  - o Bash não tem rede: push e chamadas de rede pelo PowerShell;
  - o hook de pre-commit está ativo (`core.hooksPath`), por isso os commits precisam do gitleaks no PATH.
- **Mac (arm64, macOS 27.2.1; preparado a 2026-11-20):**
  - Node 24.22.2 em `~/.local/opt/node` (tarball oficial do nodejs.org, SHA-256 verificado; `~/.local/opt/node` é um link para a pasta da versão), com o PATH exportado no `~/.zshrc` (o ficheiro não existia);
  - pnpm 12.17.0 por corepack; `pnpm install --frozen-lockfile` e `pnpm check` verificados neste Mac: typecheck, lint e 499 testes (90 shared + 114 api + 295 web), 44 ignorados por serem de integração;
  - Homebrew 7.0.15 (instalador oficial assinado e notarizado, pelo dono), com `gnupg` 2.5.24 e `postgresql@17` (17.12): o `gpg` e o `pg_dump` necessários às cópias de segurança. O `postgresql@17` é keg-only, por isso o PATH `/opt/homebrew/opt/postgresql@17/bin` está no `~/.zshrc`; o formula criou um cluster local em `/opt/homebrew/var/postgresql@17` que **não é usado e não corre como serviço** (`brew services`: none). Desde a T-BE-16, o **servidor** (`initdb`, `pg_ctl`) também é usado: `scripts/test-migrations.sh` e `scripts/test-integration.sh` criam clusters temporários em `mktemp -d`, nas portas 55432 e 55433, e apagam-nos no fim;
  - **falta `apps/api/.env`** (sem ele o backend local não arranca e o caso do Supabase Storage fica ignorado; os outros 45 testes de integração correm com `scripts/test-integration.sh`). Atenção: existe um `apps/.env` vazio, no lugar errado, que nada lê;
  - as cópias de segurança correm aqui com `scripts/backup/backup-db.sh` (o `.ps1` é só para Windows); `shellcheck` 0.11.0 também instalado, para `scripts/backup/test-backup-scripts.sh`;
  - gpg: `pinentry-mac` configurado em `~/.gnupg/gpg-agent.conf` (janela gráfica; o `pinentry-curses` falha neste Mac) e `GPG_TTY` no `~/.zshrc`. O Keychain está desativado de propósito, por isso a frase-passe das cópias é pedida sempre.
- **Integração:** `scripts/test-integration.sh` não toca em nada remoto (cluster temporário, apagado no fim). Com `DB_INTEGRATION=1` contra o Supabase real, os testes criam e apagam dados de teste (empresas `co_it_*`, `co_itc_*`, `co_itp_*`, `co_its_*`, `co_iso_*`) e duas contas temporárias no Supabase Auth; não usam dados reais, mas um teste interrompido a meio deixa lixo.
- **Commits:** em português sem acentos, terminados com a linha `Co-Authored-By`.

### Histórico das sessões anteriores

- Última tarefa (2026-11-19): **testes de isolamento entre empresas (T-BE-11)**, concluída; a fase 2 cumpre o critério de saída. Próximo, por ordem: reposição do MFA por um administrador no painel (cenário 5.2 do plano de incidentes), migração do papel/empresa para `app.users`, T-FE-26/27 (axe e Playwright), pôr em dia os estados em `docs/requirements.md`. Antes: **plano de resposta a incidentes (T-BE-10)**, em revisão (contactos e simulação pelo dono). Antes: **cópias de segurança (T-BE-09, ADR-0022)**, em testes: scripts e procedimento prontos; falta o dono instalar o PostgreSQL 17 command line tools, fazer a primeira cópia e o primeiro restauro num projeto de teste (`docs/backup.md`). Antes: **logs JSON e alertas (T-BE-08, ADR-0021)**, concluída. Antes: **CI de segurança (T-BE-06, ADR-0020)**, **concluída**: verificada em local e com o primeiro run verde no GitHub. Depois disso: o plano de cópias de segurança e de resposta a incidentes. Ferramentas locais no PC do trabalho: gitleaks, osv-scanner e um venv com o Semgrep 1.185.0 no scratchpad (apagáveis pela limpeza do Windows; reinstalar com checksum).
- Antes: **endpoints do painel: estatísticas, auditoria e empresas (leitura e edição)**. Bloqueio: decisão sobre os convites (criar empresa e membros exige criar contas no Supabase Auth, ou seja `service_role` ou outra via). Próximo: membros (lista, mudar papel, remover; convites à espera de decisão), envio de contacto, uploads Cartões, perfis, renovação da sessão, conta e recuperação feitos. Antes: **MFA TOTP no backend (ADR-0016)**; falta o teste real no site com uma aplicação de autenticação. Próximo: os endpoints das empresas (`/api/companies`) e a migração do papel e da empresa para `app.users`. Antes: **correção da sessão, MFA e CSRF (ADR-0015)**. Próxima: endpoints de MFA (`/api/auth/mfa/setup`, `confirm`, `verify`, `disable`) com a API de MFA do Supabase, marcados com `@AllowWithoutMfa()` onde for preciso. Sem eles, o administrador não passa do ecrã de configuração do MFA. Antes: **T-BE-05, página pública no backend real** (ADR-0014). Em revisão: falta confirmar o `TRUST_PROXY_HOPS=2` depois do deploy. No Render é preciso acrescentar `TRUST_PROXY_HOPS=2`, `IP_HASH_SECRET` (aleatório, com 32 ou mais caracteres) e, depois do Vercel, `PUBLIC_APP_URL`. Próximo: os endpoints autenticados, a começar pelas empresas (`/api/companies`) e pela migração do papel e da empresa para `app.users`. Antes: **Migração 0002 aplicada e verificada** (pg_cron ativo; 9 testes de integração a passar contra o Supabase real). Próximo: os primeiros endpoints reais (empresas e página pública) sobre o `DatabaseService` e a vista `public_cards`. Antes: **Ligação à base de dados (ADR-0013)**. `DatabaseService` com o contexto RLS por transação, verificado contra o Supabase real. O `.env` do PC do trabalho tem o `DATABASE_URL`. **No PC de casa é preciso copiar a mesma linha `DATABASE_URL=...` para `apps/api/.env`, porque o ficheiro não vai para o Git.** Próximo: migração 0002 e os primeiros endpoints reais (empresas e página pública) sobre o `DatabaseService`. Antes: **T-FE-23 Temas** — ecrã dedicado que reutiliza o `ThemeEditor`; 3 testes; `PlaceholderPage` removido. Com isto, todos os ecrãs do frontend estão feitos. Antes: **T-FE-25 Conta** (frontend) — dados pessoais, palavra-passe, MFA e sessões; 5 testes. Antes: **T-FE-24 Auditoria** (frontend) — `features/audit/{queries,audit-page}.tsx`, `shared/i18n/panel/audit.ts`, rota ligada; 4 testes; grafo e requisitos atualizados. Antes disso (noutra sessão/máquina): **Backend executável e configuração de deploy (ADR-0012)** — empacotado com esbuild (`node apps/api/dist/server.cjs` corre; `/api/health` 200), DI explícita, `CoreModule` global; `render.yaml`, `vercel.json` e `docs/deploy.md` prontos. Login real do Supabase verificado (utilizador platform_admin criado pelo dono). Antes: login BFF, ligação ao Supabase; frontend até T-FE-22. (filtros, 4 gráficos de linha SVG, tabela por cartão, CSV protegido; 13 testes; skill `dataviz` aplicado). Antes: T-FE-21 dashboard, T-FE-20 membros, T-FE-19 empresas; backend T-BE-01 parcial. Estrutura NestJS, segurança, guard global negar-por-defeito (`@Public()`), filtro de erros do contrato, validação do ambiente e health público, com 10 testes. Decisões no ADR-0010. `typecheck`, `lint`, `pnpm test` (355) e `pnpm --filter @nfc-business/api build` a passar. Antes (frontend): T-FE-11 (envio do dono na página pública) — concluída. Botão «Enviar o meu contacto» só para o dono com sessão, que abre o `SendContactForm` via `public-send-panel` carregado por `import()` (fora do bundle público). Antes: T-FE-17/18 (envio de contacto), T-FE-14/15/16 (perfis). `typecheck`, `lint`, `pnpm test` (345) e build de produção a passar (página pública ~79 KB gzip; formulário de envio em chunk separado).
- Estado e decisões do backend (ADR-0010): `apps/api` usa `module: esnext` + `moduleResolution: bundler` (serve o typecheck e o Vitest); `experimentalDecorators` e `emitDecoratorMetadata` ligados para a DI do NestJS; a regra ESLint `consistent-type-imports` está desligada em `apps/api` (os tipos do construtor têm de ser imports de valor). O `SessionService` lê o cookie `nfc_access` mas ainda não valida (sem Supabase, os endpoints protegidos dão 401 — correto para a fundação). **Bloqueios conhecidos, por resolver nos próximos blocos:** a ligação ao Supabase precisa de credenciais do dono do produto; o `dist` emitido ainda não é executável (a resolução `bundler` não põe extensões para Node ESM) e a forma de consumir `@nfc-business/shared` em runtime fica por decidir.
- Decisões do T-FE-11: a posse verifica-se no cliente com `loadSession()` e, só havendo sessão, `GET /api/profiles/:id` (a resposta privada traz `ownerUserId` e `activeCardToken`, lidos sem Zod para não puxar o Zod para o bundle público); o painel (`public-send-panel`, default export) traz os seus próprios `QueryClientProvider` e `Toaster`, porque a página pública é montada fora dos providers; o import dinâmico de `@/features/*` não é apanhado pela regra `no-restricted-imports` do ESLint (só os estáticos).
- Decisões do envio de contacto: o seletor só mostra perfis com cartão ativo (`useSendableProfilesQuery`); o remetente da mensagem é o nome do perfil escolhido (coerente com «X partilhou consigo o seu cartão»); o telefone é normalizado com `normalizePhone` (+258 por defeito); o formulário usa `useWatch` (não `form.watch`) para a pré-visualização, por causa da regra do React Compiler no ESLint; a mutação tem `meta: { inlineError: true }` e o erro 429 (com `scope`) aparece no formulário via `errorMessage`; WhatsApp/SMS abrem o link com `window.open(url, '_blank', 'noopener,noreferrer')` **depois** de a API registar o envio.
- Ficheiros da tarefa: `apps/web/src/features/profiles/*` (base já no repositório desde o checkpoint anterior: `queries`, `upload`, `sortable-list`, `photo-field`, `photo-crop-dialog`, `switch`/`textarea`/`color-field` em `shared/components/ui`, `image-validation` em `shared/lib`; acrescentados nesta sessão: `profile-create-dialog`, `profiles-page`, `theme-editor`, `profile-editor-page` e os respetivos testes). Rotas em `apps/web/src/app/routes.tsx`.
- Decisões de implementação dos perfis (para não redesenhar):
  - O editor de perfil é um formulário React Hook Form com `zodResolver(profileFieldsSchema)`; o tipo do formulário é `z.input<typeof profileFieldsSchema>` (cargo, empresa e apresentação aceitam `null`; o campo vazio `''` é enviado e o backend simulado converte-o em `null`).
  - O **tema** é uma secção à parte (`ThemeEditor`) com o seu próprio `PATCH { theme }`, só para quem tem `themes.manage`; o contraste AA (texto 4,5:1, cor principal 3:1) é calculado ao vivo e **bloqueia** o botão de guardar. O resto do perfil guarda-se no botão «Guardar alterações».
  - Fotografia e dono vivem em estado fora do formulário. No submit: `PhotoState` `replace` → `uploadImage(blob,'profile_photo')` → `photoFileId`; `remove` → `photoFileId: null`; `keep` → omitido. O `ownerUserId` só é enviado com `profiles.assignOwner`.
  - Contactos e redes usam `useFieldArray` + `SortableList` (ids = `field.id` do RHF); novos itens recebem `id` com `crypto.randomUUID()`. O telefone/WhatsApp é normalizado no `onBlur` com `normalizePhone` e pré-visualizado com `formatPhoneDisplay`.
  - Nos testes: os rótulos opcionais acrescentam «Opcional» ao nome acessível, e «Mostrar o cargo» (interruptor) colide com «Cargo» — por isso o campo do cargo procura-se por `getByRole('textbox', { name: /^Cargo/ })`. O nome do perfil repete-se nas colunas nome e dono da lista, por isso os testes da lista filtram pelo cargo (único). A pesquisa é adiada (`useDebouncedValue`): esperar com `waitFor` que o não-correspondente saia.
- Conhecimento do ambiente e dos handlers (API simulada) continua válido: todos os endpoints do ADR-0004 têm handler e testes; os códigos de erro estão no complemento do ADR-0004; o mapa de ficheiros e dependências está em `docs/codebase-graph.md`.
- Ferramentas de teste do painel: `renderApp({ route, as })` e `renderWithProviders(ui)` em `src/test/utils.tsx` (`as` é um id dos dados de demonstração; inicia sessão antes de montar). Dados úteis: `u_ana` (company_admin, ACME), `u_edu` (editor), `u_paula`/`u_carlos` (donos), `u_marta` (platform_admin), `u_nelson` (admin sem MFA). Perfis `p_paula`/`p_carlos`/`p_recepcao`.

### Próxima tarefa, por ordem

1. ~~Reposição do MFA por um administrador~~ — **feita a 2026-11-20** (T-BE-12, ADR-0023), e o caso de isolamento de `isolation.integration.test.ts` **passou a correr a 2026-12-04** (T-BE-16): nada em falta.
2. ~~Procedimento de gravação dos chips NFC~~ — **feito a 2026-12-02** (T-BE-14, ADR-0026, `docs/gravacao-dos-chips.md`). Falta só o dono gravar o primeiro chip, depois do domínio próprio.
3. ~~Papel e empresa a partir de `app.users`: fase B~~ — **feita a 2026-12-09** (T-BE-20, ADR-0027) e **confirmada em produção a 2026-12-17**: a 0007 está aplicada, o dono iniciou sessão e entrou. Era o risco mais alto que estava aberto.
4. ~~Clientes particulares no modelo~~ — **feito a 2026-12-14** (T-BE-24, ADR-0033, migração 0010). ~~Serviços contratados por organização~~ — **feito a 2026-12-15** (T-BE-25, ADR-0034, migração 0011): o `can()` passou a *papel ∩ serviços*. Falta ao dono aplicar a 0010 e a 0011 em produção e o deploy do código — **a 0011 antes do deploy**. ~~Inventário de cartões físicos~~ — **feito a 2026-12-15** (T-BE-26, ADR-0035, migração 0012). ~~Acesso delegado aos dados privados~~ — **feito a 2026-12-15** (T-BE-27, ADR-0036, migração 0013): o operador deixou de aceder aos perfis e aos envios de contacto por ser operador. Falta ao dono aplicar a 0010, a 0011, a 0012 e a 0013 em produção e o deploy do código — **cada migração antes do deploy do código que depende dela**. ~~Modo de redirecionamento do cartão~~ — **feito a 2026-12-16** (T-BE-29, ADR-0037, migração 0014). ~~Captação de contactos na página pública~~ — **feita a 2026-12-16** (T-BE-30, ADR-0038, migração 0015). ~~Domínio próprio por cliente~~ — **feito a 2026-12-16** (T-BE-31, ADR-0039, migração 0016). ~~Faturação com confirmação manual~~ — **feita a 2026-12-16** (T-BE-32, ADR-0040, migração 0017). As migrações 0010 a 0017 **foram aplicadas em produção a 2026-12-17**, pela ordem certa, com o `aplicar-pendentes.sql` inteiro. Falta ao dono, para a T-BE-31, acrescentar cada domínio próprio ao projeto do alojamento.
5. ~~Medir a cadeia de proxies e fechar a T-BE-22~~ — **feito a 2026-12-17**: medido 4 pelo caminho do frontend, posto no painel do Render, `check-production.sh --rate-limits` em 30 de 30. Fechou também a T-BE-05. O princípio mantém-se para o futuro: o número não se confirma por suposição, mede-se.
6. ~~Correr `scripts/check-production.sh` depois do próximo deploy~~ (critério 1 da T-BE-13) — **feito a 2026-12-17: 26 de 26 sem `--rate-limits`, e depois do `TRUST_PROXY_HOPS=4`, 30 de 30 com `--rate-limits`, zero falhas**. As 3 que falhavam eram o defeito da T-BE-22, agora fechado.
7. ~~T-FE-26 (axe)~~, ~~T-FE-27 (Playwright)~~ e ~~T-BE-16 (integração sem Supabase)~~ — **feitas** (2026-11-20, 2026-12-02 e 2026-12-04). Com a T-FE-27 fechou também a T-FE-01. A RNF-FE-09 está cumprida. **Quando o CI correr os passos novos pela primeira vez**, confirmar que passam também no runner: o job `e2e` (mais lento do que este Mac; há `retries: 1`) e o passo de integração do job «Base de dados» (liga ao serviço `postgres` com `scram-sha-256`, ao contrário do cluster local que usa `trust`).
8. **Em cada passo:** atualizar `docs/codebase-graph.md`, `docs/requirements.md` e este ficheiro; só marcar Concluída o que cumprir a Definition of Done.

### Passos para retomar

- Ver «Retomar aqui» no início desta secção.
- `git pull`. No PC de casa: `nvm use 24.22.2`. No PC do trabalho: Node 24 portátil, e push pelo PowerShell.
- Antes de continuar: `pnpm typecheck`, `pnpm lint`, `pnpm test` e, com o `.env` completo, a integração em `apps/api` com `DB_INTEGRATION=1`.

# NFC Business — Requisitos

Fonte dos requisitos: `CLAUDE.md` (prompt mestre) e `docs/prompts/FRONTEND.md`. Nenhum requisito é inventado: cada linha indica a origem. Os pressupostos assumidos onde a fonte é omissa estão em [Pressupostos](#pressupostos) e precisam de confirmação.

Estados das tarefas: Não iniciada, Planeada, Em desenvolvimento, Em revisão, Em testes, Bloqueada, Concluída, Cancelada. O progresso conta-se por tarefas e critérios verificados (ver `PROJECT_STATE.md`).

Âmbito: **frontend** (`apps/web` e `packages/shared`) e, desde 2026-11-13, o **backend** (`apps/api`) — ver [Requisitos do backend](#requisitos-do-backend). O frontend continua sobre a API simulada (MSW) até existirem endpoints reais.

## Requisitos funcionais do frontend

| ID | Requisito | Módulo | Origem | Tarefas | Testes |
|----|-----------|--------|--------|---------|--------|
| RF-FE-01 | Página pública do cartão em `/c/:token` (e `/p/:slug`) | public-card | FRONTEND «Página pública» | T-FE-10 | `PublicCardPage.test.tsx`, e2e `04-public-card` |
| RF-FE-02 | Cartão indisponível mostra página neutra, sem motivo | public-card | FRONTEND «Página pública»; CLAUDE regra 4 | T-FE-10 | `PublicCardPage.test.tsx`, e2e `04-public-card` |
| RF-FE-03 | Login com verificação MFA | auth | FRONTEND «Autenticação»; CLAUDE regra 1 | T-FE-06 | `LoginPage.test.tsx`, `MfaVerifyPage.test.tsx`, e2e `01-login-mfa` |
| RF-FE-04 | Configuração de MFA: QR TOTP e chave manual (sem códigos de recuperação, ADR-0016) | auth | FRONTEND «Autenticação»; CLAUDE regra 1; ADR-0016 | T-FE-07 | `MfaSetupPage.test.tsx` |
| RF-FE-05 | Recuperar password e definir nova password | auth | FRONTEND «Autenticação»; CLAUDE regra 1 | T-FE-08 | `RecoverPasswordPage.test.tsx`, `ResetPasswordPage.test.tsx` |
| RF-FE-06 | Aceitar convite | auth | FRONTEND «Autenticação»; CLAUDE regra 1 | T-FE-09 | `AcceptInvitePage.test.tsx` |
| RF-FE-07 | Dashboard com resumo e atalhos | analytics | FRONTEND «Dashboard» | T-FE-21 | `DashboardPage.test.tsx` |
| RF-FE-08 | Empresas: listar, criar, editar, logótipo, identidade visual | companies | FRONTEND «Empresas» | T-FE-19 | `CompaniesPage.test.tsx`, `CompanyForm.test.tsx` |
| RF-FE-09 | Membros: listar, convidar, alterar papel, remover | members | FRONTEND «Membros» | T-FE-20 | `MembersPage.test.tsx` |
| RF-FE-10 | Cartões: lista com pesquisa, filtros, paginação; criar e associar a perfil | cards | FRONTEND «Cartões» | T-FE-12 | `CardsPage.test.tsx`, e2e `02-create-activate-card` |
| RF-FE-11 | Cartões: mudanças de estado com confirmação, URL do chip, QR em PNG e SVG, histórico | cards | FRONTEND «Cartões»; CLAUDE regra 4 | T-FE-13 | `CardDetailPage.test.tsx`, `qr.test.ts`, e2e `02-create-activate-card` |
| RF-FE-12 | Perfis: lista e editor com pré-visualização em tempo real | profiles | FRONTEND «Perfis» | T-FE-14 | `ProfileEditorPage.test.tsx`, e2e `03-edit-profile` |
| RF-FE-13 | Perfis: ordem por drag-and-drop, visibilidade por campo, fotografia com recorte | profiles | FRONTEND «Perfis»; CLAUDE regra 8 | T-FE-15, T-FE-16 | `SortableList.test.tsx`, `image-validation.test.ts`, `PhotoCropDialog.test.tsx` |
| RF-FE-14 | Enviar contacto: formulário curto, canais Email, WhatsApp e SMS, pré-visualização | contact-sending | FRONTEND «Enviar contacto»; CLAUDE «Módulo de envio» | T-FE-17 | `SendContactForm.test.tsx`, `message.test.ts`, e2e `05-send-contact` |
| RF-FE-15 | Histórico de envios com destinatário mascarado e mensagens de limite | contact-sending | FRONTEND «Enviar contacto»; CLAUDE regra 5 | T-FE-18 | `ContactHistory.test.tsx`, e2e `05-send-contact` |
| RF-FE-16 | Botão «Enviar o meu contacto» na página pública só para o dono com sessão | public-card, contact-sending | FRONTEND «Página pública»; CLAUDE «Módulo de envio» | T-FE-11 | `PublicCardPage.test.tsx` |
| RF-FE-17 | Temas: modelos, cores com verificação de contraste, logótipo, pré-visualização | themes | FRONTEND «Temas» | T-FE-23 | `theme-editor.test.tsx`, `themes-page.test.tsx`, `contrast.test.ts` |
| RF-FE-18 | Estatísticas: gráficos por período, cartão e empresa; exportação CSV | analytics | FRONTEND «Estatísticas» | T-FE-22 | `AnalyticsPage.test.tsx`, `csv.test.ts` |
| RF-FE-19 | Auditoria: tabela filtrável (administradores) | audit | FRONTEND «Auditoria» | T-FE-24 | `AuditPage.test.tsx` |
| RF-FE-20 | Conta: dados pessoais, password, MFA, sessões ativas e terminar todas | auth | FRONTEND «Conta» | T-FE-25 | `account-page.test.tsx` |
| RF-FE-21 | Páginas 403, 404, 500 e sessão expirada | app | FRONTEND «Páginas de erro» | T-FE-05 | `ErrorPages.test.tsx` |
| RF-FE-22 | Menu e ações por papel; tratamento central de 401, 403 e 429 | app, shared | FRONTEND «Permissões na interface» | T-FE-03, T-FE-05 | `client.test.ts`, `permissions.test.ts`, `AppLayout.test.tsx` |

### Critérios de aceitação

**RF-FE-01** — Mostra fotografia, nome, cargo, empresa e descrição; botões Guardar contacto (VCF), Ligar, WhatsApp, Email, Website e Localização apenas para os campos públicos existentes; redes sociais; botão para partilhar ou mostrar o QR Code; aplica o tema do perfil; regista os eventos `view`, `whatsapp_click`, `email_click` e `vcf_download` pela lista fechada; `/p/:slug` mostra o mesmo conteúdo.

**RF-FE-02** — Qualquer resposta que não seja um cartão ativo (404, erro, token mal formado) mostra a mesma página neutra, com o mesmo texto e sem indicar o motivo.

**RF-FE-03** — Email e password validados; erro de credenciais com mensagem genérica; quando a API pede MFA, pede o código TOTP de 6 dígitos ou um código de recuperação; 429 informa o limite; depois de autenticado, vai para o destino pedido (só caminhos internos).

**RF-FE-04** — Mostra o QR TOTP gerado localmente e a chave manual; confirma com um código; administradores sem MFA não entram no painel sem o configurar. **Não há códigos de recuperação** (ADR-0016, decisão do dono): quem perde a aplicação de autenticação pede a reposição a um administrador, no painel (ADR-0023).

**RF-FE-05** — O pedido de recuperação responde sempre com a mesma mensagem, exista ou não a conta; a nova password exige 12 caracteres e confirmação; um link inválido ou expirado mostra mensagem genérica; depois de definir, encaminha para o login.

**RF-FE-06** — Com o token do convite, o utilizador define nome e password; token inválido mostra mensagem genérica.

**RF-FE-07** — Totais de visitas, cliques, downloads de VCF e contactos enviados; atalhos conforme o papel; «Enviar contacto» em destaque para `profile_owner`.

**RF-FE-08** — Só `platform_admin` vê e acede; lista, criação e edição com validação; upload de logótipo validado; cores da identidade visual.

**RF-FE-09** — Só `company_admin` vê e acede; convite por email com papel; alteração de papel; remoção com confirmação.

**RF-FE-10** — Pesquisa por texto, filtro por estado e paginação refletem-se no pedido à API; criação de cartão com etiqueta e perfil opcional; associação a um perfil.

**RF-FE-11** — Ativar, desativar, marcar como perdido e bloquear pedem confirmação; mostra e copia o URL do chip, **recebido do servidor** e nunca derivado da origem da janela (ADR-0026); descarrega o QR em PNG e SVG gerados localmente; mostra o histórico do cartão.

**RF-FE-12** — Lista de perfis; o editor atualiza a pré-visualização em formato telemóvel a cada alteração, antes de guardar; guarda pela API com validação.

**RF-FE-13** — Contactos e redes sociais reordenáveis por arrastar, por teclado e por botões (alternativa sem arrastar, WCAG 2.5.7); interruptor de visibilidade pública por campo; fotografia aceita só JPEG, PNG e WebP até 2 MB, com dimensões validadas e recorte antes do envio.

**RF-FE-14** — Perfil pré-selecionado quando só há um; nome opcional; telefone em E.164 com `+258` por defeito, ou email; canal Email, WhatsApp ou SMS; nota até 200 caracteres, sem links nem HTML; pré-visualização da mensagem antes de enviar; Email envia pela API e confirma; WhatsApp abre `wa.me`; SMS abre `sms:`; todos os envios passam por `POST /api/contact-shares`.

**RF-FE-15** — Histórico com destinatário mascarado, data e canal; resposta 429 mostra mensagem clara de limite atingido.

**RF-FE-16** — O botão só aparece quando há sessão e o utilizador é o dono do perfil do cartão; visitantes anónimos nunca o veem.

**RF-FE-17** — Escolha de modelo; cores com verificação de contraste WCAG AA e bloqueio de gravação quando falha; logótipo; pré-visualização.

**RF-FE-18** — Gráficos de visitas, cliques, VCF e contactos enviados por período; filtro por cartão e, para `platform_admin`, por empresa; exportação CSV protegida contra injeção de fórmulas.

**RF-FE-19** — Só administradores; tabela paginada com filtros por ação, autor e datas.

**RF-FE-20** — Edição de dados pessoais; alteração de password com a atual; ativar MFA; lista de sessões e terminar todas.

**RF-FE-21** — Cada página tem título, explicação e ação de saída; a de sessão expirada leva ao login.

**RF-FE-22** — O menu mostra só as entradas do papel; rotas sem permissão mostram 403; 401 tenta renovar a sessão uma vez e depois redireciona para o login; 403 e 429 mostram mensagem clara.

## Requisitos não funcionais do frontend

| ID | Requisito | Origem | Verificação |
|----|-----------|--------|-------------|
| RNF-FE-01 | Segurança no frontend (lista abaixo) | FRONTEND «Segurança no frontend»; CLAUDE regras 1, 4, 5, 7, 8, 9 | ESLint, `client.test.ts`, `links.test.ts`, e2e com CSP |
| RNF-FE-02 | Página pública: JavaScript inicial abaixo de 100 KB comprimido; painel em lazy; carregamento abaixo de 1,5 s em 4G | FRONTEND «Design e qualidade» | `pnpm --filter @nfc-business/web check:bundle` |
| RNF-FE-03 | WCAG 2.2 AA: contraste, teclado, foco visível, labels, textos alternativos | FRONTEND «Design e qualidade» | axe nos testes de componentes (`test/accessibility.test.tsx`) e em Playwright num browser real, aí com o contraste medido (`e2e/`); contraste de todos os tokens nos dois temas por cálculo em `styles/tokens.test.ts`, e dos temas dos perfis em `contrast.test.ts` |
| RNF-FE-04 | Estados de carregamento, vazio e erro em todos os ecrãs com dados | FRONTEND «Design e qualidade» | testes de componentes |
| RNF-FE-05 | Interface em português, com textos centralizados | FRONTEND «Design e qualidade» | revisão: textos em `src/shared/i18n` |
| RNF-FE-06 | Funciona a partir de 360 px, em Android e iPhone | FRONTEND «Design e qualidade» | Playwright: os 27 testes correm também no projeto `mobile-360` (feito) |
| RNF-FE-07 | Tailwind e shadcn/ui; modo claro e escuro no painel | FRONTEND «Design e qualidade» | `ThemeToggle.test.tsx`, axe nos dois modos |
| RNF-FE-08 | Código por funcionalidade; MSW segue os endpoints do prompt mestre | FRONTEND «Estrutura e testes» | `docs/codebase-graph.md` |
| RNF-FE-09 | Vitest, Testing Library, axe e Playwright nos cinco fluxos principais | FRONTEND «Estrutura e testes» | execução das suites: 330 testes de componentes e 27 de ponta a ponta × 2 projetos (feito) |

### Critérios de RNF-FE-01

1. Todas as chamadas vão para `/api` na mesma origem, com `credentials: 'include'`.
2. Não há tokens, chaves nem segredos no código, em variáveis `VITE_` ou no armazenamento do browser.
3. `X-CSRF-Token` em todos os POST, PATCH e DELETE.
4. `dangerouslySetInnerHTML` proibido pela regra `react/no-danger`.
5. Compatível com CSP estrita: sem scripts nem estilos inline, sem CDNs, fontes e ícones locais, QR Code local.
6. Links externos só em `https`, com `rel="noopener noreferrer"`.
7. Links `wa.me` e `sms:` construídos a partir de dados validados.
8. Schemas Zod partilhados com o backend (`packages/shared`).
9. Uploads validados no cliente: tipo, 2 MB e dimensões; SVG rejeitado.
10. Mensagens de erro genéricas.
11. Sem dados pessoais em logs nem em ferramentas de terceiros.
12. Dev server do Vite só em `127.0.0.1`.

## Tarefas

| ID | Tarefa | Passo | Requisitos | Estado |
|----|--------|-------|------------|--------|
| T-FE-01 | Workspace, ferramentas e configuração | 1 | RNF-FE-01, RNF-FE-08 | Concluída (2026-12-02: `playwright.config.ts` era a última pendência) |
| T-FE-02 | Pacote partilhado: schemas, validadores, links, permissões | 1 | RNF-FE-01, RF-FE-22 | Concluída |
| T-FE-03 | Cliente da API: credenciais, CSRF, renovação, 401/403/429 | 1 | RF-FE-22, RNF-FE-01 | Em revisão |
| T-FE-04 | API simulada com MSW | 1 | RNF-FE-08 | Em revisão |
| T-FE-05 | Casca da aplicação: routing, layout, menu por papel, tema, erros, i18n, componentes | 1 | RF-FE-21, RF-FE-22, RNF-FE-03 a 07 | Concluída |
| T-FE-06 | Login e verificação MFA | 2 | RF-FE-03 | Concluída |
| T-FE-07 | Configuração de MFA | 2 | RF-FE-04 | Concluída |
| T-FE-08 | Recuperar e definir password | 2 | RF-FE-05 | Concluída |
| T-FE-09 | Aceitar convite | 2 | RF-FE-06 | Concluída |
| T-FE-10 | Página pública do cartão | 3 | RF-FE-01, RF-FE-02, RNF-FE-02 | Concluída |
| T-FE-11 | «Enviar o meu contacto» na página pública | 5 | RF-FE-16 | Concluída |
| T-FE-12 | Cartões: lista, criação e associação | 4 | RF-FE-10 | Concluída |
| T-FE-13 | Cartões: estados, URL do chip, QR, histórico | 4 | RF-FE-11 | Concluída |
| T-FE-14 | Perfis: lista e editor com pré-visualização | 4 | RF-FE-12 | Concluída |
| T-FE-15 | Perfis: ordenação e visibilidade | 4 | RF-FE-13 | Concluída |
| T-FE-16 | Perfis: fotografia com recorte e validação | 4 | RF-FE-13 | Concluída |
| T-FE-17 | Enviar contacto: formulário, canais, pré-visualização | 5 | RF-FE-14 | Concluída |
| T-FE-18 | Histórico de envios e limites | 5 | RF-FE-15 | Concluída |
| T-FE-19 | Empresas | 6 | RF-FE-08 | Concluída |
| T-FE-20 | Membros | 6 | RF-FE-09 | Concluída |
| T-FE-21 | Dashboard | 7 | RF-FE-07 | Concluída |
| T-FE-22 | Estatísticas e CSV | 7 | RF-FE-18 | Concluída |
| T-FE-23 | Temas e personalização | 7 | RF-FE-17 | Concluída |
| T-FE-24 | Auditoria | 7 | RF-FE-19 | Concluída |
| T-FE-25 | Conta | 8 | RF-FE-20 | Concluída |
| T-FE-26 | Suite de testes de componentes e acessibilidade (axe) | 9 | RNF-FE-03, RNF-FE-09 | Concluída (2026-11-20: `test/axe.ts` e `test/accessibility.test.tsx`, 22 casos sobre 18 ecrãs e estados, nos modos claro e escuro; apanhou e corrigiu uma `dl` inválida no dashboard. O contraste de cor não é medível em jsdom e fica para o Playwright, T-FE-27) |
| T-FE-27 | Playwright: cinco fluxos, CSP e 360 px | 9 | RNF-FE-01, RNF-FE-03, RNF-FE-06, RNF-FE-09 | Concluída (2026-12-02: ADR-0024; `playwright.config.ts`, `e2e/` com 27 testes × desktop e 360 px = 54, todos a passar; guarda de CSP e de erros de JavaScript em todos; axe com contraste real; job `e2e` no CI. Apanhou e corrigiu três defeitos reais de acessibilidade: contraste de 3,9:1 nos badges `success`/`warning` no tema claro, 4,47:1 no `destructive` do tema escuro, e nome acessível duplicado no `ColorField`. Mais `styles/tokens.test.ts`, 28 testes que calculam o contraste de todos os tokens nos dois temas) |
| T-FE-28 | Verificação do orçamento de JavaScript | 9 | RNF-FE-02 | Concluída |

## Requisitos do backend

Fonte: `CLAUDE.md` (arquitetura, endpoints, regras de segurança e fases). O backend é um monólito modular em NestJS 11 (adaptador Express), a única parte que fala com o Supabase e o email. Decisões de fundação no ADR-0010.

| ID | Tarefa | Fase | Estado |
|----|--------|------|--------|
| T-BE-01 | Fundação: pacote `apps/api`, segurança (helmet, CORS fechado, cabeçalhos), guard global negar-por-defeito com `@Public()`, filtro de erros no formato do contrato, validação do ambiente, health público | 1 | Concluída |
| T-BE-02 | Supabase: projeto, schema `app`, RLS, papel `app_backend`, ligação do `SessionService` ao Supabase Auth e login BFF por cookies | 1 | Concluída (login BFF real, sessão, MFA, RLS com app_backend; ADR-0011/0013/0015/0016) |
| T-BE-03 | `ValidationPipe` global com os schemas Zod partilhados; empacotamento executável do backend | 1 | Concluída (ZodValidationPipe em todos os endpoints; dist/server.cjs com esbuild, ADR-0012) |
| T-BE-05 | Página pública no backend real: cartão e VCF por token e slug, eventos públicos (rate limit 60/min por IP e 120 eventos/min por cartão — ADR-0025 —, cache 60 s, noindex, 404 neutro, IP só como hash, deduplicação de 30 min). ADR-0014. Testes: `public/*.test.ts`, `common/{rate-limiter,ip-hash}.test.ts` e o teste de integração de `public_cards` | 3 | **Bloqueada** (2026-12-10: `TRUST_PROXY_HOPS` confirmado em produção e **está errado** — o `req.ip` não é o do cliente, por isso o limite de 60/min por IP não vale por cliente em nenhum dos dois caminhos. Ver T-BE-22) |
| T-BE-06 | CI de segurança (regras 9 e 10): gitleaks no histórico e no pre-commit, `pnpm audit`, osv-scanner, Semgrep com regras próprias, testes e builds, SBOM com syft; Actions fixadas por hash, ferramentas por checksum, permissões mínimas; Dependabot com 7 dias. ADR-0020, `docs/ci.md`. Critérios: (1) cada ferramenta corre em local sem resultados; (2) as regras próprias disparam em exemplos com erro; (3) o primeiro run no GitHub passa os cinco jobs | 4 | Concluída (2026-11-19: os três critérios verificados; run do commit `f43ab2c` verde) |
| T-BE-08 | Logs JSON com `request_id` e alertas (regra 11): logger JSON global, `X-Request-Id`, log de acesso com a rota padrão (sem tokens nem query string), alertas `server_error`, `contact_spike`, `contact_rate_limited` e `auth_rate_limited` no log e por email (`ALERT_EMAIL_TO`). ADR-0021. Testes: `common/observability.test.ts` (9). Critérios: (1) todas as linhas em JSON e com `request_id` dentro do pedido; (2) nenhum token nem query string no log; (3) cada regra de alerta dispara e repete no máximo uma vez em 15 min; (4) o servidor empacotado arranca e regista em JSON | 4 | Concluída (2026-11-19: os quatro critérios verificados, o 4.º com o `dist/server.cjs` em local) |
| T-BE-09 | Cópias de segurança (regra 11), com exceção temporária no plano Free (ADR-0022): `scripts/backup/backup-db.ps1` (pg_dump de `app` e `auth` cifrado com gpg, sem cópia em claro no disco) e `restore-db.ps1` (num projeto de teste, recusa a produção), com os equivalentes em bash `backup-db.sh`/`restore-db.sh` para macOS e Linux, procedimento em `docs/backup.md`. Critérios: (1) scripts sem erros de sintaxe e proteções a funcionar; (2) primeira cópia feita pelo dono; (3) primeiro teste de restauro num projeto separado com as contagens iguais | 4 | Em testes (critério 1 verificado nos dois sistemas: a partir de 2026-11-20 há também `backup-db.sh`/`restore-db.sh` para macOS e Linux, com 19 testes em `test-backup-scripts.sh`; critério 2 cumprido a 2026-11-20 com a primeira cópia real, verificada por SHA-256 e AES-256; falta o critério 3, o restauro num projeto Supabase de teste) |
| T-BE-10 | Plano de resposta a incidentes (regra 11, «escrito antes do lançamento»): `docs/incident-response.md` com gravidade, fases, interruptores de emergência, 9 cenários (segredo exposto com tabela de rotação, conta comprometida, fuga de dados, abuso do envio, vulnerabilidade, indisponibilidade, perda de dados, força bruta, cartão perdido), comunicação e registo/revisão. Critérios: (1) cada ação referida existe no sistema (verificado: transições dos cartões, remoção de membros, efeitos da rotação do `IP_HASH_SECRET`); (2) o dono preenche os contactos (secção 1); (3) primeira simulação de mesa antes da fase 5 | 4 | Em revisão (critério 1 verificado; 2 e 3 dependem do dono) |
| T-BE-11 | Testes de isolamento entre empresas (regra 2; critério de saída da fase 2): `common/isolation.integration.test.ts` (15 testes) — RLS sozinha nas 8 tabelas por empresa (consultas sem filtro no contexto da A não veem a B; escritas sobre a B afetam 0 linhas; inserir na B é recusado), membros (lista só da própria empresa; mudar papel/remover da B dá 404 sem chamar o Supabase Auth), empresas (company_admin recebe 403 pelo papel) e uploads (B não envia nem consome ficheiros da A). Junta-se a `panel`, `cards`, `profiles` e `contact-sending`. Critério: suíte de integração completa a passar contra o Supabase real | 2 | Concluída (2026-11-19: 158/158 com `DB_INTEGRATION=1`) |
| T-BE-12 | Reposição do MFA por um administrador (ADR-0023; o ADR-0016 deixou-a pendente): permissões `members.resetMfa` (company_admin) e `companies.resetAdminMfa` (platform_admin); `POST /api/members/:id/mfa-reset` (posse por `id`+`company_id`, 404 entre empresas, 409 no próprio) e `POST /api/members/admin-mfa-reset` (por email, só o papel company_admin, 404 comum a «não existe» e «outro papel»); apaga os fatores verificados no Supabase (que termina as sessões), 409 `mfa_not_enabled` sem nada a repor, auditoria `member.mfa_reset`; ecrã de Membros (confirmação) e diálogo na página de Empresas. Critérios: (1) cada âmbito só faz o seu (403 cruzado); (2) isolamento entre empresas; (3) a service_role fica no `SupabaseAdminService`; (4) testes nos três pacotes | 2 | Concluída (2026-11-20: 19 testes novos — 1 shared, 5 api, 13 web; o teste de isolamento contra o Supabase real está escrito mas ainda não foi executado) |
| T-BE-13 | Verificação da borda em produção e o IP como identidade (ADR-0025): `scripts/check-production.sh` (26 verificações pelos dois caminhos — cabeçalhos, CORS fechado, redireção de http, página pública neutra com `noindex`, ausência de stack traces, 401 sem sessão, TRACE recusado, limite do corpo; `--rate-limits` para os testes que geram 429); cabeçalhos e leitura do corpo extraídos para `common/{security-headers,request-body}.ts` com testes; limite de eventos por cartão (`PUBLIC_EVENTS_PER_CARD`). Critérios: (1) o script corre contra a produção e todas as verificações passam; (2) cada defeito encontrado é corrigido com um teste que o apanha; (3) o risco do IP forjável está declarado com o impacto por endpoint | 4 | Em testes (2026-12-10, primeira execução contra produção depois do deploy: **26 das 26 verificações de borda passam**. Com `--rate-limits`, 3 falham e revelaram o defeito da T-BE-22; a secção 8 foi reescrita para medir *quantos* pedidos passam, porque ver um 429 não distinguia um limite por cliente de um limite por IP de proxy. Critérios 2 e 3 cumpridos; o critério 1 fica aberto enquanto a T-BE-22 não fechar) |
| T-BE-14 | Procedimento de gravação dos chips NFC (regra 4; ADR-0026): `docs/gravacao-dos-chips.md` (chip, aplicação, um só registo URI, gravar→testar→bloquear, verificação do bloqueio, lote, o que o bloqueio não protege, problemas comuns) e `chipUrl` montado no servidor com `PUBLIC_APP_URL`, em vez de `window.location.origin`. Critérios: (1) o endereço mostrado no painel não depende da aba onde o painel está aberto, com teste nos dois lados; (2) o procedimento cobre toda a família NTAG21x e duas aplicações, para não depender de um fornecedor; (3) o primeiro chip gravado e bloqueado pelo dono, com a página a abrir num telefone que nunca teve a aplicação de gravação | 3 | Em testes (2026-12-02: critérios 1 e 2 cumpridos, com 5 testes novos; o critério 3 é do dono e **só depois do domínio próprio** — o endereço fica no chip para sempre) |
| T-BE-15 | Papel e empresa a partir de `app.users`, fase A (ADR-0027): migração `0006_espelho_de_users.sql` (alinha o espelho com o `app_metadata`, preserva `name` e `status`, não falha com empresas inexistentes, e relata as contas que precisam de decisão humana) e `scripts/test-migrations.sh` (aplica todas as migrações a um PostgreSQL limpo, duas vezes, e verifica a regra 3). Critérios: (1) a migração é idempotente e cobre o platform_admin, que é o caso que trancaria o acesso; (2) todas as migrações aplicam e reaplicam sem erro; (3) RLS ativa e políticas só para o `app_backend`; (4) o dono aplica a 0006 e o relatório vem vazio ou resolvido | 2 | Em testes (2026-12-04: critérios 1 a 3 verificados, 16 verificações a passar num PostgreSQL 17 local e no job `migrations` do CI; o critério 4 é do dono. **Fase B feita pela T-BE-20 a 2026-12-09**) |
| T-BE-20 | Papel e empresa a partir de `app.users`, fase B (ADR-0027): migração `0007_app_users_fonte_do_papel.sql` (política `users_self_read` em `app.users`, SELECT-only, `id = nullif(current_setting('app.user_id', true), '')::uuid`); `DbContext` com `userId?` opcional e `runInContext` a definir `app.user_id` na transação; `SessionService.toSession` passa a ler `app.users` (papel/empresa/nome) em vez do `app_metadata` e devolve `null` sem linha; `AuthController.login`, `MfaController.verify/confirm` e `AccountController.updateAccount` tratam `null` como sessão negada, com `invalid_credentials` genérico no login (cookies apagados, sessão revogada no Supabase, razão em auditoria). Critérios: (1) a migração é idempotente, SELECT-only e com mutação de controlo no `test-migrations.sh`; (2) sem linha em `app.users` o login é recusado com a mesma mensagem genérica de uma palavra-passe errada; (3) em divergência entre `app_metadata` e `app.users`, o espelho ganha; (4) nenhum endpoint existente quebra (o `userId` é opcional no `DbContext`); (5) o dono aplica a 0007 ANTES de o deploy entrar em produção | 2 | Em revisão (2026-12-09: critérios 1 a 4 verificados — 671 testes unitários a passar, 45/46 integração, 36/36 do `test-migrations.sh` com 5 verificações novas na secção 9, 8 testes novos no `session.service.test.ts` e correspondentes no `auth.controller.test.ts`/`mfa.controller.test.ts`/`database.service.test.ts`; o critério 5 é do dono e está documentado no cabeçalho do `supabase/aplicar-pendentes.sql`) |
| T-BE-16 | Testes de integração sem Supabase (ADR-0028): `scripts/lib/postgres-temporario.sh` (cluster temporário e substituto mínimo do Supabase, partilhado com `test-migrations.sh`), `scripts/test-integration.sh` (migra, verifica que a ligação da aplicação é com `app_backend` e corre os sete ficheiros de integração), `apps/api/src/test/integration.ts` (`testAccounts()` para as linhas de `auth.users` — Supabase Auth ou ligação privilegiada local — e `fakeStorage()` em memória) e `sslOptions()` no `DatabaseService` (TLS obrigatório, exceto loopback fora de produção). O `uploads.integration.test.ts` passou a dois blocos: máquina de estados e processamento (sempre) e ida e volta por HTTPS ao Storage (só com service_role). O job `migrations` do CI corre os dois scripts. Critérios: (1) os testes de isolamento entre empresas correm sem `.env` e sem segredos, em qualquer máquina e no CI; (2) a ligação da aplicação é com `app_backend`, não com o superutilizador, e o script falha se não for; (3) o TLS só se dispensa com loopback **e** fora de produção, com testes nas quatro combinações; (4) o canal administrativo dos testes está isolado da aplicação e o que não se consegue provar localmente está declarado | 2 | Concluída (2026-12-04: **45 dos 46 testes de integração a passar** contra um PostgreSQL 17 local, incluindo todos os casos de isolamento entre empresas e o da reposição do MFA, que nunca tinha sido executado; 4 testes novos ao `sslOptions`. As asserções novas sobre a quarentena e a imagem publicada confirmadas por duas mutações. Critério de saída da fase 2 passa a ser verificado no CI) |
| T-BE-17 | Stack local completo em Docker e imagens de deploy (ADR-0029): `docker-compose.yml` com seis serviços (PostgreSQL 17 com os papéis do Supabase, **Supabase Auth/GoTrue a sério**, gateway nginx com a rota `/auth/v1`, aplicação das migrações, backend e frontend), `docker/{api,web}.Dockerfile` (imagens base fixadas por digest, `--frozen-lockfile`, sem segredos, sem privilégios), `docker/web-{nginx,security-headers}.conf` (a CSP e os cabeçalhos de produção), `scripts/docker-local.sh` (levanta e verifica), `scripts/docker-verificar.sh` + `scripts/docker/verificar.mjs` (99 verificações funcionais contra o stack de pé: CSRF, cookies, RBAC, MFA de ponta a ponta, isolamento entre empresas, ciclo de vida do cartão, VCF, eventos, uploads, email e privilégios do `app_backend`), `scripts/docker/{gerar-chaves.mjs,criar-administrador.mjs}` (chaves por máquina em `.docker/env`; a primeira conta de administrador), `DATABASE_SSL` no `sslOptions()` recusado em produção, e `apps/web/content-security-policy.ts` com o teste `src/test/security-headers.test.ts` a comparar as três cópias da CSP. Critérios: (1) o login e o painel funcionam contra o backend real, fora de produção; (2) nenhum segredo no repositório e o gitleaks limpo; (3) a ligação da aplicação é com `app_backend`, sem BYPASSRLS e sem políticas para anon/authenticated, verificado pelo script; (4) `DATABASE_SSL=disable` impede o arranque com `NODE_ENV=production`; (5) a CSP do Vercel, do Vite e do nginx não podem divergir sem um teste falhar; (6) a verificação funcional é repetível e as suas afirmações falham quando a propriedade que medem deixa de valer | 3 | Em desenvolvimento (2026-12-08: critérios 1 a 6 verificados — 99 verificações funcionais a passar, as três do bloco da base de dados confirmadas por mutação (conceder os privilégios fá-las falhar), e duas execuções seguidas a passar. Falta o job `images` correr no CI, o que depende do pull request) |
| T-BE-18 | Substitutos locais do Storage e do email (ADR-0030), para a plataforma funcionar inteira sem chaves externas: `apps/api/src/uploads/object-store.ts` (interface `ObjectStore` de três métodos, `LocalObjectStore` em disco, `isSafeObjectPath`), `apps/api/src/uploads/local-images.controller.ts` (rota pública `/api/public/images/:purpose/:file`, só leitura, nome validado duas vezes, `StreamableFile`), `EMAIL_TRANSPORT=ficheiro` no `EmailService` (escreve o `.html` e o `.vcf` em vez de chamar o Resend), as quatro variáveis em `config/env.ts` recusadas em produção, as montagens `.docker/uploads` e `.docker/emails` no compose, e a secção 8 de `scripts/docker/verificar.mjs`. Critérios: (1) a foto de perfil percorre pedido, bytes, re-codificação, publicação e consumo único no stack local, e serve-se como WebP verdadeiro; (2) um SVG disfarçado de PNG continua a ser recusado pelos magic bytes; (3) um nome fora do padrão, um fim fora da lista fechada ou uma travessia (`..`) não servem nada e não escrevem nada; (4) o envio por email é aceito sem `RESEND_API_KEY` e fica em ficheiro, com o destinatário mascarado no histórico; (5) `UPLOADS_DRIVER=local` e `EMAIL_TRANSPORT=ficheiro` impedem o arranque com `NODE_ENV=production`, e um driver local sem pasta também; (6) o endereço público da imagem é um caminho na mesma origem, aceito por `toSafeImageUrl` | 3 | Concluída (2026-12-08: 194 testes unitários da API, 86 verificações funcionais contra o stack, e o caminho do utilizador verificado num Chromium a sério contra o stack — escolher ficheiro, recortar e guardar no painel, com a foto a aparecer no editor e na página pública em 512 px WebP, sem erros de consola. Um defeito próprio encontrado pela verificação dos bytes: um `Buffer` devolvido de um controlador saía serializado como JSON) |
| T-BE-19 | O stack local sem dados de demonstração e com o Storage/email verdadeiros possíveis (ADR-0031): `scripts/docker-local.sh` deixa de semear empresas, perfis, cartões e contas e passa a criar só o primeiro `platform_admin` (`scripts/docker/criar-administrador.mjs`, idempotente, com a palavra-passe pedida no terminal ou em `ADMIN_PASSWORD` e nunca escrita em ficheiro); `scripts/docker/verificar.mjs` ganha uma secção 0 que cria a conta de plataforma, configura-lhe o MFA e cria duas empresas **pela API**, usando as contas que o backend convidou; `SUPABASE_STORAGE_URL` e `SUPABASE_STORAGE_SERVICE_ROLE_KEY` permitem o Storage verdadeiro com o Auth local; `loadEnv` passa a tratar uma variável vazia como não definida. Critérios: (1) a base de dados arranca sem empresas, perfis, cartões nem contas fictícias; (2) a verificação funcional não depende de nada semeado e apaga tudo o que cria; (3) sem o segundo fator o `platform_admin` não cria empresas; (4) criar a empresa convida o administrador dela, com o papel escrito pelo servidor; (5) o gatilho append-only do `audit_logs` fica ligado depois da limpeza; (6) com `UPLOADS_DRIVER=supabase` e `SUPABASE_STORAGE_URL`, o Auth continua a ser o local | 3 | Concluída (2026-12-08: base de dados vazia confirmada por SQL depois de duas execuções seguidas da verificação — `empresas=0 perfis=0 cartoes=0 contas=1`; 99 verificações funcionais a passar; 200 testes unitários da API) |
| T-BE-21 | Desativar empresas sem as apagar: migração `0009_company_status.sql` (coluna `status` em `app.companies` com default `active`, index parcial em `inactive`, filtro em `public_cards` por empresas ativas, nova política `companies_self_read` para o `SessionService` ler o estado da empresa durante o `readMirror`, nova ação `company.status_changed` na lista fechada do `audit_logs`); shared schemas (`companyStatusSchema`, `status` em `companySchema` e opcional em `companyUpdateRequestSchema`); backend (`SessionService.readMirror` com LEFT JOIN em `app.companies` e `toSession` a negar quando a empresa é `inactive`, exceto `platform_admin`; `CompaniesController.update` regista `company.status_changed` com `{from, to}` em metadata); frontend (coluna `Estado` com badge, botão «Desativar/Reativar» por linha com `ConfirmDialog` e toast). Critérios: (1) a migração é idempotente e `test-migrations.sh` tem secção 11 com mutação de controlo; (2) um membro de empresa `inactive` perde sessão imediatamente, com `invalid_credentials` genérico; (3) a vista pública devolve 404 para os cartões da empresa inativa, inalterado para as outras; (4) `platform_admin` continua a entrar e a ver a empresa para reativar; (5) a mudança de estado fica em auditoria com os dois valores | 2 | Em revisão (2026-12-09: critérios 1 a 5 cumpridos — 213 testes do backend, 372 do frontend, 44 verificações no `test-migrations.sh` com 8 novas na secção 11; migração aplicada em produção a 2026-12-09 e verificada por quatro consultas diretas ao Supabase real; falta o deploy do código) |
| T-BE-22 | **O IP do cliente em produção: os limites por IP não valem por cliente.** Medido a 2026-12-10 contra produção, depois do deploy: pelo frontend, 250 pedidos à página pública em 13 s passam **todos**, sem um único 429; direto à API passam 224 e só então aparecem 429, ou seja cerca de 4 cestos de 60. O código está correto (o teste unitário do limite passa e o stack local devolve 429), o limitador funciona — o que está errado é a **chave**: o `clientIp(req)` devolve o IP de um proxy e não o do cliente, porque o `trust proxy` (`TRUST_PROXY_HOPS`, default 1, blueprint 2) não corresponde à cadeia real de proxies. Pelo Vercel a cadeia é cliente → Vercel → borda do Render → app, e um único número de saltos não pode estar certo para esse caminho e para o acesso direto ao mesmo tempo. Afeta a regra 4 (60/min na página pública), a metade por IP da regra 1 (5 tentativas/min de login e de recuperação — **a metade por email continua a funcionar e é a que protege uma conta concreta**) e a fiabilidade da regra 6 (a deduplicação de 30 min é por `(cartão, tipo, hash do IP)`: com o IP do proxy, visitantes distintos colapsam ou multiplicam-se, e a contagem de visualizações fica errada nos dois sentidos). O ADR-0025 já aceitou o risco **no acesso direto ao Render**; o caminho pelo Vercel não está coberto e é o que os utilizadores usam. Decisão pendente do dono, duas opções: (a) acertar o `TRUST_PROXY_HOPS` no painel do Render e confirmar com o script — barato, mas um número fixo continua a não servir os dois caminhos; (b) entrada única de confiança, com o rewrite do Vercel a pôr um cabeçalho secreto que a API exige, o que torna a cadeia determinística e retira o acesso direto (precisa de ADR). Critérios: (1) `check-production.sh --rate-limits` passa nas 4 verificações da secção 8, com os aceites ≈ 60 e não ≈ 250; (2) o limite de 5 tentativas de login por minuto por IP é observável em produção; (3) a escolha fica num ADR com o impacto por endpoint; (4) a secção STRIDE da T-BE-05 deixa de afirmar proteção por IP onde ela não existe | 4 | **Não iniciada** (defeito aberto; diagnóstico fechado, correção dependente da decisão do dono) |
| T-BE-07 | OWASP ZAP em staging e aprovação manual para produção (regra 10; critério de saída da fase 4: ZAP sem alertas altos) | 4 | Bloqueada (não há ambiente de staging nem projeto Supabase de staging) |
| T-BE-04+ | Módulos de domínio (empresas, membros, cartões, perfis, partilha, envio, estatísticas, temas, auditoria) sobre o contrato do ADR-0004 | 2–3 | Concluída (todos os endpoints do ADR-0004 no backend real; isolamento em T-BE-11) |

Critério de saída da fase 1 (CLAUDE.md): nenhum endpoint responde sem autenticação, exceto os `@Public()`. O guard global já o garante; falta a autenticação real (T-BE-02).

### Modelação de ameaças (STRIDE) da página pública (T-BE-05)

| Ameaça | Risco | Mitigação |
|--------|-------|-----------|
| Spoofing | Adivinhar tokens para descobrir cartões | Tokens de 128 bits aleatórios; o mesmo 404 para tudo. **O limite de 60 pedidos/min por IP não conta como mitigação:** medido em produção a 2026-12-10, não vale por cliente em nenhum dos dois caminhos (T-BE-22) — pelo Vercel passam 250 pedidos seguidos sem um 429. O ADR-0025 já previa isto no acesso direto, onde o IP é escolhido pelo cliente; o caminho pelo frontend é um defeito por corrigir. **O que protege é a entropia do token**, e só ela |
| Tampering | Inflacionar estatísticas | Lista fechada de eventos; deduplicação de 30 min por cartão, tipo e hash do IP; empresa resolvida no servidor; **120 eventos/min por cartão, independentes do IP** (ADR-0025) |
| Repudiation | — | Eventos com data; o `contact_sent` só é registado pelo backend |
| Information disclosure | Expor campos privados ou o estado do cartão | Vista `public_cards` (só ativos e campos públicos); `toPublicCard` filtra e valida; o `company_id` não sai; 404 neutro sem cache |
| Denial of service | Inundar a página ou a base de dados | Rate limit; cache de 60 s; entradas mal formadas recusadas sem consultar a base de dados; `statement_timeout` de 10 s; corpo do pedido limitado a 100 KB com 413 (regra 7). **O limite por IP não é defesa contra inundação** (T-BE-22, medido a 2026-12-10): pelo acesso direto é contornável com IP forjado, risco já aceite pelo ADR-0025, e pelo frontend não chega a aplicar-se. Ficam a cache de 60 s, o `statement_timeout` e o limite de 120 eventos/min **por cartão**, que é independente do IP e esse funciona |
| Elevation of privilege | Ler outras empresas pela página pública | Leitura sem contexto só pela vista; RLS nas tabelas; `app_backend` sem BYPASSRLS |

## Pressupostos

Pontos em que as fontes são omissas. Foram assumidos para não bloquear o trabalho e ficam à espera de confirmação.

| ID | Pressuposto | Impacto se mudar |
|----|-------------|------------------|
| P-01 | Os endpoints não listados em «Endpoints principais» (sessão, CSRF, sub-rotas de MFA, conta, histórico do cartão) seguem o contrato provisório do ADR-0004 | Ajuste em `src/shared/api` e em `src/mocks` |
| P-02 | O tema é parte do recurso perfil e grava-se por `PATCH /api/profiles/:id` | Ajuste em `features/themes` |
| P-03 | Temas são geridos por `company_admin` e `company_editor`; o `profile_owner` edita o seu perfil mas não o tema | Uma linha na matriz de permissões |
| P-04 | O `profile_owner` não vê a lista de cartões; envia o contacto a partir do seu perfil | Uma linha na matriz de permissões |
| P-05 | O nome do perfil é sempre público; os restantes campos têm interruptor de visibilidade | Schema do perfil |
| P-06 | O `platform_admin` não tem empresa na sessão e não gere cartões, perfis nem membros | Matriz de permissões |
| P-07 | A interface não inclui eliminar empresas, cartões nem perfis, por não constar do prompt do frontend | Novos ecrãs |
| P-08 | Não foram encontrados ecrãs exportados do Google Stitch; o design segue shadcn/ui sóbrio | Revisão visual |
| P-09 | O primeiro administrador de uma empresa é convidado pelo `adminEmail` de `POST /api/companies`; não há registo público | Schema de criação de empresa e handler |
| P-10 | O dono de um perfil é atribuído por `ownerUserId`, só por `company_admin` (permissão `profiles.assignOwner`) | Matriz de permissões e editor de perfil |
| P-11 | Um cartão só pode ser ativado com perfil associado, e o perfil não pode ser desassociado de um cartão ativo | Ações do cartão e handler |

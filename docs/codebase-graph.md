# NFC Business — Grafo do código

Atualizado em 2026-12-02. Mapa dos módulos, ficheiros principais, endpoints, tabelas e dependências. Cada relação está marcada como **confirmada** (existe no código ou num ADR aceite) ou **inferida** (prevista, ainda sem código, ou à espera de confirmação do backend). Antes de alterar código partilhado, consulta aqui quem depende dele e que testes repetir.

## 1. Pacotes

| Pacote | Caminho | Papel | Estado |
|--------|---------|-------|--------|
| `@nfc-business/shared` | `packages/shared` | Contrato partilhado entre frontend e backend: constantes, validadores, links, permissões, contraste, imagens, vCard e schemas Zod | Confirmado (91 testes) |
| `@nfc-business/web` | `apps/web` | Frontend: página pública, painel e API simulada | Confirmado (308 testes; faltam axe e Playwright, T-FE-26/27) |
| `@nfc-business/api` | `apps/api` | Backend NestJS (BFF): única parte que fala com o Supabase e o email | Confirmado (todos os endpoints do ADR-0004; 119 testes + 45 de integração com `DB_INTEGRATION=1`) |

## 2. Pacote partilhado (`packages/shared/src`)

| Ficheiro | Exporta | Usado por (confirmado) |
|----------|---------|------------------------|
| `constants.ts` | `ROLES`, `MEMBER_ROLES`, `MFA_REQUIRED_ROLES`, `CARD_STATUSES`, `CARD_ACTIONS`, `CARD_TRANSITIONS`, `CARD_HISTORY_ACTIONS`, `PUBLIC_EVENT_TYPES`, `CONTACT_TYPES`, `SHARE_CHANNELS`, `SOCIAL_PLATFORMS`, `THEME_TEMPLATES`, `DEFAULT_THEME`, `UPLOAD_MIME_TYPES`, `UPLOAD_PURPOSES`, `RATE_LIMIT_SCOPES`, `DEFAULT_PHONE_PREFIX`, `LIMITS`, `AUDIT_ACTIONS`, `SERVICES` (T-BE-25), `CARD_UNIT_STATUSES` (T-BE-26) | `validators.ts`, `schemas/*`, `permissions.ts`, `images.ts`, `apps/web/src/shared/api/{client,errors,endpoints}.ts`, `apps/web/src/shared/i18n/{errors,validation}.ts`, `apps/web/src/mocks/**` |
| `validators.ts` | `isE164`, `normalizePhone`, `isEmail`, `parseHttpsUrl`, `isHttpsUrl`, `isAllowedSocialUrl`, `isCardToken`, `isSlug`, `isHexColor`, `containsLink`, `containsHtml`, `isSingleLineText`, `isMultilineText`, `isValidNote` | `schemas/*`, `links.ts`, `apps/web/src/mocks/{vcard,handlers/profiles,handlers/public}.ts` |
| `links.ts` | `buildCardUrl`, `buildProfileUrl`, `toSafeHttpsUrl`, `toSafeImageUrl`, `buildTelUrl`, `buildWhatsAppUrl`, `buildSmsUrl`, `buildMailtoUrl`, `buildMapsUrl`, `formatPhoneDisplay`, `maskEmail`, `maskPhone`, `maskRecipient`, `buildShareMessage` | `apps/web/src/mocks/{seed,handlers/contact-shares}.ts`; página pública e envio de contacto (inferido) |
| `permissions.ts` | `PERMISSIONS`, `PERMISSION_SERVICE` (serviço de que cada permissão depende, `Record` exaustivo), `AccessContext`, `can({role, services}, permission)` — **papel ∩ serviços contratados** (T-BE-25, ADR-0034) —, `permissionsOf`, `permissionsOfRole`, `servicesOfRole`, `requiresMfa`. Permissões novas: `inventory.manage` (T-BE-26) e `access.manage`/`access.view` (T-BE-27), as três estruturais (`PERMISSION_SERVICE` a `null`) | `apps/web/src/mocks/{domain,handlers/http,handlers/auth,handlers/profiles,handlers/analytics}.ts`; menu e guards do painel (inferido) |
| `contrast.ts` | `meetsContrast`, `CONTRAST_AA_TEXT`, `CONTRAST_AA_LARGE` | `schemas/profiles.ts`; editor de temas (inferido) |
| `images.ts` | `detectImageType`, `isUploadMimeType`, `IMAGE_SIGNATURE_BYTES` | `apps/web/src/mocks/handlers/uploads.ts`; validação de uploads no cliente (inferido) |
| `schemas/common.ts` | `idSchema`, `emailSchema`, `phoneSchema`, `httpsUrlSchema`, `hexColorSchema`, `dateTimeSchema`, `dateSchema`, `passwordSchema`, `personNameSchema`, `paginationQuerySchema`, `paginatedSchema`, `apiErrorSchema` | restantes schemas, `apps/web/src/mocks/handlers/http.ts` |
| `schemas/auth.ts` | sessão, login, MFA, recuperação, convite, conta, palavra-passe, sessões | `apps/web/src/shared/api/session.ts`, `apps/web/src/mocks/handlers/auth.ts` |
| `schemas/companies.ts` | empresas e membros | `apps/web/src/mocks/handlers/{companies,members}.ts` |
| `schemas/cards.ts` | cartões (com `chipUrl`, montado no servidor — ADR-0026) e histórico | `apps/web/src/mocks/handlers/cards.ts`, `apps/api/src/cards/cards.controller.ts` |
| `schemas/profiles.ts` | perfis, contactos, redes, tema, vista pública, eventos públicos, uploads | `apps/web/src/mocks/handlers/{profiles,uploads,public}.ts`, `apps/web/src/mocks/vcard.ts` |
| `schemas/contact-shares.ts` | envio de contacto e histórico | `apps/web/src/mocks/handlers/contact-shares.ts` |
| `schemas/inventory.ts` | **Inventário de cartões físicos** (T-BE-26, ADR-0035): `lotReferenceSchema`, `serialSchema` (texto, não número), `serialListSchema` (1–500 de cada vez, dentro do limite de 100 KB da regra 7), `cardUnitSchema`, `cardLot*Schema`, `cardAssignmentSchema` (o que o cliente vê: série e lote, sem ids da plataforma), `cardUnitLinkRequestSchema`, `cardPassportSchema` (com `unit` anulável) | `apps/web/src/mocks/handlers/inventory.ts`, `apps/api/src/inventory/inventory.controller.ts`, `apps/api/src/cards/cards.controller.ts`, `apps/web/src/features/{inventory,cards}/queries.ts` |
| `schemas/access.ts` | **Acesso delegado** (T-BE-27, ADR-0036): `grantReasonSchema` (10–300 caracteres, texto simples), `grantHoursSchema` (1–168), `accessGrantSchema` (com `active` calculado no servidor), `accessGrantCreateRequestSchema` | `apps/web/src/mocks/handlers/access.ts`, `apps/api/src/access/access-grants.controller.ts`, `apps/web/src/features/access/queries.ts` |
| `schemas/analytics.ts` | estatísticas e auditoria | `apps/web/src/mocks/handlers/{analytics,audit}.ts` |

Testes: `*.test.ts` ao lado de cada ficheiro e `schemas/schemas.test.ts`.

## 3. Frontend (`apps/web`)

### 3.1 Configuração

| Ficheiro | Papel | Depende de |
|----------|-------|------------|
| `vite.config.ts` | Vite e Vitest; CSP do `preview` (ADR-0006); constante `__API_MOCKING__`; plugin do worker do MSW (ADR-0009); alias `@` | `mocks-static/mockServiceWorker.js`, `src/test/setup.ts` |
| `tsconfig.json`, `tsconfig.node.json` | Tipos do browser e de Node (config, e2e, `mocks/{totp,credentials}.ts`, `styles/tokens.test.ts`) | `../../tsconfig.base.json` |
| `playwright.config.ts` | Testes de ponta a ponta (ADR-0024): projetos `desktop` e `mobile-360`, `webServer` com `build:e2e` + `preview` (CSP de produção), `retries: 1` e relatório HTML no CI | `e2e/**`, `package.json` (`build:e2e`, `preview`) |
| `index.html`, `public/favicon.svg`, `src/styles/index.css` | Casca HTML e estilos Tailwind; os tokens de cor dos dois temas | `src/styles/tokens.test.ts` verifica o contraste de todos os pares |
| `src/vite-env.d.ts` | Declara `__API_MOCKING__` | — |
| `eslint.config.mjs` (raiz) | Regras de segurança (`react/no-danger`, armazenamento do browser, `no-console`) e fronteira do bundle da página pública (ADR-0003) | — |

### 3.2 `src/shared` (confirmado)

| Ficheiro | Exporta | Depende de | Usado por |
|----------|---------|------------|-----------|
| `api/endpoints.ts` | `endpoints` (todos os caminhos `/api/*`, ADR-0004) | `shared/constants` (tipo) | `api/client.ts`, `api/session.ts`; features (inferido) |
| `api/client.ts` | `apiFetch`, `refreshSession` | `api/csrf.ts`, `api/endpoints.ts`, `api/errors.ts`, `api/events.ts`, `shared/constants` | `api/session.ts`, `lib/parsed-api.ts`; features (inferido) |
| `api/csrf.ts` | `getCsrfToken`, `setCsrfToken` (só em memória, ADR-0005) | — | `api/client.ts` |
| `api/errors.ts` | `ApiError`, `isApiError`, `hasStatus` | `shared/constants` | `api/client.ts`, `lib/parsed-api.ts`, `i18n/errors.ts` |
| `api/events.ts` | `onUnauthorized`, `emitUnauthorized` | — | `api/client.ts`; guard do painel (inferido) |
| `api/session.ts` | `loadSession` (usa `refreshable`) | `api/client.ts`, `api/endpoints.ts`, `shared/schemas` (tipos) | arranque do painel e página pública (inferido) |
| `lib/parsed-api.ts` | `apiParsed` (resposta validada por schema; só no painel) | `api/client.ts`, `api/errors.ts`, `zod` | features do painel (inferido); sem testes próprios |
| `lib/cn.ts` | `cn` | `clsx`, `tailwind-merge` | componentes do painel (inferido) |
| `i18n/errors.ts` | `errorTexts`, `errorMessage` | `shared/constants`, `api/errors.ts`, `i18n/format.ts` | painel (inferido) |
| `i18n/format.ts` | datas, números e durações em `pt-MZ` (ADR-0008) | — | `i18n/errors.ts`; painel (inferido) |
| `i18n/public.ts` | `publicTexts` (sem dependências, ADR-0003) | — | página pública (inferido) |
| `i18n/validation.ts` | `validationMessage` (código do schema → texto) | `shared/constants` | formulários (inferido) |

Testes: `api/client.test.ts` (23 testes, `fetch` substituído por `vi.stubGlobal`).

### 3.3 API simulada (`src/mocks`, confirmado, ADR-0009)

| Ficheiro | Papel | Depende de |
|----------|-------|------------|
| `credentials.ts` | Contas, códigos de recuperação e tokens fictícios (também usado pelos e2e, em Node) | — |
| `totp.ts` | TOTP RFC 6238 (gerar, verificar, chave nova) | Web Crypto |
| `seed.ts` | Dados de demonstração determinísticos; `DB_VERSION` | `credentials.ts`, `shared/constants`, `shared/links` |
| `db.ts` | Tipos `Db*`, `getDb`, `resetDb`, `enablePersistence`, `loadDb`, `saveDb`, `nextId`, `randomToken` | `seed.ts` |
| `domain.ts` | `toSessionUser`, `recordAudit`, `startSession`, `endCurrentSession`, `endSessions`, `inviteUser`, `emailTaken`, `activeCardOf`, `bumpCounter`, `counterKey`, `civilDate`, `describeDevice` | `db.ts`, `shared/permissions` |
| `vcard.ts` | `buildVCard`, `escapeVCardText`, `foldLine` (vCard 4.0) | `shared/validators` |
| `vcf-download.ts` | `interceptVcfDownloads`, `downloadVcf`, `vcfLinkOf`, `isVcfPath` | `fetch` (intercetado pelo MSW) |
| `server.ts` | `server = setupServer(...handlers)` para o Vitest | `handlers/index.ts` |
| `browser.ts` | `startMockApi()` (persistência, worker, captura do VCF) | `db.ts`, `handlers/index.ts`, `vcf-download.ts`, `msw/browser` |
| `handlers/http.ts` | `route`, `fail`, `failure`, `json`, `noContent`, `readBody`, `readQuery`, `paginate`, `hitLimit`, `sessionUser`, `requireUser`, `requirePermission`, `requireCompany` | `db.ts`, `shared/permissions`, `msw`, `zod` |
| `handlers/testing.ts` | `useMockServer`, `signIn`, `signOut`, `api`, `errorCode`, `readJson`, `imageBytes`, `uploadImage` (só para testes) | `server.ts`, `db.ts`, `domain.ts` |
| `handlers/auth.ts` | `authHandlers` | `http.ts`, `domain.ts`, `totp.ts`, `credentials.ts` |
| `handlers/uploads.ts` | `uploadHandlers`, `consumeUpload` | `http.ts`, `shared/images` |
| `handlers/companies.ts` | `companyHandlers`, `toCompany` | `http.ts`, `domain.ts`, `uploads.ts` |
| `handlers/members.ts` | `memberHandlers`, `membersOf`, `toMember` | `http.ts`, `domain.ts` |
| `handlers/cards.ts` | `cardHandlers`, `toCard`, `profileNameOf` | `http.ts`, `domain.ts` |
| `handlers/profiles.ts` | `profileHandlers`, `toProfile`, `visibleProfiles`, `profileOr404`, `slugFor` | `http.ts`, `domain.ts`, `uploads.ts` |
| `handlers/contact-shares.ts` | `contactShareHandlers`, `toShare` | `http.ts`, `domain.ts`, `profiles.ts`, `shared/links` |
| `handlers/analytics.ts` | `analyticsHandlers`, `daysBetween` | `http.ts`, `domain.ts`, `cards.ts`, `profiles.ts` |
| `handlers/audit.ts` | `auditHandlers`, `toAuditEntry` | `http.ts`, `domain.ts` |
| `handlers/public.ts` | `publicHandlers`, `toPublicCard` | `http.ts`, `domain.ts`, `vcard.ts` |
| `handlers/index.ts` | `handlers` (todos, mais 404 para `/api/*`) | todos os anteriores |
| `src/test/setup.ts` | Liga `server.ts` ao Vitest; `cleanup`, `resetHandlers`, `resetDb` após cada teste | `server.ts`, `db.ts` |

Testes: `totp.test.ts`, `vcard.test.ts`, `vcf-download.test.ts`, `handlers/*.test.ts` (um por handler, mais `http.test.ts` e `index.test.ts`).

### 3.4 Casca do painel (`src/app` e base de UI, confirmado, T-FE-05)

| Ficheiro | Exporta | Depende de |
|----------|---------|------------|
| `main.tsx` | Entrada: arranca a API simulada (dev/e2e); ramifica por caminho — `/c/:token` e `/p/:slug` renderizam a página pública (import estático relativo de `features/public-card/mount`), o resto carrega o painel por `import()` | `./features/public-card/mount` (estático), `@/mocks/browser` e `@/app/entry` (por `import()`) |
| `app/entry.tsx` | `renderPanel` | `providers`, `query-client`, `router`, `session-events`, `theme` |
| `app/routes.tsx`, `app/router.ts` | `routes`, `createRouter` | guards, páginas de erro, `app-shell`, `legacy-redirects` |
| `app/legacy-redirects.tsx` | `RedirecionarEmpresas`: `/painel/empresas` e `/painel/empresas/<id>` reencaminhados para `/painel/clientes` depois de a secção mudar de nome (T-BE-28). A permissão é verificada na rota de destino | `react-router` |
| `app/guards.tsx` | `RequireAuth`, `RequireGuest`, `RequirePermission` | `session`, `session-events`, `error-pages`, `shared/permissions` |
| `app/app-shell.tsx` | `AppShell` (menu por papel, seletor de tema, terminar sessão) | `nav-items`, `session`, `theme-toggle`, `use-sign-out`, `shared/permissions` |
| `app/error-pages.tsx` | `ForbiddenPage`, `NotFoundPage`, `ServerErrorPage`, `SessionExpiredPage` | `session-events`, `i18n/panel/error-pages`, `ui/button` |
| `app/session.ts` | `useSession`, `useCurrentUser`, `usePermission` | `api/session`, `session-events`, `shared/permissions` |
| `app/session-events.ts` | `sessionQueryKey`, `isSessionExpired`, `clearSessionExpired`, `watchSession` | `api/events` |
| `app/query-client.ts` | `createQueryClient` (avisos nas mutações sem `inlineError`) | `ui/toast-store`, `i18n/errors` |
| `app/providers.tsx` | `Providers` (QueryClient + Toaster) | `ui/toaster` |
| `app/theme.ts`, `app/theme-toggle.tsx` | `initTheme`, `useTheme`, `set/getThemePreference`, `ThemeToggle` | `shared/lib/theme-preference` |
| `app/nav-items.ts`, `app/use-sign-out.ts` | `navItems`, `useSignOut` | `i18n/panel/nav`, `api/client`, `endpoints` |
| `shared/components/ui/{button,spinner,skeleton,toaster,toast-store}` | `Button`/`buttonVariants`, `Spinner`, `Skeleton`, `Toaster`, `toast` | `lib/cn`, `i18n/panel/common`, `@radix-ui/react-slot`, `class-variance-authority`, `lucide-react` |
| `shared/components/ui/{input,label,text-field,password-field,card,alert,qr-code}` | `Input`, `Label`, `TextField`, `PasswordField`, `Card*`, `Alert`, `QrCode` | `lib/cn`, `i18n/panel/common`, `lucide-react`, `uqr` (só `qr-code`) |
| `shared/components/ui/{dialog,confirm-dialog,page-header,badge,empty-state,error-state,table,pagination,select}` | `Dialog` (modal sem Radix) e `ConfirmDialog`, `PageHeader`, `Badge`, `EmptyState`, `ErrorState`, `Table*`, `Pagination`, `Select`/`SelectField` | `lib/cn`, `hooks/use-scroll-lock`, `i18n/{errors,panel/common}`, `lucide-react` |
| `shared/components/ui/{switch,textarea,color-field}` | `Switch` (role switch, sem Radix), `Textarea`/`TextareaField`, `ColorField` (seletor nativo + hex) | `lib/cn`, `i18n/panel/common`, `@nfc-business/shared/validators` (`color-field`) |
| `shared/hooks/{use-scroll-lock,use-debounced-value,use-document-title}` | hooks utilitários | `i18n/panel/common` (título) |
| `shared/lib/{qr,download}` | `qrSvgMarkup`, `downloadBlob`/`downloadText` | `uqr` (`qr`) |
| `shared/lib/image-validation` | `checkSizeAndType`, `checkImageFile` (medição injetável), `PHOTO_LIMITS`/`LOGO_LIMITS` | `@nfc-business/shared/{constants,images}` |
| `shared/lib/upload` | `uploadImage(blob, purpose)`: URL assinado e envio do ficheiro (perfis, temas e empresas) | `api/client`, `endpoints`, `lib/parsed-api`, `shared/schemas` |
| `shared/lib/csv` | `buildCsv`/`escapeCsvCell`: CSV com proteção contra injeção de fórmulas (exportação de estatísticas) | — |
| `shared/i18n/panel/*` | `commonTexts`, `navTexts`, `errorPageTexts`, `authTexts` | — |
| `shared/lib/theme-preference.ts` | tema em `localStorage` (única exceção) e classe `dark` | — |
| `test/utils.tsx` | `renderApp`, `renderWithProviders`, `makeTestClient` | `providers`, `routes`, `mocks/handlers/testing` |
| `test/axe.ts` | `expectNoAxeViolations`, `expectNoAxeViolationsInDarkMode`: corre o axe-core com as regras WCAG 2.2 A/AA e falha com as violações legíveis (ADR-0007: helper próprio, sem `jest-axe`). `color-contrast` desligado porque o jsdom não calcula cores (é medido nos e2e) | `axe-core` |

Testes: `app/{app-shell,error-pages,theme-toggle,session-events}.test.tsx`.

#### Testes de ponta a ponta — `apps/web/e2e/` (confirmado, ADR-0024)

Correm contra o **build** servido pelo `vite preview`, com a CSP de produção e a API simulada do modo
`e2e`. 27 testes × 2 projetos (`desktop`, `mobile-360`) = 54. Arranque: `pnpm --filter
@nfc-business/web test:e2e`; no CI, o job `e2e`.

| Ficheiro | Conteúdo | Depende de |
|----------|----------|------------|
| `e2e/fixtures.ts` | `test` (fixture `page` que falha com qualquer violação da CSP ou erro de JavaScript não tratado), `expectNoAxeViolations` (axe num browser real, **com** `color-contrast`), `openMenuIfCollapsed`, `signIn` | `@playwright/test`, `@axe-core/playwright`, `src/mocks/{credentials,totp}.ts` |
| `e2e/01-login-mfa.spec.ts` | Login com TOTP, código errado, mensagem genérica, terminar sessão, código seguinte depois de expirar | `fixtures` |
| `e2e/02-create-activate-card.spec.ts` | Criar cartão, token de 22 caracteres no endereço do chip, associar perfil, ativar, desativar com confirmação, bloqueio terminal | `fixtures` |
| `e2e/03-edit-profile.spec.ts` | Editar o perfil e ver a alteração na página pública, esconder campos, reordenar contactos por botões (WCAG 2.5.7), tema sem contraste não guarda | `fixtures` |
| `e2e/04-public-card.spec.ts` | Cartão ativo, endereço amigável, página neutra para tudo o que não é ativo, QR Code gerado no browser, VCF descarregado, visitante anónimo sem envio | `fixtures` |
| `e2e/05-send-contact.spec.ts` | Envio por email com destinatário mascarado, WhatsApp pelo `wa.me`, nota pessoal sem links, envio a partir da própria página pública | `fixtures` |

### 3.6 Funcionalidades (confirmado)

| Caminho | Conteúdo | Depende de | Tarefa |
|---------|----------|------------|--------|
| `features/auth/` (`auth-layout`, `from-state`, `use-url-token`, `schemas`, `login-page`, `mfa-verify-page`, `mfa-setup-page`, `recover-password-page`, `reset-password-page`, `accept-invite-page`) | Ecrãs de autenticação; substituem os `PlaceholderPage` das rotas de auth | `api/client`/`lib/parsed-api`, `endpoints`, `shared/schemas`, `shared/components/ui/*`, `app/session-events`, `react-hook-form`, `@hookform/resolvers/zod` | T-FE-06 |
| `features/public-card/` (`mount`, `public-card-page`, `parse-public-card`, `public-events`, `public-qr`) | Página pública leve (ADR-0003): fetch, estados, página neutra, ações saneadas, eventos, QR por `import()`, partilha e, para o dono com sessão, botão «Enviar o meu contacto» que carrega o painel de envio por `import()` (`@/features/contact-sending/public-send-panel`) | `api/client`, `endpoints`, `api/session` (dono), `i18n/public`, `@nfc-business/shared/{links,constants,contrast,validators}`, tipos de `/schemas`, `uqr` e `public-send-panel` (dinâmicos) | T-FE-10, T-FE-11 |
| `features/cards/` (`queries`, `cards-page`, `card-create-dialog`, `card-detail-page`, `card-status-badge`, `qr-download`) | Lista (pesquisa/filtro/paginação), criação, detalhe (chip URL, QR PNG/SVG, perfil, ações de estado, histórico) | `lib/parsed-api`, `endpoints`, `shared/schemas`, `shared/components/ui/*`, `app/session`, `shared/lib/{qr,download}` | T-FE-12/13 |
| `features/profiles/` (`queries`, `profiles-page`, `profile-create-dialog`, `profile-editor-page`, `theme-editor`, `sortable-list`, `photo-field`, `photo-crop-dialog`) | Lista (pesquisa/paginação/posse), criar (com dono opcional), editor (campos, visibilidade, contactos e redes reordenáveis por arrastar e por botões, fotografia com recorte, dono), editor de tema com contraste AA que bloqueia o guardar | `lib/parsed-api`/`api/client`, `endpoints`, `shared/schemas`, `shared/components/ui/{switch,textarea,color-field,...}`, `shared/lib/{image-validation,upload}`, `app/session`, `@dnd-kit/*`, `react-hook-form`, `@nfc-business/shared/{contrast,links,validators}` | T-FE-14/15/16 |
| `features/dashboard/` (`dashboard-page`) | Resumo dos últimos 30 dias (visitas, cliques, VCF, contactos enviados) e atalhos por papel, com «Enviar contacto» em destaque para o dono de perfil | `features/analytics/queries`, `app/session`, `shared/components/ui/*` | T-FE-21 |
| `features/analytics/` (`queries`, `stats-page`, `metric-line-chart`, `chart-geometry`) | Estatísticas: filtros (período, cartão e, para platform_admin, empresa), quatro gráficos de linha (pequenos múltiplos, SVG local, uma cor por gráfico, dica por ponto), tabela por cartão e exportação CSV protegida contra injeção de fórmulas. `useAnalyticsSummaryQuery`/`recentRange` partilhados com o dashboard | `endpoints`, `lib/parsed-api`, `shared/schemas`, `shared/lib/csv`, `shared/lib/download`, `app/session` | T-FE-21/22 |
| `features/inventory/` (`queries`, `inventory-page`) | **Inventário** (só `platform_admin`, permissão `inventory.manage`): lista de lotes com as contagens, registar lote com as séries coladas (uma por linha, `parseSerials`), painel do lote em linha com as unidades, e diálogos de atribuir a um cliente e de receber de volta | `lib/parsed-api`, `endpoints`, `shared/schemas`, `shared/components/ui/*`, `features/companies/queries` (lista de clientes), `react-hook-form` | T-BE-26 |
| `features/access/` (`queries`, `access-page`) | **Acessos delegados**: o operador concede (cliente, motivo, validade) e revoga; a própria organização vê as delegações sobre si, sem botões. A mesma página serve os dois, pela permissão (`access.manage` vs `access.view`) | `lib/parsed-api`, `endpoints`, `shared/schemas`, `app/session` (`usePermission`), `shared/components/ui/*` | T-BE-27 |
| `features/companies/` (`queries`, `companies-page`, `company-form-page`, `reset-admin-mfa-dialog`) | Empresas e clientes particulares (só platform_admin): repor o MFA de um administrador por email (ADR-0023), lista com contagens, tipo de cliente e estado, criar (convida o primeiro administrador por `adminEmail`; num particular o convite vai para o `contactEmail` — T-BE-24), editar; **serviços contratados** (T-BE-25: caixas por serviço, só o `platform_admin` as vê e escreve); cores da marca (`ColorField`) e logótipo (upload) | `lib/parsed-api`, `endpoints`, `shared/schemas`, `shared/components/ui/*`, `shared/lib/{image-validation,upload}`, `react-hook-form` | T-FE-19 |
| `features/members/` (`queries`, `members-page`, `invite-member-dialog`) | Membros (só company_admin): lista, convidar por email com papel, mudar papel (inline), repor o MFA e remover com confirmação; o próprio nunca se altera (self desativado) | `lib/parsed-api`/`api/client`, `endpoints`, `shared/schemas`, `shared/components/ui/*`, `app/session`, `react-hook-form` | T-FE-20 |
| `features/contact-sending/` (`queries`, `send-contact-form`, `contact-history`, `send-contact-page`, `public-send-panel`) | Envio por Email (API), WhatsApp (`wa.me`) e SMS (`sms:`), com perfil pré-selecionado, destinatário validado, nota, pré-visualização da mensagem e histórico com destinatário mascarado; o limite 429 aparece no formulário. `public-send-panel` embrulha o `SendContactForm` nos seus próprios providers para a página pública (T-FE-11), carregado por `import()` para ficar fora do bundle público | `lib/parsed-api`, `endpoints`, `shared/schemas`, `shared/components/ui/*`, `app/query-client` (painel público), `@nfc-business/shared/{links,validators,constants}`, `react-hook-form` | T-FE-17/18, T-FE-11 |
| `features/themes/` (`themes-page`) | Temas (company_admin e editor): escolher o perfil e editar o seu tema com o mesmo `ThemeEditor` do editor de perfil (modelo, cores com contraste AA que bloqueia o guardar, logótipo, pré-visualização) | `features/profiles/{queries,theme-editor}`, `app/session`, `shared/components/ui/*` | T-FE-23 |
| `features/account/` (`queries`, `account-page`) | Conta: dados pessoais (nome editável; email, papel e empresa só de leitura), alteração da palavra-passe com a atual e confirmação, estado da verificação em dois passos (ativar pela página `/configurar-mfa`; desativar só quando o papel não a exige) e sessões ativas com «terminar todas» (volta ao login) | `lib/parsed-api`/`api/client`, `endpoints`, `shared/schemas`, `shared/components/ui/*`, `app/{session,session-events}`, `react-hook-form` | T-FE-25 |
| `features/audit/` (`queries`, `audit-page`) | Auditoria (só administradores): tabela paginada (mais recentes primeiro) com filtros por ação, por autor (nome ou email, com debounce) e por intervalo de datas; estados de carregamento, vazio e erro | `lib/parsed-api`, `endpoints`, `shared/schemas`, `shared/components/ui/*`, `shared/hooks/use-debounced-value`, `@nfc-business/shared/constants` | T-FE-24 |

Testes: `features/auth/*.test.tsx`, `features/public-card/public-card-page.test.tsx`, `features/cards/*.test.tsx`, `features/profiles/{profiles-page,profile-editor-page,theme-editor,sortable-list,photo-crop-dialog}.test.tsx`, `features/contact-sending/send-contact-page.test.tsx`, `features/companies/companies-page.test.tsx`, `features/members/members-page.test.tsx`, `features/dashboard/dashboard-page.test.tsx`, `features/analytics/{stats-page,chart-geometry}.test.ts(x)`, `features/audit/audit-page.test.tsx`, `features/account/account-page.test.tsx`, `features/themes/themes-page.test.tsx`, `shared/lib/{image-validation,csv}.test.ts` (a mensagem de partilha é testada em `packages/shared/src/links.test.ts`). Regra do bundle público verificada no build (secção 6).

### 3.5 Planeado (inferido, sem código)

| Caminho | Conteúdo previsto | Tarefas |
|---------|-------------------|---------|
| `apps/web/e2e/`, `apps/web/playwright.config.ts` | Cinco fluxos principais contra o build com CSP | T-FE-27 |

Já feito, apesar de ter estado nesta lista: `apps/web/scripts/check-bundle-size.mjs` (T-FE-28), que o CI corre depois do build do frontend (job `quality`).

## 3.7 Backend (`apps/api`, confirmado — todos os módulos de domínio)

NestJS 11 com adaptador Express (ADR-0010). Fundação, ligação ao Supabase Auth (ADR-0011) e empacotamento executável com esbuild para deploy (ADR-0012) feitos. Build: `pnpm --filter @nfc-business/api build` → `dist/server.cjs` (arranque `node dist/server.cjs`). DI explícita (`@Inject`); serviços base no `CoreModule` global.

| Ficheiro | Papel | Depende de |
|----------|-------|------------|
| `src/main.ts` | Arranque: carrega o `.env` local (`process.loadEnvFile`), `helmet` (HSTS, CSP, Referrer-Policy, nosniff), `Permissions-Policy`, sem `X-Powered-By`, CORS fechado, prefixo `/api`, validação do ambiente | `@nestjs/core`, `@nestjs/platform-express`, `helmet`, `config/env` |
| `src/app.module.ts` | Módulo raiz: `HealthModule`, `SessionService`, `AuthGuard` global (`APP_GUARD`), `ApiExceptionFilter` global (`APP_FILTER`) | módulos e `common/*` abaixo |
| `src/config/env.ts` | `loadEnv` (Zod): valida o ambiente; normaliza `SUPABASE_URL` para a origem; Supabase obrigatório em produção | `zod` |
| `src/config/config.module.ts` | Módulo global que fornece a configuração validada pelo símbolo `ENV` | `config/env` |
| `src/supabase/supabase-auth.service.ts` | `SupabaseAuthService` (`getUser`, `signIn`) e `mapSupabaseUser` (papel/empresa do `app_metadata`) | `@supabase/supabase-js`, `config/env` |
| `src/common/auth.guard.ts` | `AuthGuard`: negar por defeito; só `@Public()` passa sem sessão (critério de saída da fase 1) | `@nestjs/core` (`Reflector`), `public.decorator`, `session.service` |
| `src/common/public.decorator.ts` | `@Public()` e `IS_PUBLIC_KEY` | `@nestjs/common` |
| `src/common/zod-validation.pipe.ts` | `ZodValidationPipe`: valida corpo/query com um schema Zod partilhado; erro 422 `validation_failed` | `@nestjs/common`, `@nfc-business/shared/schemas` (tipos), `zod` |
| `src/common/session.service.ts` | `SessionService` (lê o cookie HttpOnly, valida o token via `SupabaseAuthService`, lê o papel/empresa/nome em `app.users` com `app.user_id` posto — ADR-0027 fase B — e devolve `null` sem linha: deny por defeito; **T-BE-21**: faz LEFT JOIN em `app.companies` e nega sessão quando a empresa é `inactive`, exceto `platform_admin`; **T-BE-25**: lê os serviços contratados em `app.company_services` na mesma consulta do nome da organização, e devolve a sessão **sem serviços** quando essa leitura falha — negar por defeito), `readCookie` | `@nestjs/common`, `express` (tipo), `supabase/supabase-auth.service`, `database/database.service` |
| `src/common/access.ts` | `requirePermission` — **o único ponto onde a interseção papel ∩ serviços é decidida** (T-BE-25, ADR-0034), e corre em todos os endpoints autenticados; distingue `forbidden` (o papel não chega) de `service_not_contracted` (chega, mas a organização não contratou) —, `requireCompany` (a organização vem da sessão, nunca do pedido), `dbContextOf` (a empresa e o papel da sessão para a RLS) e `auditActorOf`. Testes: `common/access.test.ts` | `@nestjs/common`, `@nfc-business/shared/permissions`, `common/{auth.guard,session-user}`, `database/database.service` (tipo) |
| `src/common/session-user.ts` | tipo `SessionUser` (partilhado pelo guard, a sessão e o Supabase) | — |
| `src/inventory/inventory.controller.ts` | `InventoryController` (lotes, séries, atribuir e receber de volta — tudo `inventory.manage`, só do `platform_admin`) e `CardAssignmentsController` (`GET /api/card-assignments`, `cards.view`, só as linhas da organização da sessão). **Dois controladores de propósito**: uma rota nova não herda a permissão errada por estar no mesmo ficheiro. Exporta `toLot`/`toUnit` e os tipos das linhas, testados em `inventory.controller.test.ts` | `common/{access,zod-validation.pipe}`, `database/database.service`, `audit/audit.service`, `@nfc-business/shared/schemas` |
| `src/access/access-grants.controller.ts` | `AccessGrantsController`: conceder e revogar delegações (`access.manage`, só o operador) e **listar com `access.view`**, que o `company_admin` também tem — é assim que a organização vê quem acedeu aos seus dados privados (T-BE-27, ADR-0036). O motivo vai para a auditoria | `common/{access,zod-validation.pipe}`, `database/database.service`, `audit/audit.service`, `@nfc-business/shared/schemas` |
| `src/common/api-exception.filter.ts` | `ApiExceptionFilter` e `resolveError`: erros em `{ error: { code } }`, sem texto do servidor | `@nestjs/common`, `express` (tipo) |
| `src/health/health.controller.ts` | `GET /api/health` (`@Public`) → `{ status: 'ok' }` | `@nestjs/common`, `public.decorator` |
| `src/auth/auth.controller.ts` | `POST /api/auth/login` (Supabase + cookies HttpOnly), `POST /api/auth/logout`, `GET /api/auth/session` | `supabase/supabase-auth.service`, `common/{session.service,cookies,zod-validation.pipe}`, `@nfc-business/shared/schemas` |
| `src/common/cookies.ts` | `setSessionCookies`/`clearSessionCookies`: access token geral e refresh token restrito a /api/auth | `express` (tipos), `common/session.service` |
| `src/public/public.controller.ts` | Rotas públicas (`@Public()`): cartão e VCF por token e por slug, `POST /api/public/events`; 60/min por IP, **120 eventos/min por cartão** (ADR-0025), cache 60 s, `noindex`, 404 neutro (ADR-0014) | `public/public-card.service`, `common/{rate-limiter,ip-hash,zod-validation.pipe,public.decorator}`, `config/env`, `@nfc-business/shared/schemas` |
| `src/public/public-card.service.ts` | `PublicCardService` (`find`, `buildVcf`, `recordEvent` com deduplicação de 30 min) e `toPublicCard` (saída filtrada e validada pelo contrato) | `database/database.service`, `@nfc-business/shared/{constants,links,schemas,validators,vcard}`; vista `app.public_cards`, tabela `app.analytics_events` |
| `src/common/rate-limiter.ts` | `FixedWindowRateLimiter` em memória e `enforceRateLimit` (429 `rate_limited` com `Retry-After`) | `@nestjs/common`, `express` (tipo) |
| `src/diagnostics/forwarding.ts` | `describeForwarding` e `forwardedForEntries`: a cadeia de proxies como a aplicação a recebe e o número de saltos que ela implica (ADR-0032). Sem dependências do Nest, de propósito, para ser testável com pedidos reais | — |
| `src/diagnostics/diagnostics.controller.ts` | `GET /api/diagnostics/forwarding`: só `platform_admin` (`platform.diagnostics`). Serve para fixar o `TRUST_PROXY_HOPS` por medição em cada ambiente, em vez de o deixar inferido | `common/access`, `config/env`, `diagnostics/forwarding` |
| `src/common/ip-hash.ts` | `hashIp` (HMAC-SHA256 com sal diário de `IP_HASH_SECRET`) | `node:crypto` |
| `src/common/security-headers.ts` | `securityHeaders()`: helmet com `useDefaults: false` (CSP de API: `default-src 'none'`), HSTS de 2 anos com preload, `X-Frame-Options: DENY`, `no-referrer` e `Permissions-Policy`. Valem no acesso direto ao Render — o `vercel.json` substitui-os no caminho do edge (ADR-0025) | `helmet`, `express` (tipos); usado por `main.ts` |
| `src/common/request-body.ts` | `jsonBody()` (100 KB, regra 7, erros em 413 `payload_too_large` / 400 `invalid_request`) e `imageBody()` (2 MB e só JPEG/PNG/WebP, regra 8) | `express`, `@nfc-business/shared/constants`; usado por `main.ts` |
| `src/database/database.service.ts` | `DatabaseService` (`withContext`, `withoutContext`): pool `pg` com o papel `app_backend`, TLS verificado com a CA do Supabase e `set_config` **triplo** do contexto RLS por transação (`app.company_id`, `app.user_id`, `app.is_platform_admin`); `runInContext`, `loadSupabaseCa` (ADR-0013); `DbContext.userId?` usado pela política `users_self_read` da 0007 (ADR-0027 fase B). Disponível em todo o lado pelo `CoreModule` | `pg`, `config/env`, `certs/supabase-ca.crt`; tabelas do schema `app` (confirmado com a base de dados real) |

Testes (Vitest): `diagnostics/{forwarding,diagnostics.controller}.test.ts` (19: a semântica do `trust proxy` com pedidos reais, e a autorização por papel), `config/env.test.ts`, `common/{auth.guard,api-exception.filter,zod-validation.pipe,session.service}.test.ts`, `supabase/supabase-auth.service.test.ts`, `auth/auth.controller.test.ts`, `database/database.service.test.ts`, `common/{rate-limiter,ip-hash,security-headers,request-body}.test.ts`, `public/{public-card.service,public.controller}.test.ts` (55 testes) e `database/database.integration.test.ts` (10 testes contra a base de dados real, só com `DB_INTEGRATION=1`). O gerador de vCard vive agora em `packages/shared/src/vcard.ts` (usado pelo backend e pela API simulada). O login real precisa de um utilizador criado no Supabase (manual). O `ZodValidationPipe` já consome os schemas de `@nfc-business/shared` (prova de que o backend usa o contrato partilhado). A ligação ao Supabase, a aplicação do pipe a endpoints reais e o empacotamento executável ficam para os próximos blocos (ADR-0010).

## 4. Endpoints

Estado do contrato segundo o ADR-0004. Todos têm handler e testes na API simulada. «Consumidor» é o ecrã previsto (inferido).

| Método e caminho | Contrato | Handler | Schemas | Tabelas do backend (inferido) | Consumidor |
|------------------|----------|---------|---------|-------------------------------|------------|
| `GET /api/auth/session` | Inferido | `auth.ts` | `sessionResponseSchema` | users, companies | arranque do painel e da página pública |
| `POST /api/auth/login`, `logout`, `refresh` | Confirmado | `auth.ts` | `loginRequestSchema`, `loginResponseSchema` | users, audit_logs | auth |
| `POST /api/auth/mfa/verify`, `setup`, `confirm`, `disable` | Inferido | `auth.ts` | `mfa*Schema` | users, audit_logs | auth, conta |
| `POST /api/auth/recover`, `recover/confirm`, `invite/accept` | Confirmado / inferido / confirmado | `auth.ts` | `recover*Schema`, `inviteAcceptRequestSchema` | users, audit_logs | auth |
| `PATCH /api/auth/account`, `POST /api/auth/password`, `GET`/`DELETE /api/auth/sessions` | Inferido | `auth.ts` | `accountUpdateRequestSchema`, `passwordChangeRequestSchema`, `authSessionListSchema` | users, audit_logs | conta |
| `GET`/`POST /api/companies`, `GET`/`PATCH /api/companies/:id` | Confirmado | `companies.ts` | `company*Schema` (com `kind`: `company`\|`individual`, T-BE-24, e `services`, T-BE-25) | companies, users, company_services, services, audit_logs | companies |
| `GET`/`POST /api/members`, `PATCH`/`DELETE /api/members/:id` | Confirmado | `members.ts` | `member*Schema` | company_members, users, audit_logs; lê `app.companies.kind` para recusar o segundo membro de um particular (T-BE-24) | members, companies |
| `POST /api/members/:id/mfa-reset` (company_admin) e `POST /api/members/admin-mfa-reset` (platform_admin, por email) | Confirmado | `members.ts` | `adminMfaResetRequestSchema` | users, audit_logs; fatores MFA no Supabase Auth | members, companies |
| `GET`/`POST /api/cards`, `GET`/`PATCH /api/cards/:id` | Confirmado | `cards.ts` | `card*Schema` | nfc_cards, digital_profiles, audit_logs | cards |
| `POST /api/cards/:id/{activate,deactivate,lost,block}` | Confirmado | `cards.ts` | `cardSchema` | nfc_cards, audit_logs | cards |
| `GET /api/cards/:id/history` | Inferido | `cards.ts` | `cardHistorySchema` | nfc_cards (histórico), audit_logs | cards |
| `GET`/`POST /api/profiles`, `GET`/`PATCH /api/profiles/:id` | Confirmado | `profiles.ts` | `profile*Schema` | digital_profiles, social_links, profile_themes, users | profiles, themes |
| `POST /api/uploads/sign`, `PUT /api/uploads/:fileId` | Confirmado / inferido | `uploads.ts` | `uploadSign*Schema` | `ObjectStore`: Supabase Storage, ou disco com `UPLOADS_DRIVER=local` (ADR-0030) | profiles, companies, themes |
| `GET /api/public/images/:purpose/:file` | Confirmado | `local-images.controller.ts` | — (nome validado por padrão) | ficheiros de `UPLOADS_LOCAL_DIR` | página pública e painel, pelo `photoUrl`/`logoUrl` |
| `POST`/`GET /api/contact-shares` | Confirmado / inferido | `contact-shares.ts` | `contactShare*Schema` | contact_shares, analytics_events, audit_logs | contact-sending, página pública (dono) |
| `GET`/`POST /api/card-lots`, `GET /api/card-lots/:id`, `POST /api/card-lots/:id/units` | Confirmado | `inventory.ts` | `cardLot*Schema`, `cardUnitsAddRequestSchema` | card_lots, card_units, audit_logs | inventory (só `platform_admin`) |
| `POST /api/card-units/:id/{assign,release}` | Confirmado | `inventory.ts` | `cardUnitAssign*`/`cardUnitRelease*` | card_units, card_assignments, companies, audit_logs | inventory (só `platform_admin`) |
| `GET /api/card-assignments` | Confirmado | `inventory.ts` | `cardAssignmentListSchema` | card_assignments (só as da organização da sessão) | cards (passaporte) |
| `GET /api/cards/:id/passport`, `POST /api/cards/:id/unit`, `POST /api/cards/:id/unit/unlink` | Confirmado | `cards.ts` | `cardPassportSchema`, `cardUnitLinkRequestSchema`, `cardAssignmentSchema` | card_assignments, nfc_cards, audit_logs | cards |
| `GET`/`POST /api/access-grants`, `POST /api/access-grants/:id/revoke` | Confirmado | `access.ts` | `accessGrant*Schema` | access_grants, companies, users, audit_logs | access (ler: operador **e** a própria organização; escrever: só o operador) |
| `GET /api/analytics/summary` | Confirmado | `analytics.ts` | `analyticsQuerySchema`, `analyticsSummarySchema` | analytics_events, nfc_cards, companies | dashboard, analytics |
| `GET /api/diagnostics/forwarding` | Confirmado | — (não há cliente: é uma ferramenta de operação) | — (resposta própria, `ForwardingChain`) | nenhuma | diagnostics |
| `GET /api/audit` | Confirmado | `audit.ts` | `auditQuerySchema`, `auditPageSchema` | audit_logs | audit |
| `GET /api/public/cards/:token`, `.../contact.vcf` | Confirmado | `public.ts`; **backend real:** `apps/api/src/public/public.controller.ts` | `publicCardSchema` | vista `app.public_cards` (confirmado) | public-card |
| `GET /api/public/profiles/:slug`, `.../contact.vcf` | Inferido | `public.ts`; **backend real:** `public.controller.ts` | `publicCardSchema` | vista `app.public_cards` (confirmado) | public-card (`/p/:slug`) |
| `POST /api/public/events` | Confirmado | `public.ts`; **backend real:** `public.controller.ts` | `publicEventRequestSchema` | `app.analytics_events` (confirmado) | public-card |

## 5. Tabelas (backend, inferido)

Do prompt mestre: `users`, `companies`, `company_members`, `digital_profiles`, `nfc_cards`, `social_links`, `profile_themes`, `contact_shares`, `analytics_events`, `audit_logs` e a vista `public_profiles`. Acrescentadas pela evolução da plataforma: `services` e `company_services` (T-BE-25), `card_lots`, `card_units` e `card_assignments` (T-BE-26 — as duas primeiras são da plataforma e nenhum cliente as lê; a terceira é a única que o cliente vê do inventário) e `access_grants` com a função `app.tem_delegacao` (T-BE-27). Na API simulada correspondem a `MockDb.users` (junta users e company_members), `companies`, `profiles` (junta digital_profiles, social_links e profile_themes), `cards` (com histórico embutido), `shares`, `counters` (analytics_events agregados por cartão, dia e métrica) e `audit`. As diferenças entre o modelo simulado e as tabelas reais são decisão do backend.

## 6. Regras de dependência verificadas por ferramenta

- Página pública, `shared/api/**` e `i18n/public.ts` não importam router, TanStack Query, React Hook Form, Zod, `class-variance-authority`, `tailwind-merge`, `uqr` (estático), `@nfc-business/shared` (raiz) nem `src/app`, `src/features`, Radix, dnd-kit ou hookform (ESLint `no-restricted-imports`, ADR-0003).
- `localStorage`, `sessionStorage`, `indexedDB` e `document.cookie` são proibidos fora de `src/mocks/**` e de `src/shared/lib/theme-preference.ts` (ESLint `no-restricted-globals` e `no-restricted-properties`).
- Nenhum `dangerouslySetInnerHTML`, `innerHTML`, `document.write` nem `console` no código do frontend.

- No CI (ADR-0020, confirmado): as regras Semgrep de `.semgrep/nfc-business.yml` repetem as de cima para todo o repositório e acrescentam: sem cliente Supabase em `apps/web`, `SUPABASE_SERVICE_ROLE_KEY` só em `supabase-admin.service.ts` e `config/env.ts`, sem TLS sem verificação, sem segredos em `VITE_`.

## 6.2 Logs e alertas do backend (confirmado, ADR-0021)

| Ficheiro | Papel | Usado por |
|----------|-------|-----------|
| `apps/api/src/common/request-context.ts` | `AsyncLocalStorage` com o `request_id` | `json-logger`, `request-logging`, `alerts` |
| `apps/api/src/common/json-logger.ts` | Logger JSON global (`JsonLogger`, `formatLogLine`) | `main.ts` (`NestFactory.create({ logger })`); todos os `new Logger(...)` |
| `apps/api/src/common/request-logging.ts` | Middleware: `X-Request-Id`, log de acesso com a rota padrão, chama o monitor | `main.ts` (primeiro middleware) |
| `apps/api/src/common/request-monitor.ts` | Regras de alerta sobre pedidos terminados (5xx, picos e 429 de envios, 429 de autenticação) | `request-logging`; depende de `AlertService` |
| `apps/api/src/common/alerts.ts` | `AlertService`: log `alert` + email para `ALERT_EMAIL_TO`, silêncio de 15 min | `RequestMonitor`; depende de `EmailService` |
| `apps/api/src/email/email.service.ts` | Agora no `CoreModule` (global); `sendAlert` além de `sendContact` | `ContactSendingService`, `AlertService` |

Inferido: as rotas em `AUTH_LIMITED_ROUTES` (`request-monitor.ts`) e `/api/contact-shares` têm de acompanhar os controladores; mudar um caminho exige atualizar a lista.

## 6.3 Cópias de segurança (confirmado, ADR-0022)

| Ficheiro | Papel | Depende de |
|----------|-------|------------|
| `scripts/backup/backup-db.ps1` | pg_dump (`app`, `auth`) → gpg AES-256, `.sha256`, retenção de 35 dias | pg_dump ≥ 17, gpg do Git, `apps/api/certs/supabase-ca.crt` |
| `scripts/backup/restore-db.ps1` | Restauro só de dados (`auth`, depois `app`, sem `auth.schema_migrations`) num projeto de teste | pg_restore ≥ 17, gpg, migrações `supabase/migrations/*` já aplicadas no destino |
| `scripts/backup/backup-db.sh` | O mesmo que o `.ps1`, para macOS e Linux (mesmo formato de ficheiro; cópia só legível pelo dono) | pg_dump ≥ 17, gpg, `apps/api/certs/supabase-ca.crt` |
| `scripts/backup/restore-db.sh` | O mesmo que o `restore-db.ps1`, para macOS e Linux | pg_restore ≥ 17, gpg, migrações já aplicadas no destino |
| `scripts/backup/test-backup-scripts.sh` | 17 testes dos scripts bash com `pg_dump`/`pg_restore` falsos e gpg real; não toca na base de dados | bash, gpg, os dois scripts acima |

Inferido: uma migração que crie tabelas com dados novos em `app` fica coberta sem alterações (o dump é do schema inteiro); uma tabela fora de `app`/`auth` não fica. Mudar o caminho do certificado obriga a atualizar os dois scripts.

## 6.4 Base de dados: migrações e testes de integração (confirmado, ADR-0027 e ADR-0028)

| Ficheiro | Papel | Depende de |
|----------|-------|------------|
| `supabase/migrations/0001…0005` | Fundação (schema `app`, RLS, `app_backend`), partilha/estatísticas/auditoria, uploads, remetente dos envios, ação `member.mfa_reset` | aplicadas à mão no SQL Editor do Supabase |
| `supabase/migrations/0006_espelho_de_users.sql` | Alinha `app.users` com o papel e a empresa do `app_metadata` e relata as contas que precisam de decisão humana (fase A do ADR-0027). Não muda comportamento | corre como `postgres`/`service_role` (lê `auth.users`) |
| `supabase/migrations/0007_app_users_fonte_do_papel.sql` | Política `users_self_read` em `app.users` (SELECT-only, `id = nullif(current_setting('app.user_id', true), '')::uuid`), fase B do ADR-0027. Soma-se à `users_rw` (RLS permissiva): o próprio vê-se pelo `app.user_id`, os colegas pelo `app.company_id`. Sozinha não muda comportamento; junta-se à mudança no `SessionService` para trocar a fonte do papel | — (só depende do schema `app` da 0001) |
| `supabase/migrations/0008_privilegios_do_app_backend.sql` | Repõe os revokes da 0002/0003 que a reaplicação da 0001 (com o seu `grant` amplo) anula: `audit_logs` só select+insert (regra 11), vistas públicas só leitura, `uploads` sem delete, `email_suppressions` sem update. Idempotente, rede de segurança | — (só depende do schema `app` da 0001) |
| `supabase/migrations/0009_company_status.sql` | **Desativar empresas** (T-BE-21): coluna `status text not null default 'active'` em `app.companies` com check (`active`\|`inactive`) e index parcial em `inactive`; recria a vista `app.public_cards` com `co.status = 'active'` no JOIN; nova política `companies_self_read` (SELECT-only) que deixa o próprio ler a sua empresa pela via de `app.users` quando `app.user_id` está posto — necessária para o `SessionService` ler o estado durante o `readMirror`, que roda com `app.company_id` vazio; nova ação `company.status_changed` em `audit_logs_action_check` | — (depende do schema `app` da 0001 e da política `users_self_read` da 0007 para a sub-query funcionar) |
| `supabase/migrations/0010_organizacoes_e_particulares.sql` | **Empresas e clientes particulares** (T-BE-24, ADR-0033): coluna `kind text not null default 'company'` em `app.companies` com check (`company`\|`individual`) e index parcial em `individual`; nova ação `company.kind_changed` em `audit_logs_action_check`. **Não destrutiva**: nenhuma política, vista ou token é tocado, e as organizações já criadas ficam `company` | — (depende do schema `app` da 0001; tem de ser aplicada **depois** da 0009, que reescreve a mesma lista de ações) |
| `supabase/migrations/0011_servicos_contratados.sql` | **Serviços contratados por organização** (T-BE-25, ADR-0034): catálogo `app.services` (slug, `default_contracted`) com os 5 serviços da versão 1, contratos `app.company_services` (chave composta, FK para as duas tabelas), RLS com leitura pela empresa da sessão ou pelo `platform_admin`, **escrita só do `platform_admin`** e auto-leitura `company_services_self_read` pelo `app.user_id` (sem ela a sessão vinha sem serviços e o painel ficava vazio); nova ação `company.services_changed` em `audit_logs_action_check`. **Não destrutiva e sem mudança de comportamento**: contrata tudo o que é `default_contracted` às organizações que já existem, com um `not exists` que impede uma reaplicação de devolver um serviço retirado à mão | — (depende do schema `app` da 0001; tem de ser aplicada **depois** da 0010, que reescreve a mesma lista de ações, e **antes** do deploy do código da T-BE-25) |
| `supabase/migrations/0012_inventario_de_cartoes.sql` | **Inventário de cartões físicos** (T-BE-26, ADR-0035): `app.card_lots` (lotes, `reference` única), `app.card_units` (unidades, `unique (lot_id, serial)`, estado na lista fechada) e `app.card_assignments` (unidade → organização → cartão, com série e referência do lote desnormalizadas). Dois índices únicos **parciais** garantem a atribuição única: uma unidade com no máximo uma atribuição aberta, e um cartão com no máximo uma unidade. RLS: lotes e unidades só do operador; atribuições lidas pela própria organização ou pelo operador, criadas e apagadas só pelo operador, alteradas por ambos (o âmbito da coluna é da API, porque a RLS não exprime restrições por coluna). Seis ações novas em `audit_logs_action_check`. **Não destrutiva**: não toca em `app.cards`, nos perfis, na vista pública nem em nenhum token | — (depende do schema `app` da 0001; **depois** da 0011 e **antes** do deploy do código da T-BE-26) |
| `supabase/migrations/0013_acesso_delegado.sql` | **Acesso delegado aos dados privados** (T-BE-27, ADR-0036): `app.access_grants` (organização, a quem, motivo de 10 a 300 caracteres verificado pela base de dados, validade, autor) e a função `app.tem_delegacao(text)` (`stable`, **não** `security definer`, `search_path` fixo). Troca as políticas `profiles_rw` e `contact_shares_rw`: deixam de bastar ao operador e passam a exigir `company_id` da sessão **ou** delegação ativa. **A única desta série que muda comportamento**; os dados de operação (cartões, estatísticas, auditoria, organizações, contratos) ficam como estavam, e a vista pública não é afetada porque corre com os privilégios do dono. Duas ações novas em `audit_logs_action_check` | — (depende do schema `app` da 0001 e de `app.users`; **depois** da 0012 e **antes** do deploy do código da T-BE-27) |
| `supabase/aplicar-pendentes.sql` | As migrações que faltam aplicar na produção (`0001` corrigida, `0005`, `0006`, `0007`, `0008`, `0009`, `0010`, `0011`, `0012`, `0013`), por ordem, num único colar para o SQL Editor. **Fora de `supabase/migrations/`** de propósito: lá dentro, os scripts de teste aplicá-lo-iam uma segunda vez. **A 0007 tem de estar aplicada antes do deploy do código da fase B**; a 0009 é segura de aplicar em qualquer altura, e passa a ser efetiva assim que o deploy com o `SessionService` atualizado entrar; **a 0011 tem de estar aplicada antes do deploy do código da T-BE-25**, senão a sessão fica sem serviços e o painel vazio; **a 0012 e a 0013 antes do deploy das T-BE-26 e T-BE-27**, e a 0013 muda comportamento ao ser aplicada (o operador deixa de ler perfis e envios de contacto) | gerado a partir das migrações; regenerar se alguma delas mudar |
| `scripts/lib/postgres-temporario.sh` | Biblioteca (`source`, não se corre): levanta um cluster PostgreSQL 17 temporário em 127.0.0.1, cria o substituto mínimo do Supabase (schema `auth`, `storage.buckets`, papéis `app_backend`/`anon`/`authenticated`/`service_role`) e aplica as migrações por ordem | `initdb`/`pg_ctl`/`psql` do PostgreSQL 17; procura o Homebrew keg-only sozinho |
| `scripts/test-migrations.sh` | Aplica todas as migrações a um PostgreSQL limpo, **duas vezes** (idempotência), e verifica a regra 3: RLS em todas as tabelas de `app`, políticas só para o `app_backend`, `app_backend` sem BYPASSRLS/SUPERUSER; mais 10 casos do espelho da 0006; **secção 9** (ADR-0027 fase B): a política `users_self_read` existe e é SELECT-only, o próprio é lido com `app.user_id` posto, sem contexto nenhum zero linhas, e uma mutação de controlo tira a política para confirmar que é ela que decide; **secção 10** (0008): 14 verificações dos privilégios do `app_backend` + mutação de controlo que concede e repõe; **secção 11** (0009, T-BE-21): coluna `status` existe com default `active` e check `active`/`inactive`, `public_cards` filtra empresas inativas, `company.status_changed` aceito em `audit_logs_action_check`, política `companies_self_read` SELECT-only deixa o próprio ler a sua empresa, mutação de controlo que tira a política e confirma que nem a própria empresa é lida; **secção 12** (0010, T-BE-24): coluna `kind` com default `company` e check `company`/`individual`, uma organização criada sem indicar o tipo fica `company`, um valor fora da lista é recusado pela base de dados, e a armadilha da ordem — reaplicar só a 0009 tira `company.kind_changed` da lista fechada, reaplicar a 0010 repõe-na; **secção 13** (0011, T-BE-25): catálogo com os 5 serviços, chave composta dos contratos, um serviço fora do catálogo recusado pela FK, RLS ativa nas duas tabelas sem políticas para `anon`/`authenticated`, uma organização anterior à 0011 a ficar com tudo contratado, a reaplicação a **não** devolver o serviço retirado, o isolamento dos contratos entre organizações, a auto-leitura pelo `app.user_id` com mutação de controlo, e a armadilha da ordem outra vez; **secção 14** (0012, T-BE-26): as três tabelas com RLS e sem políticas para `anon`/`authenticated`, a série única dentro do lote e repetível noutro, os dois índices únicos parciais a recusarem a segunda atribuição aberta da mesma unidade e a segunda unidade do mesmo cartão, a reatribuição depois da devolução, o cliente sem acesso a lotes nem unidades mas com as suas atribuições e o seu histórico, o `insert` do cliente recusado pela RLS, e `app.cards.company_id` ainda obrigatório; **secção 15** (0013, T-BE-27): a função `stable` e não `security definer`, o motivo curto recusado pela base de dados, o operador sem acesso aos perfis sem delegação e com acesso com ela, a delegação expirada e a revogada a não darem acesso, o âmbito limitado a uma organização, os dados de operação intactos, a transparência para o cliente, a escrita só do operador, e uma mutação de controlo que repõe a política antiga para confirmar que é ela que decide. `--url` usa um servidor já a correr (é assim no CI) | `scripts/lib/postgres-temporario.sh` ou `--url` |
| `scripts/test-integration.sh` | Migra um cluster limpo e corre os **7** `*.integration.test.ts` do backend (45 dos 46 testes: RLS, isolamento entre empresas, cartões, perfis, envio de contacto, painel, máquina de estados dos uploads). Define `TEST_ADMIN_DATABASE_URL` e recusa arrancar se a ligação da aplicação não for com `app_backend` | `scripts/lib/postgres-temporario.sh` ou `--url`; `apps/api` instalado (vitest) |
| `scripts/dev-local.sh` | Ambiente leve com o backend a sério: PostgreSQL persistente em `.dev/` (fora do git), migrações, dados de demonstração e a API em `:3000`. Só a página pública funciona — não traz Auth. Para o painel com login, o stack em Docker (6.5). Ver `docs/desenvolvimento-local.md` | `scripts/lib/postgres-temporario.sh`; PostgreSQL 17; `apps/api` compilada |
| `apps/api/src/test/integration.ts` | Só para os `*.integration.test.ts` (não entra no `dist`): `testAccounts()` cria contas em `auth.users` pelo Supabase Auth (com `service_role`) ou por uma ligação privilegiada ao cluster local (`TEST_ADMIN_DATABASE_URL`); `fakeStorage()` é o Storage em memória | `pg`, `@supabase/supabase-js`, `sslOptions` |
| `apps/api/src/database/database.service.ts` → `sslOptions()` | TLS obrigatório e verificado contra `certs/supabase-ca.crt`. Duas exceções, ambas só fora de produção: loopback (o que permite o script acima) e `DATABASE_SSL=disable` (a rede privada do compose, ADR-0029). O `loadEnv` recusa o arranque com `NODE_ENV=production` e `DATABASE_SSL=disable` | `config/env` (`DATABASE_SSL`) |
| `uploads/uploads.integration.test.ts` (2.º bloco) | O único caso que **não** corre no CI: publica a imagem e busca-a por HTTPS no bucket público. Um Storage em memória não prova nada sobre o do Supabase | `.env` com `DATABASE_URL` e `SUPABASE_SERVICE_ROLE_KEY` |

Inferido: o substituto de `auth.users` tem só as colunas que as migrações leem. Se uma migração passar a
depender de outra coisa do Supabase, falha nestes scripts — que é onde deve falhar. O cluster local não tem
`pg_cron`: a migração 0002 avisa e o agendamento da anonimização só se confirma no Supabase.

## 6.5 Stack local em Docker e imagens de deploy (confirmado, ADR-0029 e ADR-0030)

Levanta a plataforma inteira, **com o Supabase Auth a sério**: é o único modo em que o login funciona
contra o backend real fora de produção. As duas imagens são também o artefacto de deploy.

| Ficheiro | Papel | Depende de |
|----------|-------|------------|
| `docker-compose.yml` | Seis serviços: `db` (PostgreSQL 17 com os papéis do Supabase), `auth` (GoTrue), `gateway` (nginx com `/auth/v1`, é o `SUPABASE_URL` do backend), `migrate` (aplica as migrações e termina), `api` e `web`. Portas só em `127.0.0.1`; imagens base fixadas por digest | `.docker/env` (via `--env-file`); `docker/` |
| `docker/api.Dockerfile` | Imagem do backend: build com pnpm (`--frozen-lockfile`), `dist/server.cjs` do esbuild, `sharp` copiado da pasta do pnpm com `-L` (é `external` no bundle), `dumb-init` como PID 1, `USER node`, `HEALTHCHECK` em `/api/health`, `NODE_ENV=production` por omissão | `node:24-alpine` (digest); `apps/api`, `packages/shared` |
| `docker/web.Dockerfile` | Imagem do frontend: build do Vite (confirma dentro da imagem que o service worker do MSW **não** entra) servido por `nginx` sem privilégios. Sem `nginx -t` no build: o destino `api` só existe na rede do compose | `nginx:1.29-alpine` (digest); `apps/web`, `packages/shared` |
| `docker/web-nginx.conf` | O que o Vercel faz em produção: estático, `/api/*` na mesma origem (sem tocar no `Origin`, que o CsrfGuard compara), `assets/` imutáveis e 404 próprio, resto em modo SPA. O destino do backend está numa **variável** com `resolver`, para o frontend arrancar mesmo com o backend em baixo | `docker/web-security-headers.conf` |
| `docker/web-security-headers.conf` | A CSP e os quatro cabeçalhos de produção (regra 9), incluídos em cada `location` (o nginx não os herda) | — |
| `docker/supabase-gateway.conf` | `/auth/v1` → GoTrue (a barra final retira o prefixo) e `/storage/v1` → 501. **Não há `/rest/v1`**: a Data API não é usada (regra 3) e um pedido a ela tem de falhar, não ser reencaminhado | serviço `auth` |
| `docker/db-init/00-papeis-e-schemas.sh` | Corre uma vez, na criação do volume: extensões, papéis (`app_backend` sem BYPASSRLS/SUPERUSER/CREATEDB, `anon`, `authenticated`, `service_role`, `supabase_auth_admin`), schema `auth` para o GoTrue e o substituto mínimo de `storage.buckets` que a migração 0003 escreve. O `app_backend` **não** recebe nada sobre `auth` | passwords do ambiente (`.docker/env`) |
| `scripts/docker-local.sh` | Ponto de entrada: chaves, build, `up --wait`, a primeira conta de administrador (ADR-0031: **não semeia dados**), espelho da 0006 e **11 verificações** (CSP, 404 neutro, contacto privado fora da página pública, painel a exigir sessão, `app_backend` sem BYPASSRLS, nenhuma política para anon/authenticated). `--recriar`, `--parar`, `--estado`, `--sem-build` | Docker; `docker-compose.yml`; `scripts/docker/` |
| `scripts/docker-verificar.sh` + `scripts/docker/verificar.mjs` | **171 verificações funcionais, mais 24 pela base de dados** contra o stack de pé: sessão e CSRF, cookies da regra 1, RBAC por papel, MFA TOTP de ponta a ponta contra o GoTrue, arranque da plataforma (sem MFA o `platform_admin` não cria empresas; criar a empresa convida o administrador dela), isolamento entre empresas pela API (com os recursos da outra empresa **criados de propósito**, para o 404 não passar por inexistência), ciclo de vida do cartão, página pública, VCF, eventos, **uploads e email com os substitutos locais** (incluindo os bytes da imagem servida, não só o estado), **empresas e clientes particulares** (T-BE-24: criar um particular sem administrador, a recusa de passar a particular acima de um membro, e a auditoria da mudança de tipo), **serviços contratados** (T-BE-25: tirar um serviço a um cliente e a sessão já aberta a perder o acesso no pedido seguinte com `service_not_contracted`, o que não depende de serviço a continuar a funcionar, o cliente a não se poder contratar a si próprio nem pela API nem pela base de dados, a reposição a devolver o acesso com os mesmos cartões, e uma organização a nascer com um contrato restrito), **inventário de cartões físicos** (T-BE-26: registar o lote, as séries repetidas a entrarem uma só vez, o cliente sem acesso aos lotes, a unidade atribuída e recusada a um segundo cliente, o cliente a ligá-la a um cartão seu e o passaporte a mostrá-lo, o operador a não conseguir listar os cartões de ninguém, e a devolução a não tocar no cartão lógico), **acesso delegado** (T-BE-27: o motivo curto e os mais de 7 dias recusados, a organização a ver a delegação sobre si com o motivo, o cliente a não a conceder nem revogar, a revogação idempotente, e o operador sem acesso a perfis com ou sem delegação), e os privilégios do `app_backend` na base de dados. Cria o seu mundo pela API e apaga-o no fim (desligando o gatilho append-only dentro de uma transação, porque uma empresa com histórico não se apaga de outra forma — e confirmando que ficou ligado). Reinicia a API para limpar os contadores de tentativas em memória | Docker; `.docker/env`; `apps/web/src/mocks/totp.ts` |
| `scripts/docker/gerar-chaves.mjs` | Gera `.docker/env` (modo 600, no `.gitignore`): passwords do PostgreSQL, `JWT_SECRET`, chaves `anon` e `service_role` (JWT HS256) e `IP_HASH_SECRET`. Aleatórios **por máquina**: nada com aspeto de segredo entra no Git (regra 9) | `node:crypto` |
| `scripts/docker/criar-administrador.mjs` | A **única** conta que o stack cria (ADR-0031): o primeiro `platform_admin`, pela rota de administração do Auth, com o papel no `app_metadata` (regra 2). Idempotente; `--repor-password` troca a palavra-passe. Não semeia mais nada | `.docker/env`; GoTrue |
| `apps/web/content-security-policy.ts` | A CSP de produção, num módulo só para ela: é consumida pelo `vite.config.ts` e copiada à mão para `vercel.json` e para o nginx (ficheiros de configuração não importam TypeScript) | — |
| `apps/web/src/test/security-headers.test.ts` | Compara as **três** cópias (Vite, Vercel, nginx) e confirma que cada `location` do nginx inclui os cabeçalhos. Fora do `tsconfig.json` porque lê ficheiros do disco, como o `tokens.test.ts` | `content-security-policy.ts`, `vercel.json`, `docker/web-*.conf` |

Os **uploads** e o **email** funcionam com os substitutos locais do ADR-0030 (`UPLOADS_DRIVER=local` e
`EMAIL_TRANSPORT=ficheiro`, montados em `.docker/uploads` e `.docker/emails`). Continua a não funcionar o
`pg_cron`, e o Supabase Storage a sério só é exercitado pelo 2.º bloco de `uploads.integration.test.ts`.
O MFA das contas é configurado no primeiro login, porque o GoTrue gera a sua própria chave TOTP — as de
`docs/chaves-de-demonstracao.md` são da API simulada.

| Ficheiro | Papel | Depende de |
|----------|-------|------------|
| `apps/api/src/uploads/object-store.ts` | Interface `ObjectStore` (`configured`, `putObject`, `removeObjects`), o `LocalObjectStore` em disco, o `isSafeObjectPath` (um ou dois segmentos, sem `..`, sem absolutos) e o provider que escolhe pelo `UPLOADS_DRIVER`. Grava com `flag: 'wx'`: não substitui, como o `upsert: false` do Storage | `config/env.ts`; `node:fs/promises` |
| `apps/api/src/uploads/local-images.controller.ts` | `GET /api/public/images/:purpose/:file`, público e só de leitura. Valida o nome **outra vez** (lista fechada de fins, UUID minúsculo, `.webp`) e devolve `StreamableFile` — um `Buffer` devolvido de um controlador sairia como JSON. `Cache-Control: immutable` | `object-store.ts`; `shared/constants` (`UPLOAD_PURPOSES`) |
| `apps/api/src/email/email.service.ts` (`write`) | Com `EMAIL_TRANSPORT=ficheiro`, escreve o `.html` (cabeçalho escapado + corpo do modelo fixo) e o `.vcf` do anexo em `EMAIL_LOCAL_DIR`, em vez de chamar o Resend. O `configured` passa a ser verdadeiro, logo o canal email deixa de dar 503 | `config/env.ts`; `node:fs/promises` |

## 6.1 CI e cadeia de fornecimento (confirmado, ADR-0020)

| Ficheiro | Papel | Depende de |
|----------|-------|------------|
| `.github/workflows/ci.yml` | Jobs `secrets`, `quality`, `dependencies`, `sast`, `sbom` | `package.json` (scripts `typecheck`, `lint`, `test`, `check:bundle`), `pnpm-lock.yaml`, `.gitleaksignore`, `.semgrep/`, `.semgrepignore` |
| `.github/dependabot.yml` | Atualizações npm e Actions com 7 dias de espera | — |
| `.gitleaksignore` | Impressões digitais de 4 dados fictícios no histórico | commits `0becd94`, `f28e1cc`, `55fc6d4` |
| `.semgrep/nfc-business.yml` | Regras de arquitetura e segurança próprias | caminhos de `apps/web/src`, `apps/api/src/supabase`, `apps/api/src/config` |
| `.semgrepignore` | Exclui testes e API simulada | `.gitignore` |
| `scripts/hooks/pre-commit` | gitleaks nos ficheiros em stage | gitleaks no PATH; `git config core.hooksPath scripts/hooks` |
| `pnpm-workspace.yaml` | `minimumReleaseAge`, `blockExoticSubdeps`, `trustPolicy`, `overrides` (multer, minimatch) | — |

## 7. Testes a repetir quando algo muda

| Se mudar… | Repetir |
|-----------|---------|
| `packages/shared/src/schemas/*` ou `constants.ts` | `pnpm test` completo (schemas, cliente e todos os handlers) |
| Uma ação nova em `AUDIT_ACTIONS` | **uma migração que a acrescente ao `check` de `app.audit_logs`** (a lista é fechada na base de dados desde a 0002; sem isso o registo falha em silêncio e a ação fica sem rasto) e o rótulo em `shared/i18n/panel/audit.ts` |
| `apps/web/src/mocks/handlers/http.ts` ou `domain.ts` | todos os `handlers/*.test.ts` |
| `apps/web/src/mocks/seed.ts` | todos os `handlers/*.test.ts` (as contagens dos testes dependem dos dados de demonstração) e `docs/chaves-de-demonstracao.md` |
| `apps/web/src/shared/api/*` | `client.test.ts` e, quando existirem, os testes das features |
| `endpoints.ts` | o handler correspondente, o ADR-0004 e este grafo |
| Um ecrã novo, um diálogo ou um estado de erro/vazio | acrescentar o caso em `src/test/accessibility.test.tsx` (T-FE-26): monta o ecrã, espera pelos dados e corre o axe |
| Um dos cinco fluxos principais, um seletor da interface ou um nome acessível | `pnpm --filter @nfc-business/web test:e2e` (ADR-0024): os testes localizam os controlos pelo nome acessível, por isso mudá-lo é uma alteração de contrato |
| Os tokens de cor em `src/styles/index.css` | `src/styles/tokens.test.ts` (calcula o contraste de todos os pares nos dois temas, incluindo a mistura a 15% dos badges), os e2e (o `color-contrast` do axe num browser real) e `packages/shared/src/contrast.test.ts` |
| A CSP em `vite.config.ts` (`preview`) ou nos cabeçalhos do alojamento | os e2e completos: o fixture `page` falha com qualquer recusa da CSP |
| Mover `theme-preference.ts`, `supabase-admin.service.ts` ou `config/env.ts` | os caminhos em `.semgrep/nfc-business.yml` (senão o job `sast` falha) |
| Políticas RLS (`supabase/migrations/*`), uma tabela nova com `company_id`, ou `members/*`, `companies/*`, `uploads/*` | `DB_INTEGRATION=1 vitest run` completo; uma tabela nova por empresa entra em `TENANT_TABLES` de `common/isolation.integration.test.ts` |
| Caminhos de `auth/*` ou `contact-shares` | `AUTH_LIMITED_ROUTES`/`CONTACT_SHARES_ROUTE` em `request-monitor.ts` e `observability.test.ts` |
| `json-logger.ts`, `request-logging.ts` ou `esbuild.mjs` | `observability.test.ts` e arrancar `dist/server.cjs` para ver as linhas JSON |
| Dependências (`package.json`, `pnpm-lock.yaml`, `overrides`) | `pnpm audit`, osv-scanner e `pnpm install --frozen-lockfile` (job `dependencies` e `quality`) |
| `apps/api/src/main.ts`, `common/security-headers.ts` ou `common/request-body.ts` | `common/{security-headers,request-body}.test.ts` e, depois do deploy, `scripts/check-production.sh` (ADR-0025) |
| Cabeçalhos no `vercel.json` ou no `render.yaml` | `scripts/check-production.sh` pelos dois caminhos: o que o Vercel define substitui o do backend nas respostas que passam pelo edge |
| `TRUST_PROXY_HOPS` ou a chave de um rate limit | ADR-0025: qualquer limite que proteja uma conta precisa de uma chave que não dependa do IP (email, utilizador ou empresa) |
| Qualquer ficheiro de `supabase/migrations/` | `scripts/test-migrations.sh` **e** `scripts/test-integration.sh` (local, ou o job `migrations` do CI): o primeiro aplica tudo a um PostgreSQL limpo duas vezes e verifica a regra 3; o segundo corre o código do backend contra o schema migrado |
| `scripts/lib/postgres-temporario.sh` | `scripts/test-migrations.sh` e `scripts/test-integration.sh`: os dois scripts partilham-no, por isso quebram em conjunto |
| `apps/api/src/database/database.service.ts` | `database.service.test.ts` (as quatro combinações do loopback mais as três do `DATABASE_SSL`), `config/env.test.ts` (a recusa em produção) e `scripts/test-integration.sh`: uma ligação mal configurada só se vê contra uma base de dados a sério |
| `apps/api/src/uploads/uploads.service.ts` | `uploads.test.ts`, `object-store.test.ts` e `scripts/test-integration.sh`. Se o armazenamento precisar de um método novo, **acrescentá-lo ao `ObjectStore`, ao `LocalObjectStore` e ao `fakeStorage()`**: senão o bloco local do `uploads.integration.test.ts` passa a provar menos do que diz (ADR-0028), ou o driver local deixa de servir (ADR-0030) |
| `apps/api/src/test/integration.ts` | `scripts/test-integration.sh` (os sete ficheiros), e com `.env` o modo Supabase: os dois canais têm de continuar a dar o mesmo resultado |
| `apps/web/content-security-policy.ts`, `vercel.json` ou `docker/web-*.conf` | `apps/web/src/test/security-headers.test.ts`: as três cópias da CSP têm de concordar. Mudar uma e não as outras deixa um dos caminhos sem proteção, em silêncio |
| `docker/*.Dockerfile`, `docker-compose.yml` ou `docker/db-init/` | `scripts/docker-local.sh --recriar` (11 verificações), `scripts/docker-verificar.sh` (108 funcionais + 12 pela base de dados) e o job `images` do CI. Um Dockerfile não tem typecheck nem lint: só parte quando alguém o constrói |
| Autenticação, MFA, CSRF ou permissões (`apps/api/src/{auth,common}/*`, `packages/shared/src/permissions.ts`) | além dos testes unitários: `scripts/docker-verificar.sh`, que exercita o login, o MFA e o RBAC contra o Supabase Auth a sério. Um duplo não apanha a diferença entre o que achamos que o GoTrue faz e o que ele faz |
| `supabase/migrations/*` | além de `scripts/test-migrations.sh`: `scripts/docker-local.sh --recriar`, porque o serviço `migrate` aplica-as a um PostgreSQL com o schema `auth` do GoTrue a sério, não com o substituto mínimo |
| `buildCardUrl`, `chipUrl` ou `PUBLIC_APP_URL` | `cards/cards.controller.test.ts` e `features/cards/card-detail-page.test.tsx`: o endereço do chip **nunca** pode voltar a ser derivado no cliente — é gravado em hardware que não se regrava (ADR-0026, `docs/gravacao-dos-chips.md`) |

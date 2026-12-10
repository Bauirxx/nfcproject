# Chaves de demonstração

**Tudo o que está neste ficheiro é fictício** (domínios `.test`) e só funciona na API simulada do frontend, em desenvolvimento e nos testes. A origem destes valores é `apps/web/src/mocks/credentials.ts` e `apps/web/src/mocks/seed.ts`; se mudarem lá, este ficheiro tem de ser atualizado.

> **O projeto tem segredos reais desde 2026-11-18.** A ligação à base de dados (`DATABASE_URL` com o papel `app_backend`), a `SUPABASE_SERVICE_ROLE_KEY` (ADR-0017), a `RESEND_API_KEY` e o `IP_HASH_SECRET` existem em produção. Vivem **só** nas variáveis do Render e no `apps/api/.env` de cada máquina, nunca no repositório e nunca em variáveis `VITE_` (regra 9). Nada disso aparece aqui. Para entrar na plataforma real, use a conta criada no Supabase, não as contas desta página.

## Contas

| Papel | Nome | Email | Palavra-passe | Chave TOTP |
| --- | --- | --- | --- | --- |
| platform_admin | Marta Nhaca | admin@nfcbusiness.test | Plataforma#2026 | JBSWY3DPEHPK3PXP |
| company_admin (Acme) | Ana Macuácua | ana.admin@acme.test | Empresa#2026ok | KRSXG5CTMVRXEZLU |
| company_editor (Acme) | Eduardo Sitoe | edu.editor@acme.test | Editor#2026okay | sem MFA |
| profile_owner (Acme) | Paula Machava | paula.owner@acme.test | Perfil#2026okay | sem MFA |
| profile_owner (Acme) | Carlos Mondlane | carlos.owner@acme.test | Perfil#2026okay | sem MFA |
| company_admin (Beta), ainda sem MFA configurado | Nelson Tembe | novo.admin@beta.test | Empresa#2026ok | por configurar |
| profile_owner (Beta) | Rita Cossa | rita.owner@beta.test | Perfil#2026okay | sem MFA |

Para entrar com uma conta de administrador, adicione a chave TOTP a uma aplicação de autenticação (Google Authenticator, Authy ou outra) com «introduzir chave manualmente», tipo «baseada no tempo».

## Sem códigos de recuperação

Não existem (ADR-0016): quem perde a aplicação de autenticação pede a reposição do MFA a um administrador, no painel (ADR-0023). Na API simulada, o `company_admin` repõe o MFA dos membros em **Membros** e o `platform_admin` repõe o dos administradores em **Empresas**.

## Endereços de teste

| Para quê | Endereço |
| --- | --- |
| Página pública de um cartão ativo (Paula) | `/c/Zk3vQ9xLr2TnB7wYc1HdMg` |
| Cartão bloqueado (tem de mostrar a página neutra) | `/c/Bl0ckedCardT0ken000001` |
| Página pública pelo endereço amigável | `/p/paula-machava` |
| Definir nova palavra-passe (Paula) | `/definir-password?token=mock-reset-token-0001` |
| Aceitar convite (`convidado@acme.test`) | `/convite?token=mock-invite-token-0001` |

## Onde ficam as chaves reais

| Segredo | Onde vive |
| --- | --- |
| `DATABASE_URL` (papel `app_backend`) | variáveis do Render e `apps/api/.env` de cada máquina |
| `SUPABASE_SERVICE_ROLE_KEY` | o mesmo; só o `SupabaseAdminService` a usa (ADR-0017) |
| `SUPABASE_URL`, `SUPABASE_ANON_KEY` | o mesmo (a anon é pública por natureza) |
| `RESEND_API_KEY`, `ALERT_EMAIL_TO` | o mesmo (ADR-0019, ADR-0021) |
| `IP_HASH_SECRET` | gerado pelo Render; também serve o CSRF e os links de cancelamento |
| Frase-passe das cópias de segurança | gestor de palavras-passe do dono; sem ela nenhuma cópia se recupera (ADR-0022) |

Nenhum destes valores entra no repositório, em variáveis `VITE_` ou neste ficheiro (CLAUDE.md, regra 9). O gitleaks verifica-o no pre-commit e em todo o histórico, no CI.

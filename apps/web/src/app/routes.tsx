import { Navigate, type RouteObject } from 'react-router';
import { AccessPage } from '@/features/access/access-page';
import { AccountPage } from '@/features/account/account-page';
import { AcceptInvitePage } from '@/features/auth/accept-invite-page';
import { LoginPage } from '@/features/auth/login-page';
import { MfaSetupPage } from '@/features/auth/mfa-setup-page';
import { MfaVerifyPage } from '@/features/auth/mfa-verify-page';
import { RecoverPasswordPage } from '@/features/auth/recover-password-page';
import { ResetPasswordPage } from '@/features/auth/reset-password-page';
import { CardDetailPage } from '@/features/cards/card-detail-page';
import { CardsPage } from '@/features/cards/cards-page';
import { CompaniesPage } from '@/features/companies/companies-page';
import { CompanyFormPage } from '@/features/companies/company-form-page';
import { DashboardPage } from '@/features/dashboard/dashboard-page';
import { DomainsPage } from '@/features/domains/domains-page';
import { InventoryPage } from '@/features/inventory/inventory-page';
import { LeadsPage } from '@/features/leads/leads-page';
import { StatsPage } from '@/features/analytics/stats-page';
import { ThemesPage } from '@/features/themes/themes-page';
import { AuditPage } from '@/features/audit/audit-page';
import { BillingPage } from '@/features/billing/billing-page';
import { MembersPage } from '@/features/members/members-page';
import { SendContactPage } from '@/features/contact-sending/send-contact-page';
import { ProfileEditorPage } from '@/features/profiles/profile-editor-page';
import { ProfilesPage } from '@/features/profiles/profiles-page';
import { RedirectDomainsPage } from '@/features/redirects/redirect-domains-page';
import { AppShell } from './app-shell';
import { ForbiddenPage, NotFoundPage, ServerErrorPage, SessionExpiredPage } from './error-pages';
import { RequireAuth, RequireGuest, RequirePermission } from './guards';
import { RedirecionarEmpresas } from './legacy-redirects';

// Rotas como objetos para que os testes possam usar `createMemoryRouter(routes)`.
export const routes: RouteObject[] = [
  {
    path: '/',
    errorElement: <ServerErrorPage />,
    children: [
      { index: true, element: <Navigate to="/painel" replace /> },

      // Autenticação (só sem sessão)
      {
        element: <RequireGuest />,
        children: [
          { path: 'entrar', element: <LoginPage /> },
          { path: 'entrar/mfa', element: <MfaVerifyPage /> },
          { path: 'recuperar-password', element: <RecoverPasswordPage /> },
        ],
      },
      // Links de uso único: acessíveis com ou sem sessão
      { path: 'definir-password', element: <ResetPasswordPage /> },
      { path: 'convite', element: <AcceptInvitePage /> },
      { path: 'sessao-expirada', element: <SessionExpiredPage /> },

      // Configuração de MFA: exige sessão, mas não a verificação de MFA já feita
      {
        element: <RequireAuth allowMfaSetup />,
        children: [{ path: 'configurar-mfa', element: <MfaSetupPage /> }],
      },

      // Painel
      {
        path: 'painel',
        element: <RequireAuth />,
        children: [
          {
            element: <AppShell />,
            children: [
              { index: true, element: <DashboardPage /> },
              {
                element: <RequirePermission permission="companies.manage" />,
                children: [
                  { path: 'clientes', element: <CompaniesPage /> },
                  { path: 'clientes/nova', element: <CompanyFormPage /> },
                  { path: 'clientes/:id', element: <CompanyFormPage /> },
                ],
              },
              // Endereços antigos da secção, de quando se chamava «Empresas» (T-BE-28).
              { path: 'empresas', element: <RedirecionarEmpresas /> },
              { path: 'empresas/*', element: <RedirecionarEmpresas /> },
              {
                element: <RequirePermission permission="inventory.manage" />,
                children: [{ path: 'inventario', element: <InventoryPage /> }],
              },
              {
                // «Faturação» aparece aos dois lados: o operador emite, o cliente lê as suas faturas (T-BE-32).
                element: <RequirePermission permission="billing.view" />,
                children: [{ path: 'faturacao', element: <BillingPage /> }],
              },
              {
                element: <RequirePermission permission="domains.manage" />,
                children: [{ path: 'dominios', element: <DomainsPage /> }],
              },
              {
                element: <RequirePermission permission="leads.view" />,
                children: [{ path: 'contactos-recebidos', element: <LeadsPage /> }],
              },
              {
                element: <RequirePermission permission="redirects.manage" />,
                children: [{ path: 'redirecionamentos', element: <RedirectDomainsPage /> }],
              },
              {
                // Ler delegações é também da própria organização (T-BE-27): daí `access.view` e não `access.manage`.
                element: <RequirePermission permission="access.view" />,
                children: [{ path: 'acessos', element: <AccessPage /> }],
              },
              {
                element: <RequirePermission permission="members.manage" />,
                children: [{ path: 'membros', element: <MembersPage /> }],
              },
              {
                element: <RequirePermission permission="cards.view" />,
                children: [
                  { path: 'cartoes', element: <CardsPage /> },
                  { path: 'cartoes/:id', element: <CardDetailPage /> },
                ],
              },
              {
                element: <RequirePermission permission="profiles.view" />,
                children: [
                  { path: 'perfis', element: <ProfilesPage /> },
                  { path: 'perfis/:id', element: <ProfileEditorPage /> },
                ],
              },
              {
                element: <RequirePermission permission="contact.send" />,
                children: [{ path: 'enviar-contacto', element: <SendContactPage /> }],
              },
              {
                element: <RequirePermission permission="themes.manage" />,
                children: [{ path: 'temas', element: <ThemesPage /> }],
              },
              {
                element: <RequirePermission permission="analytics.view" />,
                children: [{ path: 'estatisticas', element: <StatsPage /> }],
              },
              {
                element: <RequirePermission permission="audit.view" />,
                children: [{ path: 'auditoria', element: <AuditPage /> }],
              },
              { path: 'conta', element: <AccountPage /> },
              { path: '*', element: <NotFoundPage /> },
            ],
          },
        ],
      },

      // Fora do painel
      { path: 'sem-permissao', element: <ForbiddenPage /> },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
];

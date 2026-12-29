// Único sítio com os caminhos da API (ADR-0004). Todos começam por /api/, na mesma origem.
import type { CardAction } from '@nfc-business/shared/constants';

const id = encodeURIComponent;

export const endpoints = {
  auth: {
    session: '/api/auth/session',
    login: '/api/auth/login',
    logout: '/api/auth/logout',
    refresh: '/api/auth/refresh',
    mfaVerify: '/api/auth/mfa/verify',
    mfaSetup: '/api/auth/mfa/setup',
    mfaConfirm: '/api/auth/mfa/confirm',
    mfaDisable: '/api/auth/mfa/disable',
    recover: '/api/auth/recover',
    recoverConfirm: '/api/auth/recover/confirm',
    inviteAccept: '/api/auth/invite/accept',
    account: '/api/auth/account',
    password: '/api/auth/password',
    sessions: '/api/auth/sessions',
  },
  companies: {
    list: '/api/companies',
    one: (companyId: string) => `/api/companies/${id(companyId)}`,
    /** Reenvio do convite ao administrador do cliente, ainda por aceitar (platform_admin, T-BE-41). */
    adminInvite: (companyId: string) => `/api/companies/${id(companyId)}/admin-invite`,
  },
  members: {
    list: '/api/members',
    one: (memberId: string) => `/api/members/${id(memberId)}`,
    /** Reposição do MFA de um membro da empresa (company_admin, ADR-0023). */
    mfaReset: (memberId: string) => `/api/members/${id(memberId)}/mfa-reset`,
    /** Reposição do MFA de um administrador de empresa, por email (platform_admin, ADR-0023). */
    adminMfaReset: '/api/members/admin-mfa-reset',
    /** Reenvio do convite a um membro que ainda não o aceitou (T-BE-41). */
    resendInvite: (memberId: string) => `/api/members/${id(memberId)}/invite`,
  },
  cards: {
    list: '/api/cards',
    one: (cardId: string) => `/api/cards/${id(cardId)}`,
    action: (cardId: string, action: CardAction) => `/api/cards/${id(cardId)}/${action}`,
    history: (cardId: string) => `/api/cards/${id(cardId)}/history`,
    /** Passaporte do cartão: lote, número de série e histórico de atribuições (T-BE-26). */
    passport: (cardId: string) => `/api/cards/${id(cardId)}/passport`,
    unit: (cardId: string) => `/api/cards/${id(cardId)}/unit`,
    unitUnlink: (cardId: string) => `/api/cards/${id(cardId)}/unit/unlink`,
    /** Modo de redirecionamento (T-BE-29): pôr o destino e voltar ao perfil. */
    redirect: (cardId: string) => `/api/cards/${id(cardId)}/redirect`,
    redirectClear: (cardId: string) => `/api/cards/${id(cardId)}/redirect/clear`,
  },
  /** Domínios de destino aprovados para o modo de redirecionamento (T-BE-29). */
  redirects: {
    domains: '/api/redirect-domains',
    domain: (domainId: string) => `/api/redirect-domains/${id(domainId)}`,
  },
  /** Inventário de cartões físicos (T-BE-26). Lotes e unidades são da plataforma. */
  inventory: {
    lots: '/api/card-lots',
    lot: (lotId: string) => `/api/card-lots/${id(lotId)}`,
    lotUnits: (lotId: string) => `/api/card-lots/${id(lotId)}/units`,
    unitAssign: (unitId: string) => `/api/card-units/${id(unitId)}/assign`,
    unitRelease: (unitId: string) => `/api/card-units/${id(unitId)}/release`,
    /** O que a organização vê do inventário: as unidades que lhe pertencem. */
    assignments: '/api/card-assignments',
  },
  /** Acesso delegado aos dados privados de uma organização (T-BE-27). */
  access: {
    grants: '/api/access-grants',
    revoke: (grantId: string) => `/api/access-grants/${id(grantId)}/revoke`,
  },
  /** Faturação e pagamentos (T-BE-32). */
  billing: {
    invoices: '/api/invoices',
    invoice: (invoiceId: string) => `/api/invoices/${id(invoiceId)}`,
    payments: (invoiceId: string) => `/api/invoices/${id(invoiceId)}/payments`,
    cancel: (invoiceId: string) => `/api/invoices/${id(invoiceId)}/cancel`,
    invoicePdf: (invoiceId: string) => `/api/invoices/${id(invoiceId)}/pdf`,
  },
  /** Domínios próprios (T-BE-31). */
  domains: {
    list: '/api/custom-domains',
    one: (domainId: string) => `/api/custom-domains/${id(domainId)}`,
    verify: (domainId: string) => `/api/custom-domains/${id(domainId)}/verify`,
  },
  /** Contactos deixados no formulário público (T-BE-30). */
  leads: {
    list: '/api/leads',
    one: (leadId: string) => `/api/leads/${id(leadId)}`,
  },
  profiles: {
    list: '/api/profiles',
    one: (profileId: string) => `/api/profiles/${id(profileId)}`,
  },
  uploads: {
    sign: '/api/uploads/sign',
  },
  contactShares: {
    list: '/api/contact-shares',
  },
  analytics: {
    summary: '/api/analytics/summary',
  },
  audit: {
    list: '/api/audit',
  },
  public: {
    card: (token: string) => `/api/public/cards/${id(token)}`,
    cardVcf: (token: string) => `/api/public/cards/${id(token)}/contact.vcf`,
    profile: (slug: string) => `/api/public/profiles/${id(slug)}`,
    profileVcf: (slug: string) => `/api/public/profiles/${id(slug)}/contact.vcf`,
    events: '/api/public/events',
    leads: '/api/public/leads',
    host: (hostname: string) => `/api/public/hosts/${id(hostname)}`,
  },
} as const;

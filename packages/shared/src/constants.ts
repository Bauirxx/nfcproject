// Constantes do contrato entre frontend e backend. Sem dependências: pode ser importado pela página pública.

export const ROLES = ['platform_admin', 'company_admin', 'company_editor', 'profile_owner'] as const;
export type Role = (typeof ROLES)[number];

/** Papéis que um company_admin pode atribuir a membros da sua empresa. */
export const MEMBER_ROLES = ['company_admin', 'company_editor', 'profile_owner'] as const;
export type MemberRole = (typeof MEMBER_ROLES)[number];

/** MFA TOTP obrigatório (CLAUDE.md, regra 1). */
export const MFA_REQUIRED_ROLES: readonly Role[] = ['platform_admin', 'company_admin'];

/**
 * Serviços que uma organização pode contratar (T-BE-25). O papel diz o que a pessoa pode fazer; o serviço
 * diz o que a organização comprou. A permissão efetiva é a interseção dos dois, resolvida no servidor a
 * partir da sessão. Esta lista é o espelho da tabela `app.services`, onde ficam os contratos de cada
 * cliente: tirar ou dar um serviço a um cliente é uma linha na base de dados, não um deploy.
 */
/**
 * Serviços contratáveis (T-BE-25). `leads` entrou depois, com a T-BE-30, e **não** é contratado por omissão:
 * é um serviço acrescentado, e nenhuma organização o contratou sem o pedir.
 */
export const SERVICES = ['profiles', 'cards', 'contact_sharing', 'analytics', 'themes', 'leads', 'custom_domain'] as const;
export type Service = (typeof SERVICES)[number];

/**
 * O que um cliente novo traz marcado no formulário: o serviço base da plataforma. `leads` (T-BE-30) e
 * `custom_domain` (T-BE-31) ficam de fora — são serviços acrescentados depois e ninguém os contratou sem os
 * pedir. É o mesmo critério do `default_contracted` das migrações 0015 e 0016, e não substitui a decisão do
 * operador: ele marca ou desmarca o que quiser antes de criar.
 */
export const DEFAULT_SERVICES: readonly Service[] = ['profiles', 'cards', 'contact_sharing', 'analytics', 'themes'];

/**
 * Faturação (T-BE-32). Os métodos locais estão aqui como **registo de uma confirmação**, não como
 * integração: o pagamento acontece no M-Pesa ou no e-Mola e o operador regista a referência (ADR-0040).
 */
export const INVOICE_STATUSES = ['issued', 'paid', 'cancelled'] as const;
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number];

export const PAYMENT_METHODS = ['mpesa', 'emola', 'transfer', 'cash'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

/** A plataforma fatura em meticais. Uma segunda moeda exige decidir conversão e arredondamento: outro ADR. */
export const CURRENCY = 'MZN';

/** Estado da verificação de posse de um domínio próprio (T-BE-31). */
export const DOMAIN_STATUSES = ['pending', 'verified', 'failed'] as const;
export type DomainStatus = (typeof DOMAIN_STATUSES)[number];

/** Estado de um contacto recebido pelo formulário público (T-BE-30). */
export const LEAD_STATUSES = ['new', 'read', 'archived'] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];

export const CARD_STATUSES = ['active', 'inactive', 'lost', 'blocked'] as const;
export type CardStatus = (typeof CARD_STATUSES)[number];

/**
 * Estado de uma unidade física no inventário (T-BE-26). Não confundir com o estado do **cartão lógico**
 * (`CARD_STATUSES`): um é o plástico no armazém, o outro é o que a página pública responde.
 */
export const CARD_UNIT_STATUSES = ['stock', 'assigned', 'returned', 'damaged', 'retired'] as const;
export type CardUnitStatus = (typeof CARD_UNIT_STATUSES)[number];

/**
 * O que a página pública faz com um cartão ativo (T-BE-29, ADR-0037): mostra o perfil, ou encaminha para um
 * destino aprovado. Mesmo no modo `redirect` o perfil continua a existir — é o destino de reserva.
 */
export const CARD_MODES = ['profile', 'redirect'] as const;
export type CardMode = (typeof CARD_MODES)[number];

export const CARD_ACTIONS = ['activate', 'deactivate', 'lost', 'block'] as const;
export type CardAction = (typeof CARD_ACTIONS)[number];

/** Transições assumidas pela interface (ADR-0004: por confirmar no backend). `blocked` é terminal. */
export const CARD_TRANSITIONS: Record<CardStatus, readonly CardAction[]> = {
  inactive: ['activate', 'lost', 'block'],
  active: ['deactivate', 'lost', 'block'],
  lost: ['activate', 'block'],
  blocked: [],
};

export const CARD_HISTORY_ACTIONS = [
  'created',
  'updated',
  'profile_linked',
  'profile_unlinked',
  'redirect_set',
  'redirect_cleared',
  'activated',
  'deactivated',
  'lost',
  'blocked',
] as const;
export type CardHistoryAction = (typeof CARD_HISTORY_ACTIONS)[number];

/** Lista fechada de eventos públicos (CLAUDE.md, regra 7). `contact_sent` só é registado pelo backend. */
export const PUBLIC_EVENT_TYPES = ['view', 'whatsapp_click', 'email_click', 'vcf_download'] as const;
export type PublicEventType = (typeof PUBLIC_EVENT_TYPES)[number];

export const CONTACT_TYPES = ['phone', 'whatsapp', 'email', 'website', 'location'] as const;
export type ContactType = (typeof CONTACT_TYPES)[number];

export const SHARE_CHANNELS = ['email', 'whatsapp', 'sms'] as const;
export type ShareChannel = (typeof SHARE_CHANNELS)[number];

/** Redes sociais aceites e respetivos domínios (CLAUDE.md, regra 4). */
export const SOCIAL_PLATFORMS = {
  linkedin: { label: 'LinkedIn', domains: ['linkedin.com'] },
  facebook: { label: 'Facebook', domains: ['facebook.com', 'fb.com'] },
  instagram: { label: 'Instagram', domains: ['instagram.com'] },
  x: { label: 'X', domains: ['x.com', 'twitter.com'] },
  youtube: { label: 'YouTube', domains: ['youtube.com', 'youtu.be'] },
  tiktok: { label: 'TikTok', domains: ['tiktok.com'] },
  github: { label: 'GitHub', domains: ['github.com'] },
  telegram: { label: 'Telegram', domains: ['t.me', 'telegram.me'] },
} as const satisfies Record<string, { label: string; domains: readonly string[] }>;
export type SocialPlatform = keyof typeof SOCIAL_PLATFORMS;
export const SOCIAL_PLATFORM_KEYS = Object.keys(SOCIAL_PLATFORMS) as [SocialPlatform, ...SocialPlatform[]];

export const THEME_TEMPLATES = ['classic', 'modern', 'minimal'] as const;
export type ThemeTemplate = (typeof THEME_TEMPLATES)[number];

export const DEFAULT_THEME = {
  template: 'classic',
  primaryColor: '#1e40af',
  backgroundColor: '#ffffff',
  textColor: '#0f172a',
  logoUrl: null,
} as const;

export const UPLOAD_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export type UploadMimeType = (typeof UPLOAD_MIME_TYPES)[number];

export const UPLOAD_PURPOSES = ['profile_photo', 'company_logo', 'theme_logo'] as const;
export type UploadPurpose = (typeof UPLOAD_PURPOSES)[number];

export const RATE_LIMIT_SCOPES = ['hour', 'day', 'company'] as const;
export type RateLimitScope = (typeof RATE_LIMIT_SCOPES)[number];

export const DEFAULT_PHONE_PREFIX = '+258';

export const LIMITS = {
  passwordMin: 12,
  passwordMax: 128,
  nameMin: 2,
  nameMax: 80,
  titleMax: 80,
  companyMax: 80,
  bioMax: 300,
  cardLabelMax: 60,
  locationMax: 200,
  noteMax: 200,
  contactsMax: 10,
  socialLinksMax: 8,
  urlMax: 2048,
  emailMax: 254,
  uploadMaxBytes: 2 * 1024 * 1024,
  /** Corpo máximo de um pedido JSON (CLAUDE.md, regra 7). Os uploads binários têm o seu limite. */
  requestBodyMaxBytes: 100 * 1024,
  photo: { minWidth: 200, minHeight: 200, maxWidth: 4000, maxHeight: 4000 },
  logo: { minWidth: 64, minHeight: 64, maxWidth: 4000, maxHeight: 4000 },
  sharesPerHour: 10,
  sharesPerDay: 50,
  pageSizeMax: 100,
  /**
   * Destino do modo de redirecionamento (T-BE-29). Bem abaixo do `urlMax`: um destino é um endereço que
   * alguém escreve à mão num formulário e que vai ser mostrado ao visitante antes de se lá ir.
   */
  redirectUrlMax: 300,
  redirectDomainMax: 253,
  /** Mensagem do formulário público de contacto (T-BE-30). Maior do que a nota de um envio, e ainda assim curta. */
  leadMessageMax: 500,
} as const;

/** Ações registadas na auditoria (ADR-0004: lista por confirmar no backend). */
export const AUDIT_ACTIONS = [
  'auth.login',
  'auth.login_failed',
  'auth.logout',
  'auth.mfa_enabled',
  'auth.password_changed',
  'auth.sessions_revoked',
  'company.created',
  'company.updated',
  'company.status_changed',
  'company.kind_changed',
  'company.services_changed',
  'member.invited',
  'member.role_changed',
  'member.removed',
  'member.mfa_reset',
  'card.created',
  'card.updated',
  'card.activated',
  'card.deactivated',
  'card.lost',
  'card.blocked',
  'card.unit_linked',
  'card.unit_unlinked',
  'card.redirect_set',
  'card.redirect_cleared',
  'inventory.lot_created',
  'inventory.units_added',
  'inventory.unit_assigned',
  'inventory.unit_released',
  'redirect.domain_added',
  'redirect.domain_removed',
  'lead.status_changed',
  'lead.deleted',
  'domain.added',
  'domain.verified',
  'domain.removed',
  'invoice.issued',
  'invoice.cancelled',
  'payment.recorded',
  'access.granted',
  'access.revoked',
  'profile.created',
  'profile.updated',
  'contact.sent',
] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];

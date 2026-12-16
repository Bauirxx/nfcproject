// Matriz de permissões: papel ∩ serviços contratados (T-BE-25). No frontend serve apenas a usabilidade
// (esconder menus e ações); o controlo de acesso real é sempre do backend, a partir da sessão.
import { MFA_REQUIRED_ROLES, type Role, type Service } from './constants';

export const PERMISSIONS = [
  'dashboard.view',
  'companies.manage',
  'members.manage',
  'members.resetMfa',
  'companies.resetAdminMfa',
  'cards.view',
  'cards.manage',
  'profiles.view',
  'profiles.create',
  'profiles.edit',
  'profiles.assignOwner',
  'contact.send',
  'themes.manage',
  'analytics.view',
  'analytics.filterByCompany',
  'audit.view',
  'account.manage',
  /** Diagnóstico de infraestrutura (cadeia de proxies). Só o operador da plataforma (ADR-0032). */
  'platform.diagnostics',
  /** Inventário de cartões físicos: lotes, unidades e atribuições. Só o operador (T-BE-26). */
  'inventory.manage',
  /** Conceder e revogar acesso delegado aos dados privados de um cliente. Só o operador (T-BE-27). */
  'access.manage',
  /** Ver as delegações sobre a sua organização: é a transparência que dá sentido à delegação (T-BE-27). */
  'access.view',
  /** Aprovar e retirar domínios de destino do modo de redirecionamento. Só o operador (T-BE-29). */
  'redirects.manage',
  /** Ler a lista de domínios aprovados, para saber o que se pode escrever no destino de um cartão (T-BE-29). */
  'redirects.view',
  /** Ver os contactos deixados no formulário público da organização (T-BE-30). */
  'leads.view',
  /** Marcar como lido/arquivado e apagar contactos recebidos (T-BE-30). */
  'leads.manage',
  /** Registar, verificar e remover domínios próprios da organização (T-BE-31). */
  'domains.manage',
  /** Ver as faturas e os pagamentos da sua organização (T-BE-32). */
  'billing.view',
  /** Emitir faturas, cancelá-las e registar pagamentos. Só o operador (T-BE-32). */
  'billing.manage',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

const MATRIX: Record<Role, readonly Permission[]> = {
  platform_admin: [
    'dashboard.view',
    'companies.manage',
    'companies.resetAdminMfa',
    'analytics.view',
    'analytics.filterByCompany',
    'audit.view',
    'account.manage',
    'platform.diagnostics',
    'inventory.manage',
    'access.manage',
    'access.view',
    'redirects.manage',
    'redirects.view',
    'domains.manage',
    'billing.view',
    'billing.manage',
  ],
  company_admin: [
    'dashboard.view',
    'members.manage',
    'members.resetMfa',
    'cards.view',
    'cards.manage',
    'profiles.view',
    'profiles.create',
    'profiles.edit',
    'profiles.assignOwner',
    'contact.send',
    'themes.manage',
    'analytics.view',
    'audit.view',
    'account.manage',
    'access.view',
    'redirects.view',
    'leads.view',
    'leads.manage',
    'domains.manage',
    'billing.view',
  ],
  company_editor: [
    'dashboard.view',
    'cards.view',
    'cards.manage',
    'profiles.view',
    'profiles.create',
    'profiles.edit',
    'contact.send',
    'themes.manage',
    'analytics.view',
    'account.manage',
    'redirects.view',
    'leads.view',
    'leads.manage',
  ],
  // O dono do perfil vê os contactos que lhe deixaram **a ele**, e pode arrumá-los. É o destinatário deles.
  profile_owner: [
    'dashboard.view',
    'profiles.view',
    'profiles.edit',
    'contact.send',
    'analytics.view',
    'account.manage',
    'leads.view',
    'leads.manage',
  ],
};

/**
 * Serviço de que cada permissão depende, ou `null` se a permissão é estrutural — existe em qualquer
 * organização, independentemente do que ela contratou (entrar no painel, gerir a conta, gerir membros,
 * ver a auditoria dos próprios atos) ou é do operador da plataforma, que não contrata serviços a si mesmo.
 *
 * É um `Record` exaustivo de propósito: acrescentar uma permissão sem decidir de que serviço depende passa
 * a ser um erro de compilação, e não uma permissão que escapa à interseção por esquecimento.
 */
export const PERMISSION_SERVICE: Record<Permission, Service | null> = {
  'dashboard.view': null,
  'companies.manage': null,
  'members.manage': null,
  'members.resetMfa': null,
  'companies.resetAdminMfa': null,
  'cards.view': 'cards',
  'cards.manage': 'cards',
  'profiles.view': 'profiles',
  'profiles.create': 'profiles',
  'profiles.edit': 'profiles',
  'profiles.assignOwner': 'profiles',
  'contact.send': 'contact_sharing',
  'themes.manage': 'themes',
  'analytics.view': 'analytics',
  'analytics.filterByCompany': null,
  'audit.view': null,
  'account.manage': null,
  'platform.diagnostics': null,
  // O inventário é da plataforma: não é um serviço que um cliente contrate.
  'inventory.manage': null,
  // Saber quem acedeu aos seus dados não é um serviço que se compre: é de quem é dono dos dados.
  'access.manage': null,
  'access.view': null,
  // Aprovar domínios é da plataforma. Ler a lista só interessa a quem gere cartões, por isso segue o
  // serviço `cards`: um cliente que não contratou cartões não tem destino nenhum para escolher.
  'redirects.manage': null,
  'redirects.view': 'cards',
  // Depende do serviço contratado: sem `leads`, o formulário não aparece e não há nada para ver.
  'leads.view': 'leads',
  'leads.manage': 'leads',
  // O domínio próprio é um serviço à parte: quem não o contratou não o regista.
  'domains.manage': 'custom_domain',
  // Pagar não é um serviço que se contrate: é a contrapartida de todos os outros.
  'billing.view': null,
  'billing.manage': null,
};

/**
 * O que é preciso saber para decidir uma permissão. O utilizador da sessão satisfaz esta forma, por isso
 * nos sítios onde há sessão escreve-se `can(user, 'cards.view')`.
 *
 * Os serviços são sempre os da sessão, resolvidos no servidor a partir de `app.company_services`: um
 * pedido do cliente nunca os traz.
 */
export interface AccessContext {
  role: Role;
  services: readonly Service[];
}

/**
 * Verdadeiro se o papel concede a permissão **e** a organização contratou o serviço de que ela depende.
 *
 * O `platform_admin` está isento da interseção, e isso é o modelo e não uma exceção de conveniência: um
 * serviço é um contrato entre a plataforma e um cliente, e o operador não é cliente de si próprio — não tem
 * organização, logo nunca teria serviço nenhum. Sem a isenção, as estatísticas da plataforma
 * (`analytics.view`) desapareciam para quem a opera. A isenção é estreita porque a matriz é estreita: o
 * operador não tem nenhuma permissão sobre cartões, perfis, temas ou envio de contacto, e é a matriz que o
 * garante. É da mesma família do `or current_setting('app.is_platform_admin')` das políticas RLS, que a
 * T-BE-27 (acesso delegado) vai rever — quando isso acontecer, este ponto também deve ser revisto.
 */
export function can(access: AccessContext, permission: Permission): boolean {
  if (!MATRIX[access.role].includes(permission)) return false;
  if (access.role === 'platform_admin') return true;
  const service = PERMISSION_SERVICE[permission];
  return service === null || access.services.includes(service);
}

/** Permissões efetivas: as do papel que os serviços contratados deixam passar. */
export function permissionsOf(access: AccessContext): readonly Permission[] {
  return MATRIX[access.role].filter((permission) => can(access, permission));
}

/** Permissões que o papel concede, antes da interseção com os serviços. Para testes e documentação. */
export function permissionsOfRole(role: Role): readonly Permission[] {
  return MATRIX[role];
}

/** Serviços de que um papel precisa para usar tudo o que lhe é concedido. */
export function servicesOfRole(role: Role): readonly Service[] {
  const services = new Set<Service>();
  for (const permission of MATRIX[role]) {
    const service = PERMISSION_SERVICE[permission];
    if (service !== null) services.add(service);
  }
  return [...services];
}

export function requiresMfa(role: Role): boolean {
  return MFA_REQUIRED_ROLES.includes(role);
}

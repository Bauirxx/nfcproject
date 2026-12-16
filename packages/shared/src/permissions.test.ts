import { describe, expect, it } from 'vitest';
import { CARD_STATUSES, CARD_TRANSITIONS, ROLES, SERVICES, type Role } from './constants';
import {
  PERMISSION_SERVICE,
  PERMISSIONS,
  can,
  permissionsOf,
  permissionsOfRole,
  requiresMfa,
  servicesOfRole,
} from './permissions';

/** Organização que contratou tudo: isola o eixo do papel do eixo dos serviços. */
const todos = (role: Role) => ({ role, services: [...SERVICES] });

describe('matriz de permissões', () => {
  it('só usa permissões conhecidas e todos os papéis têm painel e conta', () => {
    for (const role of ROLES) {
      for (const permission of permissionsOfRole(role)) {
        expect(PERMISSIONS).toContain(permission);
      }
      expect(can(todos(role), 'dashboard.view')).toBe(true);
      expect(can(todos(role), 'account.manage')).toBe(true);
    }
  });

  it('platform_admin gere empresas, mas não cartões nem membros de uma empresa', () => {
    expect(can(todos('platform_admin'), 'companies.manage')).toBe(true);
    expect(can(todos('platform_admin'), 'analytics.filterByCompany')).toBe(true);
    expect(can(todos('platform_admin'), 'audit.view')).toBe(true);
    expect(can(todos('platform_admin'), 'cards.manage')).toBe(false);
    expect(can(todos('platform_admin'), 'members.manage')).toBe(false);
  });

  it('company_admin gere membros, cartões, perfis e vê a auditoria', () => {
    expect(can(todos('company_admin'), 'members.manage')).toBe(true);
    expect(can(todos('company_admin'), 'cards.manage')).toBe(true);
    expect(can(todos('company_admin'), 'profiles.assignOwner')).toBe(true);
    expect(can(todos('company_admin'), 'audit.view')).toBe(true);
    expect(can(todos('company_admin'), 'companies.manage')).toBe(false);
  });

  it('company_editor não gere membros nem vê a auditoria', () => {
    expect(can(todos('company_editor'), 'cards.manage')).toBe(true);
    expect(can(todos('company_editor'), 'profiles.edit')).toBe(true);
    expect(can(todos('company_editor'), 'members.manage')).toBe(false);
    expect(can(todos('company_editor'), 'audit.view')).toBe(false);
    expect(can(todos('company_editor'), 'profiles.assignOwner')).toBe(false);
  });

  it('profile_owner edita o seu perfil e envia o contacto, sem gerir cartões', () => {
    expect(can(todos('profile_owner'), 'profiles.edit')).toBe(true);
    expect(can(todos('profile_owner'), 'contact.send')).toBe(true);
    expect(can(todos('profile_owner'), 'cards.view')).toBe(false);
    expect(can(todos('profile_owner'), 'profiles.create')).toBe(false);
    expect(can(todos('profile_owner'), 'themes.manage')).toBe(false);
  });

  it('faturação: emitir é do operador, ler é também do cliente (T-BE-32, ADR-0040)', () => {
    expect(can(todos('platform_admin'), 'billing.manage')).toBe(true);
    expect(can(todos('platform_admin'), 'billing.view')).toBe(true);
    expect(can(todos('company_admin'), 'billing.view')).toBe(true);
    expect(can(todos('company_admin'), 'billing.manage')).toBe(false);
    for (const role of ['company_editor', 'profile_owner'] as const) {
      expect(can(todos(role), 'billing.view')).toBe(false);
    }
  });

  it('ver as faturas não depende de serviço contratado: é a contrapartida dos outros', () => {
    expect(PERMISSION_SERVICE['billing.view']).toBeNull();
    expect(PERMISSION_SERVICE['billing.manage']).toBeNull();
    expect(can({ role: 'company_admin', services: [] }, 'billing.view')).toBe(true);
  });

  it('captação de contactos: depende do serviço `leads` e chega ao dono do perfil (T-BE-30)', () => {
    expect(can(todos('company_admin'), 'leads.view')).toBe(true);
    expect(can(todos('profile_owner'), 'leads.view')).toBe(true);
    expect(can({ role: 'company_admin', services: [] }, 'leads.view')).toBe(false);
    expect(can({ role: 'profile_owner', services: [] }, 'leads.manage')).toBe(false);
    // Os contactos são dados do cliente: o operador da plataforma não lhes acede (ADR-0036).
    expect(can(todos('platform_admin'), 'leads.view')).toBe(false);
  });

  it('domínios próprios: quem manda no DNS é o cliente, e o operador vê para os ligar ao alojamento (T-BE-31)', () => {
    expect(can(todos('company_admin'), 'domains.manage')).toBe(true);
    expect(can(todos('platform_admin'), 'domains.manage')).toBe(true);
    expect(can({ role: 'company_admin', services: [] }, 'domains.manage')).toBe(false);
    expect(can(todos('company_editor'), 'domains.manage')).toBe(false);
  });

  it('a lista de domínios de destino é da plataforma; quem gere cartões só a lê (T-BE-29)', () => {
    expect(can(todos('platform_admin'), 'redirects.manage')).toBe(true);
    expect(can(todos('company_admin'), 'redirects.manage')).toBe(false);
    expect(can(todos('company_admin'), 'redirects.view')).toBe(true);
    expect(can(todos('company_editor'), 'redirects.view')).toBe(true);
    expect(can(todos('profile_owner'), 'redirects.view')).toBe(false);
  });

  it('reposição do MFA: o platform_admin só a dos administradores, o company_admin só na sua empresa (ADR-0023)', () => {
    // Âmbitos diferentes, por isso permissões diferentes.
    expect(can(todos('platform_admin'), 'companies.resetAdminMfa')).toBe(true);
    expect(can(todos('platform_admin'), 'members.resetMfa')).toBe(false);
    expect(can(todos('company_admin'), 'members.resetMfa')).toBe(true);
    expect(can(todos('company_admin'), 'companies.resetAdminMfa')).toBe(false);
    for (const role of ['company_editor', 'profile_owner'] as const) {
      expect(can(todos(role), 'members.resetMfa')).toBe(false);
      expect(can(todos(role), 'companies.resetAdminMfa')).toBe(false);
    }
  });

  it('só platform_admin vê empresas e filtra por empresa', () => {
    for (const role of ROLES.filter((r) => r !== 'platform_admin')) {
      expect(can(todos(role), 'companies.manage')).toBe(false);
      expect(can(todos(role), 'analytics.filterByCompany')).toBe(false);
    }
  });
});

describe('serviços contratados (T-BE-25)', () => {
  it('toda a permissão declara de que serviço depende, ou que não depende de nenhum', () => {
    expect(Object.keys(PERMISSION_SERVICE).sort()).toEqual([...PERMISSIONS].sort());
    for (const service of Object.values(PERMISSION_SERVICE)) {
      if (service !== null) expect(SERVICES).toContain(service);
    }
  });

  it('sem nenhum serviço contratado, sobra apenas o que é estrutural', () => {
    const sem = { role: 'company_admin', services: [] } as const;
    // Entrar no painel, gerir a conta, gerir a equipa e ver a auditoria não se compram: são da organização.
    expect(can(sem, 'dashboard.view')).toBe(true);
    expect(can(sem, 'account.manage')).toBe(true);
    expect(can(sem, 'members.manage')).toBe(true);
    expect(can(sem, 'audit.view')).toBe(true);
    // O que é serviço, desaparece.
    expect(can(sem, 'cards.manage')).toBe(false);
    expect(can(sem, 'profiles.view')).toBe(false);
    expect(can(sem, 'contact.send')).toBe(false);
    expect(can(sem, 'analytics.view')).toBe(false);
    expect(can(sem, 'themes.manage')).toBe(false);
  });

  it('contratar um serviço só abre as permissões desse serviço', () => {
    const soPerfis = { role: 'company_editor', services: ['profiles'] } as const;
    expect(can(soPerfis, 'profiles.edit')).toBe(true);
    expect(can(soPerfis, 'profiles.create')).toBe(true);
    expect(can(soPerfis, 'cards.view')).toBe(false);
    expect(can(soPerfis, 'themes.manage')).toBe(false);
  });

  it('o serviço não promove quem o papel já recusa', () => {
    // Um profile_owner numa organização com tudo contratado continua sem criar perfis nem gerir cartões.
    expect(can(todos('profile_owner'), 'profiles.create')).toBe(false);
    expect(can(todos('profile_owner'), 'cards.manage')).toBe(false);
    expect(can(todos('company_editor'), 'members.manage')).toBe(false);
  });

  it('o platform_admin não depende de serviços: sem nenhum contratado pode o mesmo', () => {
    // Não é cliente de si próprio: não tem organização, logo nunca teria serviço nenhum. Sem a isenção, as
    // estatísticas da plataforma desapareciam para quem a opera.
    const operador = { role: 'platform_admin', services: [] } as const;
    expect(permissionsOf(operador)).toEqual(permissionsOfRole('platform_admin'));
    expect(can(operador, 'analytics.view')).toBe(true);
  });

  it('a isenção do platform_admin não lhe dá nada que a matriz não dê', () => {
    // O risco de uma isenção é alargar o alcance por engano: aqui ela não pode, porque a matriz é verificada
    // primeiro. Sem organização, o operador continua sem cartões, perfis, temas nem envio de contacto.
    const operador = { role: 'platform_admin', services: [...SERVICES] } as const;
    for (const permission of ['cards.manage', 'profiles.edit', 'themes.manage', 'contact.send'] as const) {
      expect(can(operador, permission)).toBe(false);
    }
  });

  it('as permissões efetivas são a interseção, e nunca maiores do que as do papel', () => {
    for (const role of ROLES.filter((r) => r !== 'platform_admin')) {
      const comTudo = permissionsOf(todos(role));
      const semNada = permissionsOf({ role, services: [] });
      expect(comTudo).toEqual(permissionsOfRole(role));
      expect(semNada.length).toBeLessThanOrEqual(comTudo.length);
      for (const permission of semNada) expect(comTudo).toContain(permission);
    }
  });

  it('cada serviço é necessário a algum papel: não há serviço que não abra nada', () => {
    const uteis = new Set(ROLES.flatMap((role) => servicesOfRole(role)));
    for (const service of SERVICES) expect(uteis).toContain(service);
  });
});

describe('requiresMfa', () => {
  it('é obrigatório para administradores', () => {
    expect(requiresMfa('platform_admin')).toBe(true);
    expect(requiresMfa('company_admin')).toBe(true);
    expect(requiresMfa('company_editor')).toBe(false);
    expect(requiresMfa('profile_owner')).toBe(false);
  });
});

describe('transições de estado do cartão', () => {
  it('cobre todos os estados e blocked é terminal', () => {
    expect(Object.keys(CARD_TRANSITIONS).sort()).toEqual([...CARD_STATUSES].sort());
    expect(CARD_TRANSITIONS.blocked).toEqual([]);
  });

  it('nenhum estado permite a ação que leva ao próprio estado', () => {
    expect(CARD_TRANSITIONS.active).not.toContain('activate');
    expect(CARD_TRANSITIONS.inactive).not.toContain('deactivate');
    expect(CARD_TRANSITIONS.lost).not.toContain('lost');
  });
});

import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { SERVICES, type Service } from '@nfc-business/shared/constants';
import { describe, expect, it } from 'vitest';
import { auditActorOf, dbContextOf, requirePermission } from './access';
import type { AuthedRequest } from './auth.guard';
import type { SessionUser } from './session-user';

const base: SessionUser = {
  id: 'u1',
  name: 'Ana',
  email: 'ana@acme.test',
  role: 'company_admin',
  companyId: 'co_acme',
  companyName: 'ACME',
  services: [...SERVICES],
  mfaEnabled: true,
  mfaRequired: true,
};

const req = (user: SessionUser | null) => ({ user: user ?? undefined }) as unknown as AuthedRequest;
const com = (services: Service[], overrides: Partial<SessionUser> = {}) => req({ ...base, services, ...overrides });

/** Código de erro da exceção, como sai na resposta. */
function codeOf(call: () => unknown): string {
  try {
    call();
  } catch (error) {
    const response = (error as { response?: { error?: { code?: string } } }).response;
    return response?.error?.code ?? 'sem_codigo';
  }
  return 'sem_erro';
}

describe('requirePermission', () => {
  it('sem sessão é 401, e não 403: não se fala de permissões a quem não está autenticado', () => {
    expect(() => requirePermission(req(null), 'dashboard.view')).toThrow(UnauthorizedException);
    expect(codeOf(() => requirePermission(req(null), 'dashboard.view'))).toBe('unauthenticated');
  });

  it('com o papel e o serviço, devolve o utilizador da sessão', () => {
    expect(requirePermission(com([...SERVICES]), 'cards.manage').id).toBe('u1');
  });

  // T-BE-25: a permissão efetiva é papel ∩ serviços contratados.
  it('sem o serviço contratado recusa, mesmo com o papel certo', () => {
    expect(() => requirePermission(com(['profiles']), 'cards.manage')).toThrow(ForbiddenException);
    expect(codeOf(() => requirePermission(com(['profiles']), 'cards.manage'))).toBe('service_not_contracted');
  });

  it('o que não depende de serviço nenhum passa sem contratos', () => {
    for (const permission of ['dashboard.view', 'account.manage', 'members.manage', 'audit.view'] as const) {
      expect(requirePermission(com([]), permission).id).toBe('u1');
    }
  });

  it('quando é o papel que recusa, o erro é do papel e não do contrato', () => {
    // Um company_admin não gere empresas: dizer-lhe que falta um serviço mandava a interface explicar um
    // contrato que não é o problema.
    expect(codeOf(() => requirePermission(com([...SERVICES]), 'companies.manage'))).toBe('forbidden');
    // E com o papel a recusar **e** o serviço a faltar, continua a ser do papel.
    expect(codeOf(() => requirePermission(com([], { role: 'profile_owner' }), 'cards.view'))).toBe('forbidden');
  });

  it('o operador da plataforma não precisa de serviços contratados', () => {
    const operador = com([], { role: 'platform_admin', companyId: null, companyName: null });
    expect(requirePermission(operador, 'companies.manage').role).toBe('platform_admin');
    expect(requirePermission(operador, 'analytics.view').role).toBe('platform_admin');
  });
});

describe('dbContextOf e auditActorOf', () => {
  it('a empresa e o papel vêm da sessão, nunca do cliente', () => {
    expect(dbContextOf({ ...base, services: [] })).toEqual({ companyId: 'co_acme', isPlatformAdmin: false });
    expect(dbContextOf({ ...base, role: 'platform_admin', companyId: null })).toEqual({
      companyId: null,
      isPlatformAdmin: true,
    });
  });

  it('o autor da auditoria identifica-se sem segredos (regra 11)', () => {
    const actor = auditActorOf(base);
    expect(actor).toEqual({
      id: 'u1',
      name: 'Ana',
      email: 'ana@acme.test',
      companyId: 'co_acme',
      isPlatformAdmin: false,
    });
  });
});

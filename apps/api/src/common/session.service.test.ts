import type { Request } from 'express';
import { describe, expect, it, vi } from 'vitest';
import type { DatabaseService, DbContext, Queryable } from '../database/database.service';
import type { SupabaseAuthService } from '../supabase/supabase-auth.service';
import { ACCESS_TOKEN_COOKIE, SessionService, readCookie } from './session.service';
import type { AuthIdentity } from './session-user';

const jwt = (aal: string) => `h.${Buffer.from(JSON.stringify({ aal })).toString('base64url')}.s`;
const TOKEN_AAL1 = jwt('aal1');
const TOKEN_AAL2 = jwt('aal2');

const editor: AuthIdentity = {
  id: 'u1',
  email: 'edu@acme.test',
  name: 'Edu',
  role: 'company_editor',
  companyId: 'co_acme',
  mfaEnabled: false,
};

function requestWithCookie(cookie?: string): Request {
  return { headers: cookie === undefined ? {} : { cookie } } as unknown as Request;
}

interface MirrorRow {
  role: string;
  company_id: string | null;
  name: string | null;
  company_status: 'active' | 'inactive' | null;
}

function setup(
  identity: AuthIdentity | null,
  options: {
    mirror?: MirrorRow | null;
    companyName?: string | null;
    /** Serviços contratados devolvidos pela segunda consulta (T-BE-25). */
    services?: string[] | null;
    configured?: boolean;
  } = {},
) {
  const {
    mirror = { role: 'company_editor', company_id: 'co_acme', name: 'Edu', company_status: 'active' },
    companyName = 'ACME',
    services = ['profiles', 'cards'],
  } = options;
  const supabase = { getUser: vi.fn(async () => identity) } as unknown as SupabaseAuthService;
  const contexts: DbContext[] = [];
  const withContext = vi.fn(async (ctx: DbContext, work: (db: Queryable) => Promise<unknown>) => {
    contexts.push(ctx);
    // A primeira chamada é a leitura do espelho (SELECT role, company_id, name from app.users);
    // a segunda é a leitura da organização (nome e serviços contratados).
    const first = contexts.length === 1;
    const query: Queryable['query'] = vi.fn(async () => {
      if (first) return { rows: mirror ? [mirror] : [] } as never;
      return { rows: companyName ? [{ name: companyName, services }] : [] } as never;
    }) as never;
    return work({ query });
  });
  const database = { configured: options.configured ?? true, withContext } as unknown as DatabaseService;
  return { service: new SessionService(supabase, database), supabase, database, contexts };
}

describe('readCookie', () => {
  it('lê o valor de um cookie entre vários e tolera valores mal codificados', () => {
    expect(readCookie('a=1; nfc_access=abc; b=2', ACCESS_TOKEN_COOKIE)).toBe('abc');
    expect(readCookie('outro=1', ACCESS_TOKEN_COOKIE)).toBeNull();
    expect(readCookie(undefined, ACCESS_TOKEN_COOKIE)).toBeNull();
    expect(readCookie('nfc_access=%E0%A4%A', ACCESS_TOKEN_COOKIE)).toBeNull();
  });
});

describe('SessionService', () => {
  it('sem cookie não há sessão e o Supabase não é chamado', async () => {
    const { service, supabase } = setup(editor);
    expect(await service.resolve(requestWithCookie())).toBeNull();
    expect(supabase.getUser).not.toHaveBeenCalled();
  });

  it('completa o utilizador com o papel e a empresa do espelho app.users (ADR-0027)', async () => {
    const { service, contexts } = setup(editor);
    const session = await service.resolve(requestWithCookie(`nfc_access=${TOKEN_AAL1}`));
    expect(session?.user).toEqual({
      id: 'u1',
      name: 'Edu',
      email: 'edu@acme.test',
      role: 'company_editor',
      companyId: 'co_acme',
      companyName: 'ACME',
      services: ['profiles', 'cards'],
      mfaEnabled: false,
      mfaRequired: false,
    });
    // Duas transações: a primeira põe `app.user_id` (lê o espelho); a segunda lê a organização.
    expect(contexts).toEqual([
      { companyId: null, userId: 'u1', isPlatformAdmin: false },
      { companyId: 'co_acme', userId: 'u1', isPlatformAdmin: false },
    ]);
    expect(session).toMatchObject({ mfaPending: false, mfaSetupRequired: false });
  });

  it('se o espelho e o app_metadata divergirem, o espelho ganha (ADR-0027)', async () => {
    const { service } = setup(
      { ...editor, role: 'company_editor', companyId: 'co_outra' },
      { mirror: { role: 'platform_admin', company_id: null, name: 'Edu Admin', company_status: null }, companyName: null },
    );
    const session = await service.resolve(requestWithCookie(`nfc_access=${TOKEN_AAL1}`));
    expect(session?.user).toMatchObject({ role: 'platform_admin', companyId: null, name: 'Edu Admin', mfaRequired: true });
  });

  it('sem linha em app.users não há sessão (negar por defeito, ADR-0027)', async () => {
    const { service } = setup(editor, { mirror: null });
    expect(await service.resolve(requestWithCookie(`nfc_access=${TOKEN_AAL1}`))).toBeNull();
  });

  it('um papel inválido no espelho conta como sem linha (negar por defeito)', async () => {
    const { service } = setup(editor, {
      mirror: { role: 'root', company_id: 'co_acme', name: null, company_status: 'active' },
    });
    expect(await service.resolve(requestWithCookie(`nfc_access=${TOKEN_AAL1}`))).toBeNull();
  });

  it('empresa inativa nega sessão a membro (T-BE-21)', async () => {
    const { service } = setup(editor, {
      mirror: { role: 'company_admin', company_id: 'co_acme', name: 'Edu', company_status: 'inactive' },
    });
    expect(await service.resolve(requestWithCookie(`nfc_access=${TOKEN_AAL1}`))).toBeNull();
  });

  it('empresa inativa não afeta platform_admin (sem empresa, T-BE-21)', async () => {
    const { service } = setup(
      { ...editor, role: 'platform_admin', companyId: null },
      { mirror: { role: 'platform_admin', company_id: null, name: 'Edu Admin', company_status: null }, companyName: null },
    );
    const session = await service.resolve(requestWithCookie(`nfc_access=${TOKEN_AAL1}`));
    expect(session?.user).toMatchObject({ role: 'platform_admin', companyId: null });
  });

  // T-BE-25: os serviços contratados decidem permissões, por isso valem as mesmas regras da sessão.
  it('um serviço que o código não conhece é ignorado', async () => {
    const { service } = setup(editor, { services: ['cards', 'servico_inventado'] });
    const session = await service.resolve(requestWithCookie(`nfc_access=${TOKEN_AAL1}`));
    expect(session?.user.services).toEqual(['cards']);
  });

  it('se a leitura da organização falhar, a sessão fica sem serviços (negar por defeito)', async () => {
    const supabase = { getUser: vi.fn(async () => editor) } as unknown as SupabaseAuthService;
    let call = 0;
    const withContext = vi.fn(async (_ctx: DbContext, work: (db: Queryable) => Promise<unknown>) => {
      call += 1;
      // O espelho lê-se; a leitura da organização rebenta.
      if (call > 1) throw new Error('rede');
      const query: Queryable['query'] = vi.fn(async () => ({
        rows: [{ role: 'company_editor', company_id: 'co_acme', name: 'Edu', company_status: 'active' }],
      })) as never;
      return work({ query });
    });
    const database = { configured: true, withContext } as unknown as DatabaseService;
    const session = await new SessionService(supabase, database).resolve(
      requestWithCookie(`nfc_access=${TOKEN_AAL1}`),
    );
    // A sessão existe — quem falhou não foi a autenticação —, mas sem serviços não passa nada que dependa
    // deles: uma falha de leitura tira acesso em vez de o dar.
    expect(session?.user.services).toEqual([]);
    expect(session?.user.companyName).toBeNull();
  });

  it('administrador sem MFA: sessão válida mas só para configurar o MFA', async () => {
    const { service } = setup(
      { ...editor, role: 'platform_admin', companyId: null },
      { mirror: { role: 'platform_admin', company_id: null, name: 'Edu', company_status: null }, companyName: null },
    );
    const session = await service.resolve(requestWithCookie(`nfc_access=${TOKEN_AAL1}`));
    expect(session?.user).toMatchObject({ mfaRequired: true, mfaEnabled: false, companyName: null });
    expect(session?.mfaSetupRequired).toBe(true);
  });

  it('com MFA ativo, só há sessão depois de verificar o segundo fator (aal2)', async () => {
    const identityMfa: AuthIdentity = { ...editor, role: 'company_admin', mfaEnabled: true };
    const mirror: MirrorRow = { role: 'company_admin', company_id: 'co_acme', name: 'Edu', company_status: 'active' };
    expect(
      await setup(identityMfa, { mirror }).service.getUser(requestWithCookie(`nfc_access=${TOKEN_AAL1}`)),
    ).toBeNull();
    expect(
      (await setup(identityMfa, { mirror }).service.resolve(requestWithCookie(`nfc_access=${TOKEN_AAL1}`)))?.mfaPending,
    ).toBe(true);
    expect(
      await setup(identityMfa, { mirror }).service.getUser(requestWithCookie(`nfc_access=${TOKEN_AAL2}`)),
    ).toMatchObject({ mfaEnabled: true });
  });

  it('com um token que o Supabase rejeita não há sessão', async () => {
    const { service } = setup(null);
    expect(await service.getUser(requestWithCookie('nfc_access=token-mau'))).toBeNull();
  });

  it('sem base de dados configurada não há sessão (fase B exige o espelho)', async () => {
    const { service } = setup(editor, { configured: false });
    expect(await service.resolve(requestWithCookie(`nfc_access=${TOKEN_AAL1}`))).toBeNull();
  });

  it('se o nome no espelho vier vazio, cai no nome lido do Supabase', async () => {
    const { service } = setup(editor, {
      mirror: { role: 'company_editor', company_id: 'co_acme', name: '   ', company_status: 'active' },
    });
    const session = await service.resolve(requestWithCookie(`nfc_access=${TOKEN_AAL1}`));
    expect(session?.user.name).toBe('Edu');
  });
});

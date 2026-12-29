import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { memberSchema } from '@nfc-business/shared/schemas';
import { describe, expect, it, vi } from 'vitest';
import type { AuditService } from '../audit/audit.service';
import type { AuthedRequest } from '../common/auth.guard';
import type { SessionUser } from '../common/session-user';
import { loadEnv } from '../config/env';
import type { DatabaseService, Queryable } from '../database/database.service';
import type { SupabaseAdminService } from '../supabase/supabase-admin.service';
import { MembersController, RESENDS_PER_MEMBER_PER_HOUR } from './members.controller';
import { MembersService, type MemberRow } from './members.service';
import { SERVICES } from '@nfc-business/shared/constants';

const admin: SessionUser = {
  id: 'admin-1',
  name: 'Ana',
  email: 'ana@acme.test',
  role: 'company_admin',
  companyId: 'co_a',
  companyName: 'ACME',
  services: [...SERVICES],
  mfaEnabled: true,
  mfaRequired: true,
};
const req = (user: SessionUser = admin) => ({ user }) as unknown as AuthedRequest;
const row = (overrides: Partial<MemberRow> = {}): MemberRow => ({
  id: 'u-2',
  name: null,
  email: 'novo@acme.test',
  role: 'company_editor',
  status: 'invited',
  created_at: new Date('2026-11-18T10:00:00Z'),
  ...overrides,
});

const platformAdmin: SessionUser = {
  id: 'pa-1',
  name: 'Marta',
  email: 'marta@nfcbusiness.test',
  role: 'platform_admin',
  companyId: null,
  companyName: null,
  services: [...SERVICES],
  mfaEnabled: true,
  mfaRequired: true,
};

/** O limitador precisa de uma resposta para pôr o `Retry-After` (ADR-0004). */
const res = () => ({ setHeader: vi.fn() }) as unknown as import('express').Response;

interface SetupOptions {
  inviteResult?: Awaited<ReturnType<SupabaseAdminService['invite']>>;
  resendResult?: Awaited<ReturnType<SupabaseAdminService['resendInvite']>>;
  rows?: MemberRow[];
  failInsert?: boolean;
  factors?: { id: string; status: string }[];
  /** Organização lida pelo `assertCanInvite` (T-BE-24). `null` simula a linha que não aparece. */
  organization?: { kind: string; members: number } | null;
}

function setup(options: SetupOptions = {}) {
  const adminService = {
    invite: vi.fn(async () => options.inviteResult ?? { status: 'invited', userId: 'u-2' }),
    resendInvite: vi.fn(async () => options.resendResult ?? { status: 'sent' }),
    setRole: vi.fn(async () => undefined),
    deleteUser: vi.fn(async () => undefined),
    listMfaFactors: vi.fn(async () => options.factors ?? [{ id: 'f-1', status: 'verified' }]),
    deleteMfaFactor: vi.fn(async () => undefined),
  } as unknown as SupabaseAdminService;
  const organization = options.organization === undefined ? { kind: 'company', members: 3 } : options.organization;
  const query = vi.fn(async (text: string, _params?: unknown[]) => {
    if (options.failInsert && text.startsWith('insert')) throw new Error('falha');
    if (text.startsWith('insert') || text.startsWith('update')) return { rows: [row({ role: 'company_admin' })] };
    // O `assertCanInvite` lê o tipo da organização e o número de membros (T-BE-24).
    if (text.includes('from app.companies')) return { rows: organization === null ? [] : [organization] };
    return { rows: options.rows ?? [] };
  });
  const db = { query } as unknown as Queryable;
  const database = { withContext: vi.fn(async (_ctx: unknown, work: (q: Queryable) => Promise<unknown>) => work(db)) } as unknown as DatabaseService;
  const members = new MembersService(adminService, loadEnv({ PUBLIC_APP_URL: 'https://app.exemplo.com' }));
  const audit = { record: vi.fn(async () => undefined) } as unknown as AuditService;
  return { controller: new MembersController(database, members, adminService, audit), adminService, audit, query };
}

describe('MembersController', () => {
  it('convida com o link para /convite, espelha em app.users e audita', async () => {
    const { controller, adminService, audit, query } = setup();
    const member = await controller.invite({ email: 'Novo@ACME.test', role: 'company_editor' }, req());
    expect(memberSchema.safeParse(member).success).toBe(true);
    expect(adminService.invite).toHaveBeenCalledWith('novo@acme.test', 'company_editor', 'co_a', 'https://app.exemplo.com/convite');
    // A primeira consulta é a verificação da organização (T-BE-24); o espelho vem a seguir.
    expect(query.mock.calls[0]?.[0]).toContain('from app.companies');
    expect(query.mock.calls[1]?.[0]).toContain('insert into app.users');
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'member.invited' }));
  });

  // T-BE-24: um particular é uma organização de um. A regra é do servidor, não do formulário.
  it('organização individual com um membro: o segundo convite é recusado com 409', async () => {
    const { controller, adminService, audit } = setup({ organization: { kind: 'individual', members: 1 } });
    await expect(controller.invite({ email: 'outro@acme.test', role: 'company_editor' }, req())).rejects.toMatchObject({
      response: { error: { code: 'individual_single_member' } },
    });
    // Recusado antes de criar fosse o que fosse: nem conta no Auth, nem auditoria.
    expect(adminService.invite).not.toHaveBeenCalled();
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('organização individual ainda sem membros: o primeiro convite passa', async () => {
    const { controller, adminService } = setup({ organization: { kind: 'individual', members: 0 } });
    await controller.invite({ email: 'joana@exemplo.test', role: 'company_admin' }, req());
    expect(adminService.invite).toHaveBeenCalledWith('joana@exemplo.test', 'company_admin', 'co_a', expect.any(String));
  });

  it('organização que não aparece na leitura: 404, como qualquer recurso alheio', async () => {
    const { controller, adminService } = setup({ organization: null });
    await expect(controller.invite({ email: 'x@acme.test', role: 'company_editor' }, req())).rejects.toMatchObject({
      response: { error: { code: 'not_found' } },
    });
    expect(adminService.invite).not.toHaveBeenCalled();
  });

  it('email já registado: 409 already_member', async () => {
    const { controller } = setup({ inviteResult: { status: 'already_exists' } });
    await expect(controller.invite({ email: 'x@acme.test', role: 'profile_owner' }, req())).rejects.toMatchObject({
      response: { error: { code: 'already_member' } },
    });
  });

  it('se o espelho falhar, a conta criada é removida (não fica órfã)', async () => {
    const { controller, adminService } = setup({ failInsert: true });
    await expect(controller.invite({ email: 'x@acme.test', role: 'profile_owner' }, req())).rejects.toThrow('falha');
    expect(adminService.deleteUser).toHaveBeenCalledWith('u-2');
  });

  // T-BE-41: o convite que se perdeu deixava a conta num beco — convidar outra vez dava 409 `already_member`.
  describe('reenvio do convite', () => {
    it('reenvia a quem ainda não aceitou, sem tocar no papel nem na empresa, e audita como reenvio', async () => {
      const { controller, adminService, audit } = setup({ rows: [row()] });
      const member = await controller.resendInvite('u-2', req(), res());
      expect(memberSchema.safeParse(member).success).toBe(true);
      expect(adminService.resendInvite).toHaveBeenCalledWith('novo@acme.test', 'https://app.exemplo.com/convite');
      // Reenviar é repetir o email, não reconfigurar a conta.
      expect(adminService.setRole).not.toHaveBeenCalled();
      expect(audit.record).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'member.invited', metadata: { resent: true } }),
      );
    });

    it('membro já ativo: 409 e o Supabase nem é chamado', async () => {
      const { controller, adminService, audit } = setup({ rows: [row({ status: 'active' })] });
      await expect(controller.resendInvite('u-2', req(), res())).rejects.toMatchObject({
        response: { error: { code: 'member_already_active' } },
      });
      expect(adminService.resendInvite).not.toHaveBeenCalled();
      expect(audit.record).not.toHaveBeenCalled();
    });

    // O espelho pode dizer `invited` e a conta já ter sido confirmada: quem decide é o Supabase.
    it('conta já confirmada no Supabase: 409 member_already_active', async () => {
      const { controller } = setup({ rows: [row()], resendResult: { status: 'already_active' } });
      await expect(controller.resendInvite('u-2', req(), res())).rejects.toMatchObject({
        response: { error: { code: 'member_already_active' } },
      });
    });

    it('limite do próprio Supabase entre dois emails: 409 invite_too_soon', async () => {
      const { controller } = setup({ rows: [row()], resendResult: { status: 'too_soon' } });
      await expect(controller.resendInvite('u-2', req(), res())).rejects.toMatchObject({
        response: { error: { code: 'invite_too_soon' } },
      });
    });

    it('membro de outra empresa: 404, como qualquer recurso alheio', async () => {
      const { controller, adminService } = setup({ rows: [] });
      await expect(controller.resendInvite('u-de-outra-empresa', req(), res())).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(adminService.resendInvite).not.toHaveBeenCalled();
    });

    it('ao quarto reenvio do mesmo membro na mesma hora: 429 com Retry-After', async () => {
      const { controller, adminService } = setup({ rows: [row()] });
      const resposta = res();
      for (let i = 0; i < RESENDS_PER_MEMBER_PER_HOUR; i += 1) {
        await controller.resendInvite('u-2', req(), resposta);
      }
      await expect(controller.resendInvite('u-2', req(), resposta)).rejects.toMatchObject({
        response: { error: { code: 'rate_limited' } },
      });
      expect(resposta.setHeader).toHaveBeenCalledWith('Retry-After', expect.any(String));
      // O quarto não chegou a sair: o limite é nosso e corre antes de falarmos com o Supabase.
      expect(adminService.resendInvite).toHaveBeenCalledTimes(RESENDS_PER_MEMBER_PER_HOUR);
    });
  });

  it('o próprio não muda o papel nem se remove; membro de outra empresa dá 404', async () => {
    const self = setup({ rows: [row({ id: 'admin-1', role: 'company_admin' })] });
    await expect(self.controller.changeRole('admin-1', { role: 'profile_owner' }, req())).rejects.toBeInstanceOf(
      ConflictException,
    );
    await expect(self.controller.remove('admin-1', req())).rejects.toBeInstanceOf(ConflictException);

    const missing = setup({ rows: [] });
    await expect(missing.controller.remove('u-de-outra-empresa', req())).rejects.toBeInstanceOf(NotFoundException);
    expect(missing.adminService.deleteUser).not.toHaveBeenCalled();
  });

  it('muda o papel no Supabase e no espelho; remove a conta', async () => {
    const { controller, adminService, audit } = setup({ rows: [row()] });
    const updated = await controller.changeRole('u-2', { role: 'company_admin' }, req());
    expect(adminService.setRole).toHaveBeenCalledWith('u-2', 'company_admin', 'co_a');
    expect(updated.role).toBe('company_admin');
    await controller.remove('u-2', req());
    expect(adminService.deleteUser).toHaveBeenCalledWith('u-2');
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'member.removed' }));
  });

  it('repõe o MFA de um membro da empresa: apaga só os fatores verificados e audita', async () => {
    const { controller, adminService, audit } = setup({
      rows: [row({ id: 'u-2' })],
      factors: [
        { id: 'f-1', status: 'verified' },
        { id: 'f-2', status: 'unverified' },
        { id: 'f-3', status: 'verified' },
      ],
    });
    await expect(controller.resetMemberMfa('u-2', req())).resolves.toBeUndefined();
    expect(adminService.listMfaFactors).toHaveBeenCalledWith('u-2');
    expect(adminService.deleteMfaFactor).toHaveBeenCalledTimes(2);
    expect(adminService.deleteMfaFactor).toHaveBeenCalledWith('u-2', 'f-1');
    expect(adminService.deleteMfaFactor).toHaveBeenCalledWith('u-2', 'f-3');
    expect(adminService.deleteMfaFactor).not.toHaveBeenCalledWith('u-2', 'f-2');
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'member.mfa_reset', target: 'novo@acme.test' }),
    );
  });

  it('reposição do MFA: sem fator verificado dá 409; o próprio dá 409; outra empresa dá 404 sem chamar o Supabase', async () => {
    const semFator = setup({ rows: [row({ id: 'u-2' })], factors: [{ id: 'f-1', status: 'unverified' }] });
    await expect(semFator.controller.resetMemberMfa('u-2', req())).rejects.toMatchObject({
      response: { error: { code: 'mfa_not_enabled' } },
    });
    expect(semFator.adminService.deleteMfaFactor).not.toHaveBeenCalled();

    const proprio = setup({ rows: [row({ id: 'admin-1', role: 'company_admin' })] });
    await expect(proprio.controller.resetMemberMfa('admin-1', req())).rejects.toMatchObject({
      response: { error: { code: 'cannot_change_self' } },
    });
    expect(proprio.adminService.listMfaFactors).not.toHaveBeenCalled();

    const outra = setup({ rows: [] });
    await expect(outra.controller.resetMemberMfa('u-de-outra-empresa', req())).rejects.toBeInstanceOf(NotFoundException);
    expect(outra.adminService.listMfaFactors).not.toHaveBeenCalled();
  });

  it('platform_admin repõe por email, só sobre administradores, e audita', async () => {
    const { controller, adminService, audit, query } = setup({
      rows: [row({ id: 'u-9', email: 'ana@acme.test', role: 'company_admin' })],
    });
    await expect(
      controller.resetAdminMfa({ email: '  Ana@ACME.test ' }, req(platformAdmin)),
    ).resolves.toBeUndefined();
    const select = query.mock.calls.find((call) => String(call[0]).includes('from app.users'));
    expect(select?.[0]).toContain("role = 'company_admin'");
    expect(select?.[1]).toEqual(['ana@acme.test']);
    expect(adminService.deleteMfaFactor).toHaveBeenCalledWith('u-9', 'f-1');
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'member.mfa_reset' }));
  });

  it('platform_admin: email desconhecido ou de outro papel dá 404 sem chamar o Supabase', async () => {
    const { controller, adminService } = setup({ rows: [] });
    await expect(controller.resetAdminMfa({ email: 'ninguem@acme.test' }, req(platformAdmin))).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(adminService.listMfaFactors).not.toHaveBeenCalled();
  });

  it('cada reposição tem o seu papel: nem o company_admin usa a por email, nem o platform_admin a por id', async () => {
    const { controller } = setup({ rows: [row()] });
    await expect(controller.resetAdminMfa({ email: 'ana@acme.test' }, req())).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(controller.resetMemberMfa('u-2', req(platformAdmin))).rejects.toBeInstanceOf(ForbiddenException);
    for (const role of ['company_editor', 'profile_owner'] as const) {
      await expect(controller.resetMemberMfa('u-2', req({ ...admin, role }))).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    }
  });

  it('só quem gere membros e tem empresa', async () => {
    const { controller } = setup();
    const editor = { ...admin, role: 'company_editor' as const };
    await expect(controller.list(req(editor))).rejects.toBeInstanceOf(ForbiddenException);
  });
});

// Reenvio do convite ao administrador de um cliente (T-BE-41). É o caminho do `platform_admin`, que não tem
// controlador próprio de membros: por isso a regra está no serviço e é aqui que se verifica.
import { describe, expect, it, vi } from 'vitest';
import { loadEnv } from '../config/env';
import type { Queryable } from '../database/database.service';
import type { SupabaseAdminService } from '../supabase/supabase-admin.service';
import { MembersService } from './members.service';

type Resend = Awaited<ReturnType<SupabaseAdminService['resendInvite']>>;

function setup(options: { pending?: string[]; results?: Resend[] } = {}) {
  const pending = options.pending ?? ['ana@cliente.test'];
  const fila = [...(options.results ?? [])];
  const resendInvite = vi.fn(async (): Promise<Resend> => fila.shift() ?? { status: 'sent' });
  const admin = { resendInvite } as unknown as SupabaseAdminService;
  const query = vi.fn(async () => ({ rows: pending.map((email) => ({ email })) }));
  const db = { query } as unknown as Queryable;
  const service = new MembersService(admin, loadEnv({ PUBLIC_APP_URL: 'https://app.exemplo.com' }));
  return { service, db, resendInvite, query };
}

describe('MembersService.resendCompanyAdminInvites', () => {
  it('reenvia a cada administrador por aceitar e devolve quantos foram', async () => {
    const { service, db, resendInvite } = setup({ pending: ['ana@cliente.test', 'rui@cliente.test'] });
    await expect(service.resendCompanyAdminInvites(db, 'co_a')).resolves.toBe(2);
    expect(resendInvite).toHaveBeenNthCalledWith(1, 'ana@cliente.test', 'https://app.exemplo.com/convite');
    expect(resendInvite).toHaveBeenNthCalledWith(2, 'rui@cliente.test', 'https://app.exemplo.com/convite');
  });

  // Só os administradores daquele cliente e só os que ainda não aceitaram: está na própria consulta.
  it('lê apenas os company_admin com convite pendente daquele cliente', async () => {
    const { service, db, query } = setup();
    await service.resendCompanyAdminInvites(db, 'co_a');
    const [sql, params] = query.mock.calls[0] as unknown as [string, unknown[]];
    expect(sql).toContain("role = 'company_admin'");
    expect(sql).toContain("status = 'invited'");
    expect(params).toEqual(['co_a']);
  });

  // Um 204 aqui dizia «feito» a quem não enviou email nenhum.
  it('nenhum convite por aceitar: 409 no_pending_invites, sem falar com o Supabase', async () => {
    const { service, db, resendInvite } = setup({ pending: [] });
    await expect(service.resendCompanyAdminInvites(db, 'co_a')).rejects.toMatchObject({
      response: { error: { code: 'no_pending_invites' } },
    });
    expect(resendInvite).not.toHaveBeenCalled();
  });

  it('todos travados pelo limite do Supabase: 409 invite_too_soon', async () => {
    const { service, db } = setup({ pending: ['ana@cliente.test'], results: [{ status: 'too_soon' }] });
    await expect(service.resendCompanyAdminInvites(db, 'co_a')).rejects.toMatchObject({
      response: { error: { code: 'invite_too_soon' } },
    });
  });

  // Dois administradores, um travado e outro enviado: o que saiu conta, e a resposta diz quantos.
  it('alguns enviados e outros travados: devolve só os que saíram', async () => {
    const { service, db } = setup({
      pending: ['ana@cliente.test', 'rui@cliente.test'],
      results: [{ status: 'too_soon' }, { status: 'sent' }],
    });
    await expect(service.resendCompanyAdminInvites(db, 'co_a')).resolves.toBe(1);
  });

  it('conta já confirmada no Supabase e mais nenhuma pendente: 409 member_already_active', async () => {
    const { service, db } = setup({ pending: ['ana@cliente.test'], results: [{ status: 'already_active' }] });
    await expect(service.resendCompanyAdminInvites(db, 'co_a')).rejects.toMatchObject({
      response: { error: { code: 'member_already_active' } },
    });
  });
});

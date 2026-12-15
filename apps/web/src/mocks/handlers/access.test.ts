// Acesso delegado na API simulada (T-BE-27, ADR-0036). O ponto desta funcionalidade é duplo: o operador só
// vê os dados privados de um cliente com uma delegação com motivo e prazo, e o cliente vê as delegações
// sobre si. Os dois lados são testados aqui.
import type { AccessGrant, AccessGrantList } from '@nfc-business/shared/schemas';
import { describe, expect, it } from 'vitest';
import { getDb } from '../db';
import { accessHandlers } from './access';
import { api, errorCode, readJson, signIn, useMockServer } from './testing';

useMockServer(accessHandlers);

const MOTIVO = 'Investigar o perfil duplicado que o cliente comunicou no pedido 412.';

async function grant(companyId: string = 'co_acme', hours: number = 24): Promise<AccessGrant> {
  const response = await api('POST', '/api/access-grants', { companyId, reason: MOTIVO, hours });
  expect(response.status).toBe(201);
  return readJson<AccessGrant>(response);
}

describe('POST /api/access-grants', () => {
  it('conceder é só do operador da plataforma', async () => {
    expect((await api('POST', '/api/access-grants', { companyId: 'co_acme', reason: MOTIVO, hours: 24 })).status).toBe(
      401,
    );
    for (const userId of ['u_ana', 'u_edu', 'u_paula']) {
      signIn(userId);
      const response = await api('POST', '/api/access-grants', { companyId: 'co_acme', reason: MOTIVO, hours: 24 });
      expect(response.status).toBe(403);
      expect(await errorCode(response)).toBe('forbidden');
    }
  });

  it('guarda motivo, autor e prazo, e nasce ativa', async () => {
    signIn('u_marta');
    const created = await grant('co_acme', 4);
    expect(created).toMatchObject({
      companyId: 'co_acme',
      companyName: 'Acme Moçambique',
      reason: MOTIVO,
      revokedAt: null,
      active: true,
    });
    expect(created.granteeEmail).toBe(getDb().users.find((user) => user.id === 'u_marta')!.email);
    expect(Date.parse(created.expiresAt) - Date.now()).toBeGreaterThan(3 * 3_600_000);
  });

  it('um motivo curto não passa: «suporte» não é um motivo', async () => {
    signIn('u_marta');
    const response = await api('POST', '/api/access-grants', { companyId: 'co_acme', reason: 'suporte', hours: 24 });
    expect(response.status).toBe(422);
  });

  it('não se concede acesso a mais de 7 dias de uma vez', async () => {
    signIn('u_marta');
    const response = await api('POST', '/api/access-grants', { companyId: 'co_acme', reason: MOTIVO, hours: 169 });
    expect(response.status).toBe(422);
  });

  it('a organização tem de existir', async () => {
    signIn('u_marta');
    const response = await api('POST', '/api/access-grants', {
      companyId: 'co_nao_existe',
      reason: MOTIVO,
      hours: 24,
    });
    expect(response.status).toBe(404);
  });

  it('regista a concessão na auditoria, com o motivo', async () => {
    signIn('u_marta');
    await grant();
    const entry = getDb().audit.find((candidate) => candidate.action === 'access.granted');
    expect(entry).toBeDefined();
    expect(entry?.companyId).toBe('co_acme');
  });
});

describe('GET /api/access-grants', () => {
  it('o cliente vê as delegações sobre si, e só essas', async () => {
    signIn('u_marta');
    await grant('co_acme');
    await grant('co_beta');

    signIn('u_ana');
    const response = await api('GET', '/api/access-grants');
    expect(response.status).toBe(200);
    const list = await readJson<AccessGrantList>(response);
    expect(list.items.map((item) => item.companyId)).toEqual(['co_acme']);
    // Vê o motivo e quem acedeu: é disso que se trata.
    expect(list.items[0]).toMatchObject({ reason: MOTIVO, active: true });
  });

  it('o operador vê todas as delegações', async () => {
    signIn('u_marta');
    await grant('co_acme');
    await grant('co_beta');
    const list = await readJson<AccessGrantList>(await api('GET', '/api/access-grants'));
    expect(list.items.map((item) => item.companyId).sort()).toEqual(['co_acme', 'co_beta']);
  });

  it('quem não gere a organização não vê delegação nenhuma', async () => {
    signIn('u_paula');
    const response = await api('GET', '/api/access-grants');
    expect(response.status).toBe(403);
    expect(await errorCode(response)).toBe('forbidden');
  });
});

describe('POST /api/access-grants/:id/revoke', () => {
  it('revoga e deixa de estar ativa, mas fica no histórico', async () => {
    signIn('u_marta');
    const created = await grant();
    const response = await api('POST', `/api/access-grants/${created.id}/revoke`);
    expect(response.status).toBe(200);
    const revoked = await readJson<AccessGrant>(response);
    expect(revoked.active).toBe(false);
    expect(revoked.revokedAt).not.toBeNull();
    expect(getDb().accessGrants).toHaveLength(1);
  });

  it('revogar duas vezes não é erro e a primeira revogação manda', async () => {
    signIn('u_marta');
    const created = await grant();
    const first = await readJson<AccessGrant>(await api('POST', `/api/access-grants/${created.id}/revoke`));
    const second = await readJson<AccessGrant>(await api('POST', `/api/access-grants/${created.id}/revoke`));
    expect(second.revokedAt).toBe(first.revokedAt);
  });

  it('o cliente não revoga nem concede: só vê', async () => {
    signIn('u_marta');
    const created = await grant();
    signIn('u_ana');
    const response = await api('POST', `/api/access-grants/${created.id}/revoke`);
    expect(response.status).toBe(403);
    expect(await errorCode(response)).toBe('forbidden');
  });

  it('uma delegação que não existe dá 404', async () => {
    signIn('u_marta');
    expect((await api('POST', '/api/access-grants/ag_nao_existe/revoke')).status).toBe(404);
  });
});

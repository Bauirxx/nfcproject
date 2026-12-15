// Handlers do acesso delegado (T-BE-27). O operador concede e revoga; a organização vê as delegações
// sobre si — é essa a transparência que dá sentido à delegação.
import type { HttpHandler } from 'msw';
import { accessGrantCreateRequestSchema, type AccessGrant } from '@nfc-business/shared/schemas';
import { nextId, type DbAccessGrant, type MockDb } from '../db';
import { isoNow, recordAudit } from '../domain';
import { fail, json, readBody, requirePermission, route } from './http';

function toGrant(db: MockDb, grant: DbAccessGrant): AccessGrant {
  const company = db.companies.find((candidate) => candidate.id === grant.companyId);
  // Os emails vêm da própria delegação, como no backend: lá, um `join app.users` esconderia o operador ao
  // cliente (a RLS de `app.users` não lhe mostra quem não é da sua organização).
  return {
    id: grant.id,
    companyId: grant.companyId,
    companyName: company?.name ?? null,
    granteeEmail: grant.granteeEmail,
    createdByEmail: grant.createdByEmail,
    reason: grant.reason,
    expiresAt: grant.expiresAt,
    revokedAt: grant.revokedAt,
    createdAt: grant.createdAt,
    active: grant.revokedAt === null && Date.parse(grant.expiresAt) > Date.now(),
  };
}

export const accessHandlers: HttpHandler[] = [
  route('get', '/api/access-grants', ({ db }) => {
    const user = requirePermission(db, 'access.view');
    // O operador vê todas; uma organização vê só as suas (no backend é a RLS que o garante).
    const visible = db.accessGrants.filter(
      (grant) => user.role === 'platform_admin' || grant.companyId === user.companyId,
    );
    const items = [...visible].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map((grant) => toGrant(db, grant));
    return json({ items });
  }),

  route('post', '/api/access-grants', async ({ db, request }) => {
    const actor = requirePermission(db, 'access.manage');
    const body = await readBody(request, accessGrantCreateRequestSchema);
    const company = db.companies.find((candidate) => candidate.id === body.companyId) ?? fail(404, 'not_found');
    const grant: DbAccessGrant = {
      id: nextId('ag'),
      companyId: company.id,
      granteeId: actor.id,
      granteeEmail: actor.email,
      createdByEmail: actor.email,
      createdById: actor.id,
      reason: body.reason,
      expiresAt: new Date(Date.now() + body.hours * 3_600_000).toISOString(),
      revokedAt: null,
      createdAt: isoNow(),
    };
    db.accessGrants.push(grant);
    recordAudit(db, actor, 'access.granted', actor.email, company.id);
    return json(toGrant(db, grant), 201);
  }),

  route('post', '/api/access-grants/:id/revoke', ({ db, param }) => {
    const actor = requirePermission(db, 'access.manage');
    const grant = db.accessGrants.find((candidate) => candidate.id === param('id')) ?? fail(404, 'not_found');
    grant.revokedAt = grant.revokedAt ?? isoNow();
    recordAudit(db, actor, 'access.revoked', toGrant(db, grant).granteeEmail, grant.companyId);
    return json(toGrant(db, grant));
  }),
];

// Domínios de destino aprovados para o modo de redirecionamento (T-BE-29, ADR-0037). Mesmas regras do
// backend: ler é de quem gere cartões, aprovar e retirar é só do operador da plataforma.
import type { HttpHandler } from 'msw';
import { redirectDomainCreateRequestSchema, type RedirectDomain } from '@nfc-business/shared/schemas';
import { nextId, type DbRedirectDomain, type MockDb } from '../db';
import { isoNow, recordAudit } from '../domain';
import { fail, json, readBody, requirePermission, route } from './http';

export function toRedirectDomain(domain: DbRedirectDomain): RedirectDomain {
  return { id: domain.id, domain: domain.domain, note: domain.note, createdAt: domain.createdAt };
}

export function allowedDomains(db: MockDb): string[] {
  return db.redirectDomains.map((entry) => entry.domain);
}

export const redirectHandlers: HttpHandler[] = [
  route('get', '/api/redirect-domains', ({ db }) => {
    requirePermission(db, 'redirects.view');
    const items = [...db.redirectDomains].sort((a, b) => a.domain.localeCompare(b.domain)).map(toRedirectDomain);
    return json({ items });
  }),

  route('post', '/api/redirect-domains', async ({ db, request }) => {
    const actor = requirePermission(db, 'redirects.manage');
    const body = await readBody(request, redirectDomainCreateRequestSchema);
    // Aprovar duas vezes o mesmo domínio não é erro: o que interessa é que esteja na lista.
    const existing = db.redirectDomains.find((entry) => entry.domain === body.domain);
    if (existing) {
      if (body.note) existing.note = body.note;
      return json(toRedirectDomain(existing), 201);
    }
    const domain: DbRedirectDomain = {
      id: nextId('rd'),
      domain: body.domain,
      note: body.note ?? null,
      createdAt: isoNow(),
    };
    db.redirectDomains.push(domain);
    recordAudit(db, actor, 'redirect.domain_added', domain.domain);
    return json(toRedirectDomain(domain), 201);
  }),

  // Retirar não mexe nos cartões que já apontam para lá (ver o controlador): só impede destinos novos.
  route('delete', '/api/redirect-domains/:id', ({ db, param }) => {
    const actor = requirePermission(db, 'redirects.manage');
    const index = db.redirectDomains.findIndex((entry) => entry.id === param('id'));
    if (index === -1) fail(404, 'not_found');
    const [removed] = db.redirectDomains.splice(index, 1);
    recordAudit(db, actor, 'redirect.domain_removed', removed!.domain);
    return json(toRedirectDomain(removed!));
  }),
];

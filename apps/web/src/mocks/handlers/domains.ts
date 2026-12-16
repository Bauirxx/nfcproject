// Domínios próprios (T-BE-31, ADR-0039). Na API simulada não há DNS: a verificação é decidida por uma
// convenção explícita — um domínio que comece por `verificado.` passa, os outros ficam por verificar. É o
// suficiente para exercitar os dois caminhos da interface sem fingir que se consultou o DNS.
import type { HttpHandler } from 'msw';
import { customDomainCreateRequestSchema, type CustomDomain } from '@nfc-business/shared/schemas';
import { nextId, randomToken, type DbCustomDomain, type DbUser, type MockDb } from '../db';
import { isoNow, recordAudit } from '../domain';
import { fail, json, readBody, requireCompany, requirePermission, route } from './http';

/** O mesmo prefixo que o backend procura no DNS; aqui serve só para o texto da interface. */
export const VERIFICATION_PREFIX = '_nfc-business';

export function toCustomDomain(db: MockDb, domain: DbCustomDomain, forPlatform: boolean): CustomDomain {
  const profile = db.profiles.find((candidate) => candidate.id === domain.profileId);
  const company = db.companies.find((candidate) => candidate.id === domain.companyId);
  return {
    id: domain.id,
    hostname: domain.hostname,
    profileId: domain.profileId,
    profileName: profile?.displayName ?? null,
    companyName: forPlatform ? (company?.name ?? null) : null,
    status: domain.status,
    verification: domain.verification,
    verifiedAt: domain.verifiedAt,
    checkedAt: domain.checkedAt,
    createdAt: domain.createdAt,
  };
}

function visibleTo(actor: DbUser, domain: DbCustomDomain): boolean {
  return actor.role === 'platform_admin' || domain.companyId === actor.companyId;
}

export const domainHandlers: HttpHandler[] = [
  route('get', '/api/custom-domains', ({ db }) => {
    const actor = requirePermission(db, 'domains.manage');
    const forPlatform = actor.role === 'platform_admin';
    const items = db.customDomains
      .filter((domain) => visibleTo(actor, domain))
      .sort((a, b) => a.hostname.localeCompare(b.hostname))
      .map((domain) => toCustomDomain(db, domain, forPlatform));
    return json({ items });
  }),

  route('post', '/api/custom-domains', async ({ db, request }) => {
    const actor = requirePermission(db, 'domains.manage');
    const companyId = requireCompany(actor);
    const body = await readBody(request, customDomainCreateRequestSchema);
    const profile = db.profiles.find(
      (candidate) => candidate.id === body.profileId && candidate.companyId === companyId,
    );
    if (!profile) fail(404, 'not_found');
    // O domínio é único em toda a plataforma, como no backend.
    if (db.customDomains.some((domain) => domain.hostname === body.hostname)) fail(409, 'domain_taken');
    const domain: DbCustomDomain = {
      id: nextId('dom'),
      companyId,
      profileId: profile.id,
      hostname: body.hostname,
      verification: randomToken(16),
      status: 'pending',
      verifiedAt: null,
      checkedAt: null,
      createdAt: isoNow(),
    };
    db.customDomains.push(domain);
    recordAudit(db, actor, 'domain.added', domain.hostname);
    return json(toCustomDomain(db, domain, actor.role === 'platform_admin'), 201);
  }),

  route('post', '/api/custom-domains/:id/verify', ({ db, param }) => {
    const actor = requirePermission(db, 'domains.manage');
    const domain = db.customDomains.find((candidate) => candidate.id === param('id') && visibleTo(actor, candidate));
    if (!domain) fail(404, 'not_found');
    const ok = domain.hostname.startsWith('verificado.');
    domain.status = ok ? 'verified' : 'failed';
    domain.checkedAt = isoNow();
    if (ok) {
      domain.verifiedAt = domain.verifiedAt ?? isoNow();
      recordAudit(db, actor, 'domain.verified', domain.hostname);
    }
    return json(toCustomDomain(db, domain, actor.role === 'platform_admin'));
  }),

  route('delete', '/api/custom-domains/:id', ({ db, param }) => {
    const actor = requirePermission(db, 'domains.manage');
    const index = db.customDomains.findIndex(
      (candidate) => candidate.id === param('id') && visibleTo(actor, candidate),
    );
    if (index === -1) fail(404, 'not_found');
    const [removed] = db.customDomains.splice(index, 1);
    const domain = toCustomDomain(db, removed!, actor.role === 'platform_admin');
    recordAudit(db, actor, 'domain.removed', domain.hostname);
    return json(domain);
  }),
];

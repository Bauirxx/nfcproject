// Handlers de empresas da API simulada: só platform_admin (FRONTEND «Empresas»).
import type { HttpHandler } from 'msw';
import { SERVICES } from '@nfc-business/shared/constants';
import { companyCreateRequestSchema, companyUpdateRequestSchema, type Company } from '@nfc-business/shared/schemas';
import { nextId, type DbCompany, type MockDb } from '../db';
import { emailTaken, inviteUser, isoNow, recordAudit, reissueInvite } from '../domain';
import { fail, json, readBody, requirePermission, route } from './http';
import { consumeUpload } from './uploads';

export function toCompany(db: MockDb, company: DbCompany): Company {
  return {
    id: company.id,
    name: company.name,
    contactEmail: company.contactEmail,
    logoUrl: company.logoUrl,
    brand: company.brand,
    kind: company.kind,
    status: company.status,
    services: company.services,
    cardsCount: db.cards.filter((card) => card.companyId === company.id).length,
    membersCount: db.users.filter((user) => user.companyId === company.id).length,
    createdAt: company.createdAt,
  };
}

function companyOr404(db: MockDb, id: string): DbCompany {
  return db.companies.find((company) => company.id === id) ?? fail(404, 'not_found');
}

export const companyHandlers: HttpHandler[] = [
  route('get', '/api/companies', ({ db }) => {
    requirePermission(db, 'companies.manage');
    const items = [...db.companies]
      .sort((a, b) => a.name.localeCompare(b.name, 'pt'))
      .map((company) => toCompany(db, company));
    return json({ items });
  }),

  // Cria a empresa e convida o primeiro administrador (P-09): o registo é só por convite.
  route('post', '/api/companies', async ({ db, request }) => {
    const actor = requirePermission(db, 'companies.manage');
    const body = await readBody(request, companyCreateRequestSchema);
    // Num particular o administrador é o próprio: sem `adminEmail`, o convite vai para o contacto (T-BE-24).
    const adminEmail = body.adminEmail ?? body.contactEmail;
    if (emailTaken(db, adminEmail)) fail(409, 'already_member');
    const logoUrl = body.logoFileId ? consumeUpload(db, actor, body.logoFileId, 'company_logo') : null;
    const company: DbCompany = {
      id: nextId('co'),
      name: body.name,
      contactEmail: body.contactEmail,
      logoUrl,
      brand: body.brand,
      kind: body.kind,
      status: 'active',
      // Sem lista no pedido ficam todos os serviços, como a migração 0011 faz com `default_contracted`.
      services: body.services ?? [...SERVICES],
      createdAt: isoNow(),
    };
    db.companies.push(company);
    inviteUser(db, adminEmail, 'company_admin', company.id);
    recordAudit(db, actor, 'company.created', company.name, company.id);
    recordAudit(db, actor, 'member.invited', adminEmail, company.id);
    return json(toCompany(db, company), 201);
  }),

  /**
   * Reenvio do convite ao administrador do cliente, ainda por aceitar (T-BE-41). Devolve só a contagem: o
   * operador da plataforma não gere as listas de membros dos clientes (ADR-0036).
   */
  route('post', '/api/companies/:id/admin-invite', ({ db, param }) => {
    const actor = requirePermission(db, 'companies.manage');
    const company = companyOr404(db, param('id'));
    const pendentes = db.users.filter(
      (user) => user.companyId === company.id && user.role === 'company_admin' && user.status === 'invited',
    );
    if (pendentes.length === 0) fail(409, 'no_pending_invites');
    for (const pendente of pendentes) reissueInvite(db, pendente.id);
    recordAudit(db, actor, 'member.invited', company.contactEmail);
    return json({ sent: pendentes.length });
  }),

  route('get', '/api/companies/:id', ({ db, param }) => {
    requirePermission(db, 'companies.manage');
    return json(toCompany(db, companyOr404(db, param('id'))));
  }),

  route('patch', '/api/companies/:id', async ({ db, request, param }) => {
    const actor = requirePermission(db, 'companies.manage');
    const company = companyOr404(db, param('id'));
    const body = await readBody(request, companyUpdateRequestSchema);
    if (body.logoFileId === null) company.logoUrl = null;
    else if (body.logoFileId !== undefined) company.logoUrl = consumeUpload(db, actor, body.logoFileId, 'company_logo');
    if (body.name !== undefined) company.name = body.name;
    if (body.contactEmail !== undefined) company.contactEmail = body.contactEmail;
    if (body.brand !== undefined) company.brand = body.brand;
    // Passar a particular com mais de um membro é recusado: uma organização «de um» não tem equipa (T-BE-24).
    const members = db.users.filter((user) => user.companyId === company.id).length;
    if (body.kind === 'individual' && company.kind !== 'individual' && members > 1) {
      fail(409, 'individual_single_member');
    }
    // T-BE-21, T-BE-24 e T-BE-25: estado, tipo e serviços têm auditoria própria; sem mudança nenhuma, é só
    // 'company.updated'. A lista de serviços substitui a anterior por inteiro; omitida, não mexe nos contratos.
    const nextStatus = body.status !== undefined && body.status !== company.status ? body.status : null;
    const nextKind = body.kind !== undefined && body.kind !== company.kind ? body.kind : null;
    const nextServices = body.services ?? null;
    const servicesChanged =
      nextServices !== null &&
      (nextServices.length !== company.services.length ||
        nextServices.some((service) => !company.services.includes(service)));
    if (nextStatus !== null) {
      company.status = nextStatus;
      recordAudit(db, actor, 'company.status_changed', company.name, company.id);
    }
    if (nextKind !== null) {
      company.kind = nextKind;
      recordAudit(db, actor, 'company.kind_changed', company.name, company.id);
    }
    if (servicesChanged && nextServices !== null) {
      company.services = [...nextServices].sort();
      recordAudit(db, actor, 'company.services_changed', company.name, company.id);
    }
    if (nextStatus === null && nextKind === null && !servicesChanged) {
      recordAudit(db, actor, 'company.updated', company.name, company.id);
    }
    return json(toCompany(db, company));
  }),
];

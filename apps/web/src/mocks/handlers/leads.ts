// Contactos deixados no formulário público (T-BE-30, ADR-0038). Mesmas regras do backend: o `profile_owner`
// só vê os contactos que lhe deixaram a ele, e o operador da plataforma não lhes acede de todo.
import type { HttpHandler } from 'msw';
import {
  leadListQuerySchema,
  leadStatusRequestSchema,
  type Lead,
} from '@nfc-business/shared/schemas';
import type { DbLead, DbUser, MockDb } from '../db';
import { recordAudit } from '../domain';
import { fail, json, paginate, readBody, readQuery, requireCompany, requirePermission, route } from './http';

export function toLead(db: MockDb, lead: DbLead): Lead {
  const profile = db.profiles.find((candidate) => candidate.id === lead.profileId);
  const card = lead.cardId === null ? undefined : db.cards.find((candidate) => candidate.id === lead.cardId);
  return {
    id: lead.id,
    profileId: lead.profileId,
    profileName: profile?.displayName ?? null,
    cardLabel: card?.label ?? null,
    name: lead.name,
    email: lead.email,
    phone: lead.phone,
    message: lead.message,
    status: lead.status,
    createdAt: lead.createdAt,
  };
}

/** O dono de perfil só vê o que é dele; quem gere a organização vê tudo o que é dela. */
function visibleTo(db: MockDb, actor: DbUser, lead: DbLead): boolean {
  if (lead.companyId !== actor.companyId) return false;
  if (actor.role !== 'profile_owner') return true;
  return db.profiles.find((profile) => profile.id === lead.profileId)?.ownerUserId === actor.id;
}

export const leadHandlers: HttpHandler[] = [
  route('get', '/api/leads', ({ db, url }) => {
    const actor = requirePermission(db, 'leads.view');
    requireCompany(actor);
    const query = readQuery(url, leadListQuerySchema);
    const leads = db.leads
      .filter((lead) => visibleTo(db, actor, lead))
      .filter((lead) => query.status === undefined || lead.status === query.status)
      .filter((lead) => query.profileId === undefined || lead.profileId === query.profileId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((lead) => toLead(db, lead));
    return json(paginate(leads, query.page, query.pageSize));
  }),

  route('patch', '/api/leads/:id', async ({ db, request, param }) => {
    const actor = requirePermission(db, 'leads.manage');
    requireCompany(actor);
    const lead = db.leads.find((candidate) => candidate.id === param('id') && visibleTo(db, actor, candidate));
    if (!lead) fail(404, 'not_found');
    const body = await readBody(request, leadStatusRequestSchema);
    lead.status = body.status;
    recordAudit(db, actor, 'lead.status_changed', lead.name);
    return json(toLead(db, lead));
  }),

  route('delete', '/api/leads/:id', ({ db, param }) => {
    const actor = requirePermission(db, 'leads.manage');
    requireCompany(actor);
    const index = db.leads.findIndex((candidate) => candidate.id === param('id') && visibleTo(db, actor, candidate));
    if (index === -1) fail(404, 'not_found');
    const [removed] = db.leads.splice(index, 1);
    const lead = toLead(db, removed!);
    recordAudit(db, actor, 'lead.deleted', lead.name);
    return json(lead);
  }),
];

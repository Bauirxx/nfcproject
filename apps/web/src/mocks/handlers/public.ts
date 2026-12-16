// Handlers públicos da API simulada (FRONTEND «Página pública»; CLAUDE.md, regras 4 e 6). Não há sessão:
// só cartões ativos com perfil respondem; tudo o resto dá exatamente o mesmo 404.
import { HttpResponse, type HttpHandler } from 'msw';
import type { PublicEventType } from '@nfc-business/shared/constants';
import { publicEventRequestSchema, publicLeadRequestSchema, type PublicCard } from '@nfc-business/shared/schemas';
import { isCardToken, isSlug } from '@nfc-business/shared/validators';
import { buildVCard } from '@nfc-business/shared/vcard';
import { nextId, type DbCard, type DbLead, type DbProfile, type MockDb } from '../db';
import { activeCardOf, bumpCounter, isoNow, type Metric } from '../domain';
import { fail, hitLimit, json, noContent, readBody, route } from './http';

/** Deduplicação dos eventos públicos (CLAUDE.md, regra 6). */
const DEDUPE_WINDOW_MS = 30 * 60_000;
/** A página pública pode ser guardada em cache durante 60 segundos (CLAUDE.md, regra 4). */
const CACHE_CONTROL = 'public, max-age=60';
/** Contactos aceites por hora na simulação (T-BE-30): o mesmo limite que o backend aplica por IP. */
const LEADS_PER_HOUR = 5;
const LEADS_PER_CARD_PER_DAY = 20;

const METRIC_OF: Record<PublicEventType, Metric> = {
  view: 'views',
  whatsapp_click: 'clicks',
  email_click: 'clicks',
  vcf_download: 'vcfDownloads',
};

interface PublicTarget {
  card: DbCard;
  profile: DbProfile;
}

/** Cartão ativo com perfil, pelo token. Desconhecido, mal formado, inativo, perdido, bloqueado ou sem perfil: `null`. */
function byToken(db: MockDb, token: string): PublicTarget | null {
  if (!isCardToken(token)) return null;
  const card = db.cards.find((candidate) => candidate.token === token && candidate.status === 'active');
  const profile = card?.profileId ? db.profiles.find((candidate) => candidate.id === card.profileId) : undefined;
  return card && profile ? { card, profile } : null;
}

/** O mesmo, pelo endereço amigável: o perfil precisa de um cartão ativo. */
function bySlug(db: MockDb, slug: string): PublicTarget | null {
  if (!isSlug(slug)) return null;
  const profile = db.profiles.find((candidate) => candidate.slug === slug);
  const card = profile ? activeCardOf(db, profile.id) : undefined;
  return card && profile ? { card, profile } : null;
}

/** O serviço `leads` está contratado por esta organização? (T-BE-30) */
function companyHasLeads(db: MockDb, companyId: string): boolean {
  return db.companies.find((company) => company.id === companyId)?.services.includes('leads') ?? false;
}

/**
 * A vista `public_profiles`: só os campos marcados como públicos; o nome é sempre público (P-05). O modo
 * vem do cartão, não do perfil (T-BE-29): o mesmo perfil pode estar num cartão que encaminha e noutro que
 * mostra a página.
 */
export function toPublicCard(db: MockDb, profile: DbProfile, card?: DbCard): PublicCard {
  const show = profile.visibility;
  const redirecting = card?.mode === 'redirect' && card.redirectUrl !== null;
  return {
    profileId: profile.id,
    mode: redirecting ? 'redirect' : 'profile',
    redirectUrl: redirecting ? card.redirectUrl : null,
    // A conjunção que a vista `app.public_profiles` calcula: serviço contratado **e** interruptor do perfil.
    leadForm: profile.leadForm && companyHasLeads(db, profile.companyId),
    displayName: profile.displayName,
    title: show.title ? profile.title : null,
    company: show.company ? profile.company : null,
    bio: show.bio ? profile.bio : null,
    photoUrl: show.photo ? profile.photoUrl : null,
    contacts: profile.contacts.filter((contact) => contact.isPublic).map(({ type, value }) => ({ type, value })),
    socialLinks: profile.socialLinks.filter((link) => link.isPublic).map(({ platform, url }) => ({ platform, url })),
    theme: profile.theme,
  };
}

function cardResponse(db: MockDb, target: PublicTarget | null): Response {
  if (!target) fail(404, 'not_found');
  return HttpResponse.json(toPublicCard(db, target.profile, target.card), {
    status: 200,
    headers: { 'Cache-Control': CACHE_CONTROL },
  });
}

function vcfResponse(db: MockDb, target: PublicTarget | null, origin: string): Response {
  if (!target) fail(404, 'not_found');
  const publicCard = toPublicCard(db, target.profile);
  const body = buildVCard({
    displayName: publicCard.displayName,
    title: publicCard.title,
    company: publicCard.company,
    contacts: publicCard.contacts,
    socialLinks: publicCard.socialLinks,
    cardUrl: `${origin}/c/${target.card.token}`,
    revision: target.profile.updatedAt,
  });
  return new HttpResponse(body, {
    status: 200,
    headers: {
      'Content-Type': 'text/vcard; charset=utf-8',
      'Content-Disposition': `attachment; filename="${target.profile.slug}.vcf"`,
      'Cache-Control': CACHE_CONTROL,
    },
  });
}

export const publicHandlers: HttpHandler[] = [
  route('get', '/api/public/cards/:token', ({ db, param }) => cardResponse(db, byToken(db, param('token')))),
  route('get', '/api/public/cards/:token/contact.vcf', ({ db, param, url }) =>
    vcfResponse(db, byToken(db, param('token')), url.origin),
  ),
  route('get', '/api/public/profiles/:slug', ({ db, param }) => cardResponse(db, bySlug(db, param('slug')))),
  route('get', '/api/public/profiles/:slug/contact.vcf', ({ db, param, url }) =>
    vcfResponse(db, bySlug(db, param('slug')), url.origin),
  ),

  /**
   * O visitante deixa o seu contacto (T-BE-30). **Responde sempre 204**, como os eventos: exista ou não o
   * cartão, esteja ou não o formulário ligado, tenha ou não o limite sido atingido. O campo-armadilha
   * `website` recebe a mesma resposta e nada é gravado.
   */
  route('post', '/api/public/leads', async ({ db, request }) => {
    const body = await readBody(request, publicLeadRequestSchema);
    if (typeof body.website === 'string' && body.website !== '') return noContent();
    if (hitLimit(db, 'public:leads', LEADS_PER_HOUR, 3_600_000) !== null) return noContent();
    const target = 'token' in body ? byToken(db, body.token) : bySlug(db, body.slug);
    if (!target) return noContent();
    if (!(target.profile.leadForm && companyHasLeads(db, target.profile.companyId))) return noContent();
    const doDia = db.leads.filter(
      (lead) => lead.cardId === target.card.id && Date.now() - Date.parse(lead.createdAt) < 86_400_000,
    );
    if (doDia.length >= LEADS_PER_CARD_PER_DAY) return noContent();
    const lead: DbLead = {
      id: nextId('ld'),
      companyId: target.profile.companyId,
      profileId: target.profile.id,
      cardId: target.card.id,
      name: body.name,
      email: body.email ?? null,
      phone: body.phone ?? null,
      message: body.message ?? null,
      status: 'new',
      createdAt: isoNow(),
    };
    db.leads.push(lead);
    bumpCounter(db, target.card.id, 'leads');
    return noContent();
  }),

  // Domínio próprio -> endereço do perfil (T-BE-31). Só domínios verificados de empresas ativas; o resto dá
  // o mesmo 404 neutro.
  route('get', '/api/public/hosts/:host', ({ db, param }) => {
    const host = param('host').trim().toLowerCase();
    const domain = db.customDomains.find((candidate) => candidate.hostname === host && candidate.status === 'verified');
    const profile = domain ? db.profiles.find((candidate) => candidate.id === domain.profileId) : undefined;
    const company = domain ? db.companies.find((candidate) => candidate.id === domain.companyId) : undefined;
    if (!domain || !profile || company?.status !== 'active') fail(404, 'not_found');
    return json({ slug: profile.slug });
  }),

  // Lista fechada de eventos. Responde sempre 204, exista ou não o cartão, para não revelar nada.
  route('post', '/api/public/events', async ({ db, request }) => {
    const body = await readBody(request, publicEventRequestSchema);
    const target = 'token' in body ? byToken(db, body.token) : bySlug(db, body.slug);
    if (target && hitLimit(db, `event:${body.type}:${target.card.id}`, 1, DEDUPE_WINDOW_MS) === null) {
      bumpCounter(db, target.card.id, METRIC_OF[body.type]);
    }
    return noContent();
  }),
];

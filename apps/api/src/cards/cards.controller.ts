import { randomBytes } from 'node:crypto';
import {
  Body,
  ConflictException,
  Controller,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import {
  CARD_TRANSITIONS,
  type AuditAction,
  type CardAction,
  type CardHistoryAction,
  type CardMode,
  type CardStatus,
} from '@nfc-business/shared/constants';
import {
  cardCreateRequestSchema,
  cardListQuerySchema,
  cardRedirectRequestSchema,
  cardUnitLinkRequestSchema,
  cardUpdateRequestSchema,
  type Card,
  type CardAssignment,
  type CardCreateRequest,
  type CardHistory,
  type CardPage,
  type CardPassport,
  type CardRedirectRequest,
  type CardUnitLinkRequest,
  type CardUpdateRequest,
} from '@nfc-business/shared/schemas';
import { buildCardUrl } from '@nfc-business/shared/links';
import { hostnameOf, isAllowedRedirectUrl, parseHttpsUrl } from '@nfc-business/shared/validators';
import type { z } from 'zod';
import { AuditService } from '../audit/audit.service';
import { likePattern } from '../audit/audit.controller';
import { auditActorOf, dbContextOf, requireCompany, requirePermission } from '../common/access';
import type { AuthedRequest } from '../common/auth.guard';
import type { SessionUser } from '../common/session-user';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { ENV, type Env } from '../config/env';
import { DatabaseService, type Queryable } from '../database/database.service';
import { allowedDomains } from '../redirects/redirect-domains.controller';

type CardListQuery = z.output<typeof cardListQuerySchema>;

const STATUS_AFTER: Record<CardAction, CardStatus> = {
  activate: 'active',
  deactivate: 'inactive',
  lost: 'lost',
  block: 'blocked',
};
const HISTORY_OF: Record<CardAction, CardHistoryAction> = {
  activate: 'activated',
  deactivate: 'deactivated',
  lost: 'lost',
  block: 'blocked',
};
const AUDIT_OF: Record<CardAction, AuditAction> = {
  activate: 'card.activated',
  deactivate: 'card.deactivated',
  lost: 'card.lost',
  block: 'card.blocked',
};

interface CardRow {
  id: string;
  label: string;
  token: string;
  status: CardStatus;
  mode: CardMode;
  redirect_url: string | null;
  profile_id: string | null;
  profile_name: string | null;
  history: unknown;
  created_at: Date;
  updated_at: Date;
}

const SELECT = `select c.id, c.label, c.token, c.status, c.mode, c.redirect_url, c.profile_id,
  p.display_name as profile_name,
  c.history, c.created_at, c.updated_at
  from app.cards c left join app.profiles p on p.id = c.profile_id`;

/** Atribuição de uma unidade física à organização (T-BE-26). O `card_label` vem do cartão, se já estiver ligada. */
export interface AssignmentRow {
  id: string;
  serial: string;
  lot_reference: string;
  card_id: string | null;
  card_label: string | null;
  assigned_at: Date;
  released_at: Date | null;
  note: string | null;
}

export const ASSIGNMENT_SELECT = `select a.id, a.serial, a.lot_reference, a.card_id, k.label as card_label,
  a.assigned_at, a.released_at, a.note
  from app.card_assignments a left join app.cards k on k.id = a.card_id`;

export function toAssignment(row: AssignmentRow): CardAssignment {
  return {
    id: row.id,
    serial: row.serial,
    lotReference: row.lot_reference,
    cardId: row.card_id,
    cardLabel: row.card_label,
    assignedAt: row.assigned_at.toISOString(),
    releasedAt: row.released_at ? row.released_at.toISOString() : null,
    note: row.note,
  };
}

/** Token público de 128 bits aleatórios em base64url (22 caracteres), nunca sequencial (regra 4). */
export function newCardToken(): string {
  return randomBytes(16).toString('base64url');
}

export function toCard(row: CardRow, publicOrigin: string | null): Card {
  return {
    id: row.id,
    label: row.label,
    token: row.token,
    // Montado aqui, não no cliente: o endereço vai para um chip que não se regrava (ADR-0026).
    chipUrl: publicOrigin ? buildCardUrl(publicOrigin, row.token) : null,
    status: row.status,
    mode: row.mode,
    redirectUrl: row.redirect_url,
    profileId: row.profile_id,
    profileName: row.profile_name,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

/** Entrada do histórico guardada no próprio cartão (jsonb). */
function historyEntry(action: CardHistoryAction, actor: SessionUser) {
  return {
    id: `h_${randomBytes(6).toString('hex')}`,
    action,
    actorName: actor.name || actor.email,
    createdAt: new Date().toISOString(),
  };
}

const notFound = () => new NotFoundException({ error: { code: 'not_found' } });

/**
 * Cartões NFC (regra 4). Toda a operação verifica a posse (`id` e `company_id` da sessão) e corre com o contexto
 * RLS da empresa: um cartão de outra empresa dá sempre 404.
 */
/**
 * Dois endereços apontam ao mesmo host? Usada para recusar um cartão que redirecione para a própria
 * plataforma (T-BE-29): sem isto, o cartão aponta para si mesmo e o visitante entra num ciclo.
 */
export function sameHost(value: string, origin: string | null | undefined): boolean {
  // O destino tem de ser https (regra 4); a NOSSA origem lê-se seja qual for o esquema, senão esta
  // defesa desaparecia em silêncio em local e em qualquer ambiente servido por http.
  const propria = hostnameOf(origin);
  const destino = parseHttpsUrl(value);
  return propria !== null && destino !== null && destino.hostname.toLowerCase() === propria;
}

@Controller('cards')
export class CardsController {
  /** Origem pública configurada (`PUBLIC_APP_URL`): é com ela que se monta o endereço do chip. */
  private readonly publicOrigin: string | null;

  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ENV) env: Env,
  ) {
    this.publicOrigin = env.PUBLIC_APP_URL ?? null;
  }

  @Get()
  async list(
    @Query(new ZodValidationPipe(cardListQuerySchema)) query: CardListQuery,
    @Req() req: AuthedRequest,
  ): Promise<CardPage> {
    const user = requirePermission(req, 'cards.view');
    const companyId = requireCompany(user);
    const offset = (query.page - 1) * query.pageSize;
    return this.database.withContext(dbContextOf(user), async (db) => {
      const where = `where c.company_id = $1 and ($2::text is null or c.status = $2)
        and ($3::text is null or c.label ilike $3 or p.display_name ilike $3)`;
      const params = [companyId, query.status ?? null, query.search ? likePattern(query.search) : null];
      const total = await db.query<{ n: number }>(
        `select count(*)::int as n from app.cards c left join app.profiles p on p.id = c.profile_id ${where}`,
        params,
      );
      const rows = await db.query<CardRow>(`${SELECT} ${where} order by c.updated_at desc, c.id limit $4 offset $5`, [
        ...params,
        query.pageSize,
        offset,
      ]);
      return { items: rows.rows.map((row) => toCard(row, this.publicOrigin)), page: query.page, pageSize: query.pageSize, total: total.rows[0]?.n ?? 0 };
    });
  }

  @Post()
  async create(
    @Body(new ZodValidationPipe(cardCreateRequestSchema)) body: CardCreateRequest,
    @Req() req: AuthedRequest,
  ): Promise<Card> {
    const user = requirePermission(req, 'cards.manage');
    const companyId = requireCompany(user);
    const card = await this.database.withContext(dbContextOf(user), async (db) => {
      const profileId = body.profileId ? await this.companyProfileOr404(db, companyId, body.profileId) : null;
      const history = [historyEntry('created', user)];
      if (profileId) history.push(historyEntry('profile_linked', user));
      const inserted = await db.query<{ id: string }>(
        `insert into app.cards (company_id, label, token, status, profile_id, history)
         values ($1, $2, $3, 'inactive', $4, $5::jsonb) returning id`,
        [companyId, body.label, newCardToken(), profileId, JSON.stringify(history)],
      );
      return this.findOr404(db, companyId, inserted.rows[0]!.id);
    });
    await this.audit.record({ action: 'card.created', actor: auditActorOf(user), target: card.label });
    return card;
  }

  @Get(':id')
  async get(@Param('id') id: string, @Req() req: AuthedRequest): Promise<Card> {
    const user = requirePermission(req, 'cards.view');
    const companyId = requireCompany(user);
    return this.database.withContext(dbContextOf(user), (db) => this.findOr404(db, companyId, id));
  }

  @Patch(':id')
  async update(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(cardUpdateRequestSchema)) body: CardUpdateRequest,
    @Req() req: AuthedRequest,
  ): Promise<Card> {
    const user = requirePermission(req, 'cards.manage');
    const companyId = requireCompany(user);
    let changed = false;
    const card = await this.database.withContext(dbContextOf(user), async (db) => {
      const current = await this.lockOr404(db, companyId, id);
      const history: ReturnType<typeof historyEntry>[] = [];
      let profileId = current.profile_id;
      if (body.profileId === null) {
        if (current.status === 'active') throw new ConflictException({ error: { code: 'card_without_profile' } });
        if (current.profile_id !== null) {
          profileId = null;
          history.push(historyEntry('profile_unlinked', user));
        }
      } else if (body.profileId !== undefined && body.profileId !== current.profile_id) {
        profileId = await this.companyProfileOr404(db, companyId, body.profileId);
        history.push(historyEntry('profile_linked', user));
      }
      const label = body.label !== undefined && body.label !== current.label ? body.label : current.label;
      if (label !== current.label) history.push(historyEntry('updated', user));
      if (history.length > 0) {
        changed = true;
        await db.query(
          `update app.cards set label = $3, profile_id = $4, history = history || $5::jsonb, updated_at = now()
            where id = $1 and company_id = $2`,
          [id, companyId, label, profileId, JSON.stringify(history)],
        );
      }
      return this.findOr404(db, companyId, id);
    });
    if (changed) await this.audit.record({ action: 'card.updated', actor: auditActorOf(user), target: card.label });
    return card;
  }

  @Post(':id/activate')
  @HttpCode(200)
  activate(@Param('id') id: string, @Req() req: AuthedRequest): Promise<Card> {
    return this.transition(id, 'activate', req);
  }

  @Post(':id/deactivate')
  @HttpCode(200)
  deactivate(@Param('id') id: string, @Req() req: AuthedRequest): Promise<Card> {
    return this.transition(id, 'deactivate', req);
  }

  @Post(':id/lost')
  @HttpCode(200)
  lost(@Param('id') id: string, @Req() req: AuthedRequest): Promise<Card> {
    return this.transition(id, 'lost', req);
  }

  @Post(':id/block')
  @HttpCode(200)
  block(@Param('id') id: string, @Req() req: AuthedRequest): Promise<Card> {
    return this.transition(id, 'block', req);
  }

  @Get(':id/history')
  async history(@Param('id') id: string, @Req() req: AuthedRequest): Promise<CardHistory> {
    const user = requirePermission(req, 'cards.view');
    const companyId = requireCompany(user);
    const row = await this.database.withContext(dbContextOf(user), (db) => this.rowOr404(db, companyId, id));
    const entries = Array.isArray(row.history) ? (row.history as CardHistory['items']) : [];
    // Do mais recente para o mais antigo; empates pela ordem inversa de registo.
    const items = [...entries].reverse().sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return { items };
  }

  /**
   * Passaporte do cartão (T-BE-26): de onde veio o plástico e por onde andou. Lê só
   * `app.card_assignments`, que é a parte do inventário que pertence à organização — as tabelas de lotes e
   * unidades são da plataforma e a RLS não as devolve aqui, nem é preciso que devolva.
   *
   * `unit` nulo é uma resposta válida: é o caso dos cartões criados antes de existir inventário, e dos que
   * ainda não têm plástico. Dizer isso é melhor do que falhar.
   */
  @Get(':id/passport')
  async passport(@Param('id') id: string, @Req() req: AuthedRequest): Promise<CardPassport> {
    const user = requirePermission(req, 'cards.view');
    const companyId = requireCompany(user);
    return this.database.withContext(dbContextOf(user), async (db) => {
      const card = await this.findOr404(db, companyId, id);
      const rows = await db.query<AssignmentRow>(
        `${ASSIGNMENT_SELECT} where a.company_id = $1 and a.card_id = $2 order by a.assigned_at desc, a.id`,
        [companyId, id],
      );
      const history = rows.rows.map(toAssignment);
      const active = history.find((entry) => entry.releasedAt === null) ?? null;
      return {
        cardId: card.id,
        cardLabel: card.label,
        unit: active ? { serial: active.serial, lotReference: active.lotReference, assignedAt: active.assignedAt } : null,
        history,
      };
    });
  }

  /**
   * Liga uma unidade física já atribuída à organização a um dos seus cartões. É o segundo ato do modelo de
   * duas fases (ADR-0035): a plataforma vende a unidade à organização, e é a organização que decide que
   * cartão ela carrega. Um cartão tem no máximo uma unidade ativa — garantido por índice único parcial.
   */
  @HttpCode(200)
  @Post(':id/unit')
  async linkUnit(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(cardUnitLinkRequestSchema)) body: CardUnitLinkRequest,
    @Req() req: AuthedRequest,
  ): Promise<CardAssignment> {
    const user = requirePermission(req, 'cards.manage');
    const companyId = requireCompany(user);
    const assignment = await this.database.withContext(dbContextOf(user), async (db) => {
      await this.findOr404(db, companyId, id);
      const current = await this.assignmentOr404(db, companyId, body.assignmentId);
      if (current.releasedAt !== null) throw new ConflictException({ error: { code: 'assignment_closed' } });
      if (current.cardId !== null && current.cardId !== id) {
        throw new ConflictException({ error: { code: 'unit_already_linked' } });
      }
      // Se o cartão já tiver outra unidade ativa, é o índice único parcial que recusa — não um `select`
      // anterior, que duas chamadas simultâneas furavam.
      const livre = await db.query(
        `select 1 from app.card_assignments
          where company_id = $1 and card_id = $2 and released_at is null and id <> $3`,
        [companyId, id, body.assignmentId],
      );
      if (livre.rows.length > 0) throw new ConflictException({ error: { code: 'card_already_has_unit' } });
      await db.query(
        'update app.card_assignments set card_id = $3 where id = $1 and company_id = $2 and released_at is null',
        [body.assignmentId, companyId, id],
      );
      return this.assignmentOr404(db, companyId, body.assignmentId);
    });
    await this.audit.record({
      action: 'card.unit_linked',
      actor: auditActorOf(user),
      target: assignment.serial,
      metadata: { card: assignment.cardLabel ?? id },
    });
    return assignment;
  }

  /** Desliga a unidade do cartão, mantendo-a atribuída à organização (o plástico continua a ser dela). */
  @HttpCode(200)
  @Post(':id/unit/unlink')
  async unlinkUnit(@Param('id') id: string, @Req() req: AuthedRequest): Promise<CardAssignment> {
    const user = requirePermission(req, 'cards.manage');
    const companyId = requireCompany(user);
    const assignment = await this.database.withContext(dbContextOf(user), async (db) => {
      await this.findOr404(db, companyId, id);
      const rows = await db.query<{ id: string }>(
        `select id from app.card_assignments
          where company_id = $1 and card_id = $2 and released_at is null`,
        [companyId, id],
      );
      const assignmentId = rows.rows[0]?.id;
      if (assignmentId === undefined) throw new NotFoundException({ error: { code: 'not_found' } });
      await db.query('update app.card_assignments set card_id = null where id = $1 and company_id = $2', [
        assignmentId,
        companyId,
      ]);
      return this.assignmentOr404(db, companyId, assignmentId);
    });
    await this.audit.record({ action: 'card.unit_unlinked', actor: auditActorOf(user), target: assignment.serial });
    return assignment;
  }

  /**
   * Põe o cartão a encaminhar para um destino aprovado (T-BE-29, ADR-0037). Quatro verificações, por esta
   * ordem: a forma do endereço (schema partilhado), **o domínio contra a lista aprovada** lida na mesma
   * transação, o domínio da própria plataforma — recusado, senão o cartão aponta para si mesmo — e o perfil
   * do cartão, que tem de existir porque é o destino de reserva quando o endereço morre.
   *
   * O `mode` não vem no pedido: pedir o destino é pedir o modo (ver `cardRedirectRequestSchema`).
   */
  @HttpCode(200)
  @Post(':id/redirect')
  async setRedirect(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(cardRedirectRequestSchema)) body: CardRedirectRequest,
    @Req() req: AuthedRequest,
  ): Promise<Card> {
    const user = requirePermission(req, 'cards.manage');
    const companyId = requireCompany(user);
    const card = await this.database.withContext(dbContextOf(user), async (db) => {
      const current = await this.lockOr404(db, companyId, id);
      if (current.profile_id === null) throw new ConflictException({ error: { code: 'card_without_profile' } });
      const domains = await allowedDomains(db);
      if (!isAllowedRedirectUrl(body.url, domains)) {
        throw new ConflictException({ error: { code: 'redirect_domain_not_allowed' } });
      }
      if (this.isOwnOrigin(body.url)) throw new ConflictException({ error: { code: 'redirect_loop' } });
      await db.query(
        `update app.cards set mode = 'redirect', redirect_url = $3, history = history || $4::jsonb,
                updated_at = now()
          where id = $1 and company_id = $2`,
        [id, companyId, body.url, JSON.stringify([historyEntry('redirect_set', user)])],
      );
      return this.findOr404(db, companyId, id);
    });
    await this.audit.record({
      action: 'card.redirect_set',
      actor: auditActorOf(user),
      target: card.label,
      metadata: { url: card.redirectUrl ?? '' },
    });
    return card;
  }

  /**
   * Devolve o cartão ao perfil. O endereço fica guardado de propósito: quem desliga o encaminhamento para
   * uma campanha que acabou volta a ligá-lo sem o reescrever. Chamar duas vezes é seguro e não duplica
   * entradas no histórico.
   */
  @HttpCode(200)
  @Post(':id/redirect/clear')
  async clearRedirect(@Param('id') id: string, @Req() req: AuthedRequest): Promise<Card> {
    const user = requirePermission(req, 'cards.manage');
    const companyId = requireCompany(user);
    let changed = false;
    const card = await this.database.withContext(dbContextOf(user), async (db) => {
      const current = await this.lockOr404(db, companyId, id);
      if (current.mode === 'redirect') {
        changed = true;
        await db.query(
          `update app.cards set mode = 'profile', history = history || $3::jsonb, updated_at = now()
            where id = $1 and company_id = $2`,
          [id, companyId, JSON.stringify([historyEntry('redirect_cleared', user)])],
        );
      }
      return this.findOr404(db, companyId, id);
    });
    if (changed) {
      await this.audit.record({ action: 'card.redirect_cleared', actor: auditActorOf(user), target: card.label });
    }
    return card;
  }

  /** Verdadeiro se o destino é a própria origem pública da plataforma (um cartão a apontar para si mesmo). */
  private isOwnOrigin(value: string): boolean {
    return sameHost(value, this.publicOrigin);
  }

  private async assignmentOr404(db: Queryable, companyId: string, id: string): Promise<CardAssignment> {
    const result = await db.query<AssignmentRow>(`${ASSIGNMENT_SELECT} where a.company_id = $1 and a.id = $2`, [
      companyId,
      id,
    ]);
    const row = result.rows[0];
    if (!row) throw new NotFoundException({ error: { code: 'not_found' } });
    return toAssignment(row);
  }

  /** Transições fechadas (`CARD_TRANSITIONS`); `blocked` é terminal; não se ativa um cartão sem perfil. */
  private async transition(id: string, action: CardAction, req: AuthedRequest): Promise<Card> {
    const user = requirePermission(req, 'cards.manage');
    const companyId = requireCompany(user);
    const card = await this.database.withContext(dbContextOf(user), async (db) => {
      const current = await this.lockOr404(db, companyId, id);
      if (!CARD_TRANSITIONS[current.status].includes(action)) {
        throw new ConflictException({ error: { code: 'invalid_transition' } });
      }
      if (action === 'activate' && current.profile_id === null) {
        throw new ConflictException({ error: { code: 'card_without_profile' } });
      }
      await db.query(
        `update app.cards set status = $3, history = history || $4::jsonb, updated_at = now()
          where id = $1 and company_id = $2`,
        [id, companyId, STATUS_AFTER[action], JSON.stringify([historyEntry(HISTORY_OF[action], user)])],
      );
      return this.findOr404(db, companyId, id);
    });
    await this.audit.record({ action: AUDIT_OF[action], actor: auditActorOf(user), target: card.label });
    return card;
  }

  private async rowOr404(db: Queryable, companyId: string, id: string, lock = false): Promise<CardRow> {
    const result = await db.query<CardRow>(
      `${SELECT} where c.id = $1 and c.company_id = $2${lock ? ' for update of c' : ''}`,
      [id, companyId],
    );
    const row = result.rows[0];
    if (!row) throw notFound();
    return row;
  }

  private lockOr404(db: Queryable, companyId: string, id: string): Promise<CardRow> {
    return this.rowOr404(db, companyId, id, true);
  }

  private async findOr404(db: Queryable, companyId: string, id: string): Promise<Card> {
    return toCard(await this.rowOr404(db, companyId, id), this.publicOrigin);
  }

  /** Perfil do pedido: tem de ser da empresa da sessão, senão é como se não existisse (404). */
  private async companyProfileOr404(db: Queryable, companyId: string, profileId: string): Promise<string> {
    const result = await db.query<{ id: string }>('select id from app.profiles where id = $1 and company_id = $2', [
      profileId,
      companyId,
    ]);
    if (!result.rows[0]) throw notFound();
    return result.rows[0].id;
  }
}

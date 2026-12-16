import { Body, Controller, Delete, Get, HttpCode, Inject, NotFoundException, Param, Patch, Query, Req } from '@nestjs/common';
import {
  leadListQuerySchema,
  leadStatusRequestSchema,
  type Lead,
  type LeadPage,
  type LeadStatusRequest,
} from '@nfc-business/shared/schemas';
import type { LeadStatus } from '@nfc-business/shared/constants';
import type { z } from 'zod';
import { AuditService } from '../audit/audit.service';
import { auditActorOf, dbContextOf, requireCompany, requirePermission } from '../common/access';
import type { AuthedRequest } from '../common/auth.guard';
import type { SessionUser } from '../common/session-user';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { DatabaseService, type Queryable } from '../database/database.service';

type LeadListQuery = z.output<typeof leadListQuerySchema>;

export interface LeadRow {
  id: string;
  profile_id: string;
  profile_name: string | null;
  card_label: string | null;
  name: string;
  email: string | null;
  phone: string | null;
  message: string | null;
  status: LeadStatus;
  created_at: Date;
}

const SELECT = `select l.id, l.profile_id, p.display_name as profile_name, k.label as card_label,
  l.name, l.email, l.phone, l.message, l.status, l.created_at
  from app.leads l
  left join app.profiles p on p.id = l.profile_id
  left join app.cards k on k.id = l.card_id`;

export function toLead(row: LeadRow): Lead {
  return {
    id: row.id,
    profileId: row.profile_id,
    profileName: row.profile_name,
    cardLabel: row.card_label,
    name: row.name,
    email: row.email,
    phone: row.phone,
    message: row.message,
    status: row.status,
    createdAt: row.created_at.toISOString(),
  };
}

/**
 * Contactos deixados no formulário público (T-BE-30, ADR-0038).
 *
 * São dados privados no sentido do ADR-0036: a RLS limita-os à própria organização ou a quem tenha delegação
 * ativa, e o operador da plataforma não lhes acede por ser operador. Dentro da organização, **o
 * `profile_owner` só vê os contactos que lhe deixaram a ele**: é o destinatário deles, e não tem motivo para
 * ler os dos colegas. Essa restrição é feita aqui, na cláusula `where`, porque a RLS não distingue perfis
 * dentro da mesma organização.
 */
@Controller('leads')
export class LeadsController {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  @Get()
  async list(
    @Query(new ZodValidationPipe(leadListQuerySchema)) query: LeadListQuery,
    @Req() req: AuthedRequest,
  ): Promise<LeadPage> {
    const user = requirePermission(req, 'leads.view');
    const companyId = requireCompany(user);
    const offset = (query.page - 1) * query.pageSize;
    return this.database.withContext(dbContextOf(user), async (db) => {
      const where = `where l.company_id = $1
        and ($2::text is null or l.status = $2)
        and ($3::text is null or l.profile_id = $3)
        and ($4::uuid is null or p.owner_user_id = $4)`;
      const params = [companyId, query.status ?? null, query.profileId ?? null, ownerFilter(user)];
      const total = await db.query<{ n: number }>(
        `select count(*)::int as n from app.leads l left join app.profiles p on p.id = l.profile_id ${where}`,
        params,
      );
      const rows = await db.query<LeadRow>(
        `${SELECT} ${where} order by l.created_at desc, l.id limit $5 offset $6`,
        [...params, query.pageSize, offset],
      );
      return {
        items: rows.rows.map(toLead),
        page: query.page,
        pageSize: query.pageSize,
        total: total.rows[0]?.n ?? 0,
      };
    });
  }

  @Patch(':id')
  async changeStatus(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(leadStatusRequestSchema)) body: LeadStatusRequest,
    @Req() req: AuthedRequest,
  ): Promise<Lead> {
    const user = requirePermission(req, 'leads.manage');
    const companyId = requireCompany(user);
    const lead = await this.database.withContext(dbContextOf(user), async (db) => {
      await this.leadOr404(db, companyId, id, user);
      await db.query('update app.leads set status = $3 where id = $1 and company_id = $2', [id, companyId, body.status]);
      return this.leadOr404(db, companyId, id, user);
    });
    await this.audit.record({
      action: 'lead.status_changed',
      actor: auditActorOf(user),
      target: lead.name,
      metadata: { status: lead.status },
    });
    return lead;
  }

  /**
   * Apaga o contacto. É a forma de a organização responder a um pedido de apagamento de quem lho deixou, e
   * por isso é mesmo um `delete`: arquivar não é apagar. O nome vai para a auditoria — o registo de que foi
   * apagado tem de dizer o quê, senão não serve de prova de nada.
   */
  @Delete(':id')
  @HttpCode(200)
  async remove(@Param('id') id: string, @Req() req: AuthedRequest): Promise<Lead> {
    const user = requirePermission(req, 'leads.manage');
    const companyId = requireCompany(user);
    const lead = await this.database.withContext(dbContextOf(user), async (db) => {
      const found = await this.leadOr404(db, companyId, id, user);
      await db.query('delete from app.leads where id = $1 and company_id = $2', [id, companyId]);
      return found;
    });
    await this.audit.record({ action: 'lead.deleted', actor: auditActorOf(user), target: lead.name });
    return lead;
  }

  private async leadOr404(db: Queryable, companyId: string, id: string, user: SessionUser): Promise<Lead> {
    const result = await db.query<LeadRow>(
      `${SELECT} where l.id = $1 and l.company_id = $2 and ($3::uuid is null or p.owner_user_id = $3)`,
      [id, companyId, ownerFilter(user)],
    );
    const row = result.rows[0];
    if (!row) throw new NotFoundException({ error: { code: 'not_found' } });
    return toLead(row);
  }
}

/** `null` para quem gere a organização; o próprio utilizador para o `profile_owner` (vê só o que é dele). */
export function ownerFilter(user: SessionUser): string | null {
  return user.role === 'profile_owner' ? user.id : null;
}

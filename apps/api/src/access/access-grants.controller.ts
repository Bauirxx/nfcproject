import { Body, Controller, Get, HttpCode, Inject, NotFoundException, Param, Post, Req } from '@nestjs/common';
import {
  accessGrantCreateRequestSchema,
  type AccessGrant,
  type AccessGrantCreateRequest,
  type AccessGrantList,
} from '@nfc-business/shared/schemas';
import { AuditService } from '../audit/audit.service';
import { auditActorOf, dbContextOf, requirePermission } from '../common/access';
import type { AuthedRequest } from '../common/auth.guard';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { DatabaseService, type Queryable } from '../database/database.service';

interface GrantRow {
  id: string;
  company_id: string;
  company_name: string | null;
  grantee_email: string;
  created_by_email: string | null;
  reason: string;
  expires_at: Date;
  revoked_at: Date | null;
  created_at: Date;
}

/**
 * Os emails saem das colunas desnormalizadas da própria delegação, e não de um `join app.users`: o operador
 * não pertence à organização do cliente, por isso a RLS de `app.users` esconde-lhe a linha — com o join, a
 * delegação desaparecia da lista do cliente, que é precisamente quem tem de a ver (T-BE-27, ADR-0036).
 */
const SELECT = `select g.id, g.company_id, c.name as company_name,
         g.grantee_email, g.created_by_email,
         g.reason, g.expires_at, g.revoked_at, g.created_at
    from app.access_grants g
    left join app.companies c on c.id = g.company_id`;

function toGrant(row: GrantRow): AccessGrant {
  return {
    id: row.id,
    companyId: row.company_id,
    companyName: row.company_name,
    granteeEmail: row.grantee_email,
    createdByEmail: row.created_by_email,
    reason: row.reason,
    expiresAt: row.expires_at.toISOString(),
    revokedAt: row.revoked_at ? row.revoked_at.toISOString() : null,
    createdAt: row.created_at.toISOString(),
    active: row.revoked_at === null && row.expires_at.getTime() > Date.now(),
  };
}

/**
 * Acesso delegado aos dados privados de uma organização (T-BE-27, ADR-0036).
 *
 * Conceder e revogar é do operador (`access.manage`). **Ler é também da própria organização**
 * (`access.view`, que o `company_admin` tem): é esse o ponto da funcionalidade — o cliente consegue ver
 * quem teve acesso aos dados privados dele, com que motivo e até quando. Sem essa parte, a delegação seria
 * só burocracia interna da plataforma.
 */
@Controller('access-grants')
export class AccessGrantsController {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  @Get()
  async list(@Req() req: AuthedRequest): Promise<AccessGrantList> {
    // Quem não gere delegações pode na mesma ver as da sua organização — a RLS limita as linhas ao
    // `company_id` da sessão, por isso não é preciso (nem fiável) filtrar pelo cliente.
    const user = requirePermission(req, 'access.view');
    const rows = await this.database.withContext(dbContextOf(user), async (db) => {
      const result = await db.query<GrantRow>(`${SELECT} order by g.created_at desc, g.id`);
      return result.rows;
    });
    return { items: rows.map(toGrant) };
  }

  @Post()
  async create(
    @Body(new ZodValidationPipe(accessGrantCreateRequestSchema)) body: AccessGrantCreateRequest,
    @Req() req: AuthedRequest,
  ): Promise<AccessGrant> {
    const user = requirePermission(req, 'access.manage');
    const grant = await this.database.withContext(dbContextOf(user), async (db) => {
      const company = await db.query('select 1 from app.companies where id = $1', [body.companyId]);
      if (company.rows.length === 0) throw new NotFoundException({ error: { code: 'not_found' } });
      const inserted = await db.query<{ id: string }>(
        `insert into app.access_grants
           (company_id, grantee_id, grantee_email, created_by_email, reason, expires_at, created_by)
         values ($1, $2::uuid, $5, $5, $3, now() + make_interval(hours => $4::int), $2::uuid) returning id`,
        [body.companyId, user.id, body.reason, body.hours, user.email],
      );
      return this.grantOr404(db, inserted.rows[0]!.id);
    });
    // O motivo vai para a auditoria: é o que torna a delegação prestável de contas (regra 11).
    await this.audit.record({
      action: 'access.granted',
      actor: { ...auditActorOf(user), companyId: grant.companyId },
      target: grant.granteeEmail,
      metadata: { reason: grant.reason, expiresAt: grant.expiresAt },
    });
    return grant;
  }

  // Revogar muda a delegação que existe: 200, e revogar duas vezes devolve o mesmo estado.
  @HttpCode(200)
  @Post(':id/revoke')
  async revoke(@Param('id') id: string, @Req() req: AuthedRequest): Promise<AccessGrant> {
    const user = requirePermission(req, 'access.manage');
    const grant = await this.database.withContext(dbContextOf(user), async (db) => {
      await this.grantOr404(db, id);
      // Revogar duas vezes não é erro: o que interessa é o estado final, e a primeira revogação manda.
      await db.query('update app.access_grants set revoked_at = coalesce(revoked_at, now()) where id = $1', [id]);
      return this.grantOr404(db, id);
    });
    await this.audit.record({
      action: 'access.revoked',
      actor: { ...auditActorOf(user), companyId: grant.companyId },
      target: grant.granteeEmail,
    });
    return grant;
  }

  private async grantOr404(db: Queryable, id: string): Promise<AccessGrant> {
    const result = await db.query<GrantRow>(`${SELECT} where g.id = $1`, [id]);
    const row = result.rows[0];
    if (!row) throw new NotFoundException({ error: { code: 'not_found' } });
    return toGrant(row);
  }
}

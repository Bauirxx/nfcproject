import {
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import {
  customDomainCreateRequestSchema,
  type CustomDomain,
  type CustomDomainCreateRequest,
  type CustomDomainList,
} from '@nfc-business/shared/schemas';
import type { DomainStatus } from '@nfc-business/shared/constants';
import { hostnameOf } from '@nfc-business/shared/validators';
import type { Response } from 'express';
import { AuditService } from '../audit/audit.service';
import { auditActorOf, dbContextOf, requireCompany, requirePermission } from '../common/access';
import type { AuthedRequest } from '../common/auth.guard';
import { enforceRateLimit, FixedWindowRateLimiter } from '../common/rate-limiter';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { ENV, type Env } from '../config/env';
import { DatabaseService, type Queryable } from '../database/database.service';
import { DnsService } from './dns.service';

/**
 * Verificações de posse por hora e por organização. A verificação faz uma consulta de DNS por chamada: sem
 * limite, a plataforma virava um gerador de consultas para quem quisesse.
 */
export const VERIFY_PER_HOUR = 10;

/**
 * O domínio da plataforma (e os seus subdomínios) nunca é um domínio de cliente: registado como tal, a raiz
 * do painel passava a servir o perfil de quem o registou (T-BE-31).
 */
export function isPlatformHostname(hostname: string, ownHost: string | null): boolean {
  if (ownHost === null) return false;
  return hostname === ownHost || hostname.endsWith(`.${ownHost}`);
}

export interface DomainRow {
  id: string;
  hostname: string;
  profile_id: string;
  profile_name: string | null;
  company_name: string | null;
  status: DomainStatus;
  verification: string;
  verified_at: Date | null;
  checked_at: Date | null;
  created_at: Date;
}

const SELECT = `select d.id, d.hostname, d.profile_id, p.display_name as profile_name, c.name as company_name,
  d.status, d.verification, d.verified_at, d.checked_at, d.created_at
  from app.custom_domains d
  left join app.profiles p on p.id = d.profile_id
  left join app.companies c on c.id = d.company_id`;

export function toDomain(row: DomainRow, forPlatform: boolean): CustomDomain {
  return {
    id: row.id,
    hostname: row.hostname,
    profileId: row.profile_id,
    profileName: row.profile_name,
    // O nome da organização só interessa a quem vê a lista toda; ao próprio cliente não acrescenta nada.
    companyName: forPlatform ? row.company_name : null,
    status: row.status,
    verification: row.verification,
    verifiedAt: row.verified_at ? row.verified_at.toISOString() : null,
    checkedAt: row.checked_at ? row.checked_at.toISOString() : null,
    createdAt: row.created_at.toISOString(),
  };
}

const notFound = () => new NotFoundException({ error: { code: 'not_found' } });

/**
 * Domínios próprios (T-BE-31, ADR-0039).
 *
 * O domínio é uma **porta adicional** para a mesma página pública do mesmo perfil: o endereço gravado no chip
 * não muda e os cartões em circulação não são tocados (ADR-0026). Registar e verificar é da organização, que
 * é quem manda no DNS; o operador vê todos, porque é ele que acrescenta o domínio ao alojamento — um passo
 * fora da plataforma, documentado no `docs/deploy.md`.
 */
@Controller('custom-domains')
export class CustomDomainsController {
  private readonly verifyLimiter = new FixedWindowRateLimiter(VERIFY_PER_HOUR, 3_600_000);
  /** O host da própria plataforma, que nunca pode ser registado como domínio de um cliente. */
  private readonly ownHost: string | null;

  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(DnsService) private readonly dns: DnsService,
    @Inject(ENV) env: Env,
  ) {
    // Seja qual for o esquema: em local a origem é `http://127.0.0.1:8080`, e com `parseHttpsUrl` esta
    // recusa ficava desligada sem ninguém dar por isso (encontrado pela verificação contra o stack).
    this.ownHost = hostnameOf(env.PUBLIC_APP_URL);
  }

  @Get()
  async list(@Req() req: AuthedRequest): Promise<CustomDomainList> {
    const user = requirePermission(req, 'domains.manage');
    const forPlatform = user.role === 'platform_admin';
    const rows = await this.database.withContext(dbContextOf(user), async (db) => {
      const result = await db.query<DomainRow>(`${SELECT} order by d.hostname`);
      return result.rows;
    });
    return { items: rows.map((row) => toDomain(row, forPlatform)) };
  }

  @Post()
  async create(
    @Body(new ZodValidationPipe(customDomainCreateRequestSchema)) body: CustomDomainCreateRequest,
    @Req() req: AuthedRequest,
  ): Promise<CustomDomain> {
    const user = requirePermission(req, 'domains.manage');
    const companyId = requireCompany(user);
    // O domínio da plataforma não se aluga: registado como domínio de um cliente, a raiz do painel passava a
    // servir o perfil dele. Recusado aqui, e não só na verificação (que ele nunca passaria).
    if (isPlatformHostname(body.hostname, this.ownHost)) {
      throw new NotFoundException({ error: { code: 'domain_not_allowed' } });
    }
    const domain = await this.database.withContext(dbContextOf(user), async (db) => {
      const profile = await db.query('select 1 from app.profiles where id = $1 and company_id = $2', [
        body.profileId,
        companyId,
      ]);
      if (profile.rows.length === 0) throw notFound();
      // O nome é único em toda a plataforma: a RLS esconde as linhas das outras organizações, por isso a
      // unicidade é da base de dados e o conflito chega como erro. Um domínio é público por natureza (está
      // no DNS), e dizer que já está registado é o que permite ao cliente perceber o que se passa.
      const inserted = await db
        .query<{ id: string }>(
          `insert into app.custom_domains (company_id, profile_id, hostname, created_by)
           values ($1, $2, $3, $4::uuid) returning id`,
          [companyId, body.profileId, body.hostname, user.id],
        )
        .catch((error: { code?: string }) => {
          if (error.code === '23505') throw new ConflictException({ error: { code: 'domain_taken' } });
          throw error;
        });
      return this.domainOr404(db, inserted.rows[0]!.id, false);
    });
    await this.audit.record({ action: 'domain.added', actor: auditActorOf(user), target: domain.hostname });
    return domain;
  }

  /**
   * Verifica a posse: lê o TXT de `_nfc-business.<domínio>` e compara com o segredo da linha. Guarda sempre
   * `checked_at`, mesmo quando falha — é isso que permite ao cliente perceber que a verificação correu e
   * ainda não encontrou o registo (a propagação do DNS leva tempo).
   */
  @Post(':id/verify')
  @HttpCode(200)
  async verify(
    @Param('id') id: string,
    @Req() req: AuthedRequest,
    @Res({ passthrough: true }) res: Response,
  ): Promise<CustomDomain> {
    const user = requirePermission(req, 'domains.manage');
    const forPlatform = user.role === 'platform_admin';
    enforceRateLimit(this.verifyLimiter, user.companyId ?? user.id, res);
    const current = await this.database.withContext(dbContextOf(user), (db) => this.domainOr404(db, id, forPlatform));
    const records = await this.dns.verificationRecords(current.hostname);
    const ok = records.includes(current.verification);
    const domain = await this.database.withContext(dbContextOf(user), async (db) => {
      await db.query(
        `update app.custom_domains
            set status = $2, checked_at = now(), verified_at = case when $2 = 'verified' then now() else verified_at end
          where id = $1`,
        [id, ok ? 'verified' : 'failed'],
      );
      return this.domainOr404(db, id, forPlatform);
    });
    if (ok) await this.audit.record({ action: 'domain.verified', actor: auditActorOf(user), target: domain.hostname });
    return domain;
  }

  @Delete(':id')
  @HttpCode(200)
  async remove(@Param('id') id: string, @Req() req: AuthedRequest): Promise<CustomDomain> {
    const user = requirePermission(req, 'domains.manage');
    const forPlatform = user.role === 'platform_admin';
    const domain = await this.database.withContext(dbContextOf(user), async (db) => {
      const found = await this.domainOr404(db, id, forPlatform);
      await db.query('delete from app.custom_domains where id = $1', [id]);
      return found;
    });
    await this.audit.record({ action: 'domain.removed', actor: auditActorOf(user), target: domain.hostname });
    return domain;
  }

  private async domainOr404(db: Queryable, id: string, forPlatform: boolean): Promise<CustomDomain> {
    const result = await db.query<DomainRow>(`${SELECT} where d.id = $1`, [id]);
    const row = result.rows[0];
    if (!row) throw notFound();
    return toDomain(row, forPlatform);
  }
}

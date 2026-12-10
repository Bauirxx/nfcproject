import {
  Body,
  Controller,
  Get,
  Inject,
  NotFoundException,
  Param,
  Patch,
  Post,
  Req,
} from '@nestjs/common';
import {
  companyCreateRequestSchema,
  companyUpdateRequestSchema,
  type Company,
  type CompanyCreateRequest,
  type CompanyList,
  type CompanyStatus,
  type CompanyUpdateRequest,
} from '@nfc-business/shared/schemas';
import { isHexColor } from '@nfc-business/shared/validators';
import { AuditService } from '../audit/audit.service';
import { auditActorOf, dbContextOf, requirePermission } from '../common/access';
import type { AuthedRequest } from '../common/auth.guard';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { DatabaseService, type Queryable } from '../database/database.service';
import { MembersService } from '../members/members.service';
import { UploadsService } from '../uploads/uploads.service';

/** Marca usada quando a empresa ainda não tem uma guardada (mesma da API simulada). */
export const DEFAULT_BRAND = { primaryColor: '#1e40af', accentColor: '#0f766e' } as const;

interface CompanyRow {
  id: string;
  name: string;
  contact_email: string;
  logo_url: string | null;
  brand: unknown;
  status: string;
  created_at: Date;
  cards_count: number;
  members_count: number;
}

const SELECT = `select c.id, c.name, c.contact_email, c.logo_url, c.brand, c.status, c.created_at,
  (select count(*)::int from app.cards k where k.company_id = c.id) as cards_count,
  (select count(*)::int from app.users u where u.company_id = c.id) as members_count
  from app.companies c`;

export function toCompany(row: CompanyRow): Company {
  const brand = typeof row.brand === 'object' && row.brand !== null ? (row.brand as Record<string, unknown>) : {};
  const color = (value: unknown, fallback: string) => (typeof value === 'string' && isHexColor(value) ? value : fallback);
  // Se a base de dados tiver algo fora do enum, trata-se como `active` para não bloquear as listagens
  // (o schema valida; o fallback aqui é defesa em profundidade no sentido oposto).
  const status: CompanyStatus = row.status === 'inactive' ? 'inactive' : 'active';
  return {
    id: row.id,
    name: row.name,
    contactEmail: row.contact_email,
    logoUrl: row.logo_url,
    brand: {
      primaryColor: color(brand.primaryColor, DEFAULT_BRAND.primaryColor),
      accentColor: color(brand.accentColor, DEFAULT_BRAND.accentColor),
    },
    status,
    cardsCount: row.cards_count,
    membersCount: row.members_count,
    createdAt: row.created_at.toISOString(),
  };
}

/** Empresas: só platform_admin (`companies.manage`). Leitura e escrita protegidas também pela RLS. */
@Controller('companies')
export class CompaniesController {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(MembersService) private readonly members: MembersService,
    @Inject(UploadsService) private readonly uploads: UploadsService,
  ) {}

  @Get()
  async list(@Req() req: AuthedRequest): Promise<CompanyList> {
    const user = requirePermission(req, 'companies.manage');
    const rows = await this.database.withContext(dbContextOf(user), async (db) => {
      const result = await db.query<CompanyRow>(`${SELECT} order by c.name`);
      return result.rows;
    });
    return { items: rows.map(toCompany) };
  }

  @Get(':id')
  async get(@Param('id') id: string, @Req() req: AuthedRequest): Promise<Company> {
    const user = requirePermission(req, 'companies.manage');
    return this.database.withContext(dbContextOf(user), (db) => this.findOr404(db, id));
  }

  /**
   * Cria a empresa e convida o primeiro administrador (P-09: o registo é só por convite). Tudo na mesma
   * transação: se o convite falhar, a empresa não fica criada (ADR-0017).
   */
  @Post()
  async create(
    @Body(new ZodValidationPipe(companyCreateRequestSchema)) body: CompanyCreateRequest,
    @Req() req: AuthedRequest,
  ): Promise<Company> {
    const user = requirePermission(req, 'companies.manage');
    const company = await this.database.withContext(dbContextOf(user), async (db) => {
      const logoUrl = body.logoFileId ? await this.uploads.consume(db, user, body.logoFileId, 'company_logo') : null;
      const inserted = await db.query<{ id: string }>(
        `insert into app.companies (name, contact_email, brand, logo_url) values ($1, $2, $3::jsonb, $4) returning id`,
        [body.name, body.contactEmail, JSON.stringify(body.brand), logoUrl],
      );
      const id = inserted.rows[0]!.id;
      await this.members.invite(db, body.adminEmail, 'company_admin', id);
      return this.findOr404(db, id);
    });
    await this.audit.record({ action: 'company.created', actor: { ...auditActorOf(user), companyId: company.id }, target: company.name });
    await this.audit.record({
      action: 'member.invited',
      actor: { ...auditActorOf(user), companyId: company.id },
      target: body.adminEmail,
    });
    return company;
  }

  @Patch(':id')
  async update(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(companyUpdateRequestSchema)) body: CompanyUpdateRequest,
    @Req() req: AuthedRequest,
  ): Promise<Company> {
    const user = requirePermission(req, 'companies.manage');
    const { company, statusBefore } = await this.database.withContext(dbContextOf(user), async (db) => {
      const current = await this.findOr404(db, id);
      // `null` remove o logótipo; um fileId usa a imagem já processada; omitido mantém o atual.
      const logoUrl =
        body.logoFileId === undefined
          ? current.logoUrl
          : body.logoFileId === null
            ? null
            : await this.uploads.consume(db, user, body.logoFileId, 'company_logo');
      await db.query(
        `update app.companies
            set name = coalesce($2, name),
                contact_email = coalesce($3, contact_email),
                brand = coalesce($4::jsonb, brand),
                logo_url = $5,
                status = coalesce($6, status)
          where id = $1`,
        [
          id,
          body.name ?? null,
          body.contactEmail ?? null,
          body.brand ? JSON.stringify(body.brand) : null,
          logoUrl,
          body.status ?? null,
        ],
      );
      return { company: await this.findOr404(db, id), statusBefore: current.status };
    });
    // Mudança de estado tem auditoria própria, com os dois valores nos metadados (T-BE-21).
    if (body.status !== undefined && body.status !== statusBefore) {
      await this.audit.record({
        action: 'company.status_changed',
        actor: { ...auditActorOf(user), companyId: company.id },
        target: company.name,
        metadata: { from: statusBefore, to: company.status },
      });
    } else {
      await this.audit.record({
        action: 'company.updated',
        actor: { ...auditActorOf(user), companyId: company.id },
        target: company.name,
      });
    }
    return company;
  }

  private async findOr404(db: Queryable, id: string): Promise<Company> {
    const result = await db.query<CompanyRow>(`${SELECT} where c.id = $1`, [id]);
    const row = result.rows[0];
    if (!row) throw new NotFoundException({ error: { code: 'not_found' } });
    return toCompany(row);
  }
}

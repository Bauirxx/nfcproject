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
  Req,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import {
  companyCreateRequestSchema,
  companyUpdateRequestSchema,
  type Company,
  type CompanyCreateRequest,
  type CompanyKind,
  type CompanyList,
  type CompanyStatus,
  type CompanyUpdateRequest,
} from '@nfc-business/shared/schemas';
import { SERVICES, type Service } from '@nfc-business/shared/constants';
import { isHexColor } from '@nfc-business/shared/validators';
import { AuditService } from '../audit/audit.service';
import { auditActorOf, dbContextOf, requirePermission } from '../common/access';
import type { AuthedRequest } from '../common/auth.guard';
import { enforceRateLimit, FixedWindowRateLimiter } from '../common/rate-limiter';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { DatabaseService, type Queryable } from '../database/database.service';
import { MembersService } from '../members/members.service';
import { UploadsService } from '../uploads/uploads.service';

/** Marca usada quando a empresa ainda não tem uma guardada (mesma da API simulada). */
export const DEFAULT_BRAND = { primaryColor: '#1e40af', accentColor: '#0f766e' } as const;

const SERVICE_SET = new Set<string>(SERVICES);

/** Reenvios do convite do administrador por empresa e por hora (T-BE-41). */
export const ADMIN_INVITE_RESENDS_PER_HOUR = 3;

interface CompanyRow {
  id: string;
  name: string;
  contact_email: string;
  logo_url: string | null;
  brand: unknown;
  kind: string;
  status: string;
  services: string[] | null;
  created_at: Date;
  cards_count: number;
  members_count: number;
}

const SELECT = `select c.id, c.name, c.contact_email, c.logo_url, c.brand, c.kind, c.status, c.created_at,
  (select count(*)::int from app.cards k where k.company_id = c.id) as cards_count,
  (select count(*)::int from app.users u where u.company_id = c.id) as members_count,
  (select coalesce(array_agg(cs.service order by cs.service), '{}')
     from app.company_services cs where cs.company_id = c.id) as services
  from app.companies c`;

export function toCompany(row: CompanyRow): Company {
  const brand = typeof row.brand === 'object' && row.brand !== null ? (row.brand as Record<string, unknown>) : {};
  const color = (value: unknown, fallback: string) => (typeof value === 'string' && isHexColor(value) ? value : fallback);
  // Se a base de dados tiver algo fora do enum, trata-se como `active` para não bloquear as listagens
  // (o schema valida; o fallback aqui é defesa em profundidade no sentido oposto).
  const status: CompanyStatus = row.status === 'inactive' ? 'inactive' : 'active';
  // Mesmo critério para o `kind`: desconhecido lê-se como `company`, o valor por omissão da coluna.
  const kind: CompanyKind = row.kind === 'individual' ? 'individual' : 'company';
  // Um serviço que a base de dados tenha e esta versão do código não conheça é ignorado (T-BE-25).
  const services = (row.services ?? []).filter((service): service is Service => SERVICE_SET.has(service));
  return {
    id: row.id,
    name: row.name,
    contactEmail: row.contact_email,
    logoUrl: row.logo_url,
    brand: {
      primaryColor: color(brand.primaryColor, DEFAULT_BRAND.primaryColor),
      accentColor: color(brand.accentColor, DEFAULT_BRAND.accentColor),
    },
    kind,
    status,
    services,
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

  private readonly adminInviteResends = new FixedWindowRateLimiter(ADMIN_INVITE_RESENDS_PER_HOUR, 3_600_000);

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
   * Cria a organização e convida o primeiro administrador (P-09: o registo é só por convite). Tudo na mesma
   * transação: se o convite falhar, a organização não fica criada (ADR-0017).
   *
   * Num particular (`kind: 'individual'`) o administrador é o próprio: sem `adminEmail`, o convite vai para
   * o `contactEmail` (T-BE-24). O papel é `company_admin` nos dois casos — o particular administra a sua
   * própria organização; o que o distingue é não poder convidar um segundo membro.
   */
  @Post()
  async create(
    @Body(new ZodValidationPipe(companyCreateRequestSchema)) body: CompanyCreateRequest,
    @Req() req: AuthedRequest,
  ): Promise<Company> {
    const user = requirePermission(req, 'companies.manage');
    const adminEmail = body.adminEmail ?? body.contactEmail;
    const company = await this.database.withContext(dbContextOf(user), async (db) => {
      const logoUrl = body.logoFileId ? await this.uploads.consume(db, user, body.logoFileId, 'company_logo') : null;
      const inserted = await db.query<{ id: string }>(
        `insert into app.companies (name, contact_email, brand, logo_url, kind) values ($1, $2, $3::jsonb, $4, $5) returning id`,
        [body.name, body.contactEmail, JSON.stringify(body.brand), logoUrl, body.kind],
      );
      const id = inserted.rows[0]!.id;
      // Serviços contratados (T-BE-25). Sem lista no pedido ficam os que a tabela marca por omissão: é o
      // mesmo que as organizações já existentes têm, por isso quem não conhece o campo não cria clientes
      // mutilados. A mesma consulta serve os dois casos, sempre parametrizada.
      await db.query(
        `insert into app.company_services (company_id, service)
         select $1, s.slug from app.services s
          where ($2::text[] is null and s.default_contracted) or s.slug = any($2::text[])`,
        [id, body.services ?? null],
      );
      await this.members.invite(db, adminEmail, 'company_admin', id);
      return this.findOr404(db, id);
    });
    await this.audit.record({
      action: 'company.created',
      actor: { ...auditActorOf(user), companyId: company.id },
      target: company.name,
      metadata: { kind: company.kind },
    });
    await this.audit.record({
      action: 'member.invited',
      actor: { ...auditActorOf(user), companyId: company.id },
      target: adminEmail,
    });
    return company;
  }

  /**
   * Reenvia o convite ao administrador de um cliente que ainda não o aceitou (T-BE-41). É o caminho do
   * `platform_admin`: é ele que cria o cliente e convida o primeiro administrador dele, e é esse convite que
   * se perde — foi o que aconteceu ao dono a 2026-12-29, com o link a aterrar em `localhost` por causa do
   * Site URL do Supabase (T-BE-39). Sem isto, a única saída era apagar o cliente e criá-lo outra vez.
   *
   * Devolve apenas **quantos** convites foram reenviados, nunca a quem: o operador da plataforma não gere
   * listas de membros dos clientes (ADR-0036), e aqui não precisa de as ver para resolver o problema. O
   * endereço, esse, foi ele que o escreveu ao criar o cliente.
   */
  @Post(':id/admin-invite')
  @HttpCode(200)
  async resendAdminInvite(
    @Param('id') id: string,
    @Req() req: AuthedRequest,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ sent: number }> {
    const user = requirePermission(req, 'companies.manage');
    enforceRateLimit(this.adminInviteResends, `company:${id}`, res);
    const result = await this.database.withContext(dbContextOf(user), async (db) => {
      const company = await this.findOr404(db, id);
      const sent = await this.members.resendCompanyAdminInvites(db, id);
      return { company, sent };
    });
    await this.audit.record({
      action: 'member.invited',
      actor: { ...auditActorOf(user), companyId: id },
      target: result.company.contactEmail,
      metadata: { resent: true, sent: result.sent },
    });
    return { sent: result.sent };
  }

  @Patch(':id')
  async update(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(companyUpdateRequestSchema)) body: CompanyUpdateRequest,
    @Req() req: AuthedRequest,
  ): Promise<Company> {
    const user = requirePermission(req, 'companies.manage');
    const { company, before } = await this.database.withContext(dbContextOf(user), async (db) => {
      const current = await this.findOr404(db, id);
      // Passar a particular com mais de um membro criaria uma organização «de um» com vários membros, que
      // o convite deixaria de conseguir corrigir. Recusa-se aqui, antes de escrever (T-BE-24).
      if (body.kind === 'individual' && current.kind !== 'individual' && current.membersCount > 1) {
        throw new ConflictException({ error: { code: 'individual_single_member' } });
      }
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
                status = coalesce($6, status),
                kind = coalesce($7, kind)
          where id = $1`,
        [
          id,
          body.name ?? null,
          body.contactEmail ?? null,
          body.brand ? JSON.stringify(body.brand) : null,
          logoUrl,
          body.status ?? null,
          body.kind ?? null,
        ],
      );
      // Serviços contratados (T-BE-25): a lista substitui a anterior por inteiro. Omitida, não se toca nos
      // contratos — editar o nome de um cliente não lhe pode mudar o que contratou.
      if (body.services !== undefined) {
        await db.query('delete from app.company_services where company_id = $1 and service <> all($2::text[])', [
          id,
          body.services,
        ]);
        await db.query(
          `insert into app.company_services (company_id, service)
           select $1, unnest($2::text[]) on conflict (company_id, service) do nothing`,
          [id, body.services],
        );
      }
      return {
        company: await this.findOr404(db, id),
        before: { status: current.status, kind: current.kind, services: current.services },
      };
    });
    // Mudanças de estado (T-BE-21), de tipo de organização (T-BE-24) e de serviços contratados (T-BE-25) têm
    // auditoria própria, com os valores nos metadados. Se mudarem várias, ficam todas: um registo que as
    // juntasse perderia qual.
    const actor = { ...auditActorOf(user), companyId: company.id };
    const statusChanged = company.status !== before.status;
    const kindChanged = company.kind !== before.kind;
    const added = company.services.filter((service) => !before.services.includes(service));
    const removed = before.services.filter((service) => !company.services.includes(service));
    const servicesChanged = added.length > 0 || removed.length > 0;
    if (statusChanged) {
      await this.audit.record({
        action: 'company.status_changed',
        actor,
        target: company.name,
        metadata: { from: before.status, to: company.status },
      });
    }
    if (kindChanged) {
      await this.audit.record({
        action: 'company.kind_changed',
        actor,
        target: company.name,
        metadata: { from: before.kind, to: company.kind },
      });
    }
    if (servicesChanged) {
      await this.audit.record({
        action: 'company.services_changed',
        actor,
        target: company.name,
        // Os metadados da auditoria são valores simples: as listas vão como texto separado por vírgulas.
        metadata: { added: added.join(','), removed: removed.join(',') },
      });
    }
    if (!statusChanged && !kindChanged && !servicesChanged) {
      await this.audit.record({ action: 'company.updated', actor, target: company.name });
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

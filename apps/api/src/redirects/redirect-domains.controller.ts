import { Body, Controller, Delete, Get, HttpCode, Inject, NotFoundException, Param, Post, Req } from '@nestjs/common';
import {
  redirectDomainCreateRequestSchema,
  type RedirectDomain,
  type RedirectDomainCreateRequest,
  type RedirectDomainList,
} from '@nfc-business/shared/schemas';
import { AuditService } from '../audit/audit.service';
import { auditActorOf, dbContextOf, requirePermission } from '../common/access';
import type { AuthedRequest } from '../common/auth.guard';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { DatabaseService, type Queryable } from '../database/database.service';

interface DomainRow {
  id: string;
  domain: string;
  note: string | null;
  created_at: Date;
}

const SELECT = 'select id, domain, note, created_at from app.redirect_domains';

function toDomain(row: DomainRow): RedirectDomain {
  return { id: row.id, domain: row.domain, note: row.note, createdAt: row.created_at.toISOString() };
}

/** Lê a lista de domínios aprovados. Usada aqui e pelo `CardsController` ao validar um destino. */
export async function allowedDomains(db: Queryable): Promise<string[]> {
  const result = await db.query<{ domain: string }>('select domain from app.redirect_domains');
  return result.rows.map((row) => row.domain);
}

/**
 * Domínios de destino aprovados para o modo de redirecionamento (T-BE-29, ADR-0037).
 *
 * **Ler é de quem gere cartões** (`redirects.view`): sem a lista, o formulário do cartão não consegue dizer
 * ao cliente o que é aceite, e a recusa chegaria só depois de submeter. **Aprovar e retirar é do operador**
 * (`redirects.manage`) — é ele que responde pelo que um cartão da plataforma abre no telemóvel de alguém.
 */
@Controller('redirect-domains')
export class RedirectDomainsController {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  @Get()
  async list(@Req() req: AuthedRequest): Promise<RedirectDomainList> {
    const user = requirePermission(req, 'redirects.view');
    const rows = await this.database.withContext(dbContextOf(user), async (db) => {
      const result = await db.query<DomainRow>(`${SELECT} order by domain`);
      return result.rows;
    });
    return { items: rows.map(toDomain) };
  }

  @Post()
  async create(
    @Body(new ZodValidationPipe(redirectDomainCreateRequestSchema)) body: RedirectDomainCreateRequest,
    @Req() req: AuthedRequest,
  ): Promise<RedirectDomain> {
    const user = requirePermission(req, 'redirects.manage');
    const domain = await this.database.withContext(dbContextOf(user), async (db) => {
      // Aprovar duas vezes o mesmo domínio não é erro: o que interessa é que esteja na lista.
      const inserted = await db.query<DomainRow>(
        `insert into app.redirect_domains (domain, note, created_by)
         values ($1, nullif($2, ''), $3::uuid)
         on conflict (domain) do update set note = coalesce(excluded.note, app.redirect_domains.note)
         returning id, domain, note, created_at`,
        [body.domain, body.note ?? '', user.id],
      );
      return toDomain(inserted.rows[0]!);
    });
    await this.audit.record({ action: 'redirect.domain_added', actor: auditActorOf(user), target: domain.domain });
    return domain;
  }

  /**
   * Retira o domínio da lista. **Não mexe nos cartões que já apontam para lá**: desligar o destino de um
   * cartão vendido é uma decisão sobre o cliente, não sobre a lista, e um `update` em massa escondido num
   * `delete` seria a pior forma de a tomar. O que fica garantido é que não entram destinos novos nesse
   * domínio; os que existem aparecem no painel do operador marcados como fora da lista.
   */
  @Delete(':id')
  @HttpCode(200)
  async remove(@Param('id') id: string, @Req() req: AuthedRequest): Promise<RedirectDomain> {
    const user = requirePermission(req, 'redirects.manage');
    const domain = await this.database.withContext(dbContextOf(user), async (db) => {
      const result = await db.query<DomainRow>(`${SELECT} where id = $1`, [id]);
      const row = result.rows[0];
      if (!row) throw new NotFoundException({ error: { code: 'not_found' } });
      await db.query('delete from app.redirect_domains where id = $1', [id]);
      return toDomain(row);
    });
    await this.audit.record({ action: 'redirect.domain_removed', actor: auditActorOf(user), target: domain.domain });
    return domain;
  }
}

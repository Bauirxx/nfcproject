import {
  Body,
  ConflictException,
  Controller,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Post,
  Req,
} from '@nestjs/common';
import {
  cardLotCreateRequestSchema,
  cardUnitAssignRequestSchema,
  cardUnitReleaseRequestSchema,
  cardUnitsAddRequestSchema,
  type CardLot,
  type CardLotCreateRequest,
  type CardLotDetail,
  type CardLotList,
  type CardUnit,
  type CardUnitAssignRequest,
  type CardUnitReleaseRequest,
  type CardUnitsAddRequest,
  type CardAssignmentList,
} from '@nfc-business/shared/schemas';
import type { CardUnitStatus } from '@nfc-business/shared/constants';
import { AuditService } from '../audit/audit.service';
import { auditActorOf, dbContextOf, requireCompany, requirePermission } from '../common/access';
import type { AuthedRequest } from '../common/auth.guard';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { DatabaseService, type Queryable } from '../database/database.service';
import { ASSIGNMENT_SELECT, toAssignment, type AssignmentRow } from '../cards/cards.controller';

export interface LotRow {
  id: string;
  reference: string;
  supplier: string;
  chip_model: string;
  received_at: Date | null;
  notes: string | null;
  created_at: Date;
  units_total: number;
  units_in_stock: number;
  units_assigned: number;
}

export interface UnitRow {
  id: string;
  serial: string;
  status: string;
  notes: string | null;
  created_at: Date;
  company_id: string | null;
  company_name: string | null;
}

const LOT_SELECT = `select l.id, l.reference, l.supplier, l.chip_model, l.received_at, l.notes, l.created_at,
  (select count(*)::int from app.card_units u where u.lot_id = l.id) as units_total,
  (select count(*)::int from app.card_units u where u.lot_id = l.id and u.status = 'stock') as units_in_stock,
  (select count(*)::int from app.card_units u where u.lot_id = l.id and u.status = 'assigned') as units_assigned
  from app.card_lots l`;

/** A unidade com a organização da atribuição aberta, se existir. */
const UNIT_SELECT = `select u.id, u.serial, u.status, u.notes, u.created_at,
         a.company_id, c.name as company_name
    from app.card_units u
    left join app.card_assignments a on a.unit_id = u.id and a.released_at is null
    left join app.companies c on c.id = a.company_id`;

const UNIT_STATUS_SET = new Set<string>(['stock', 'assigned', 'returned', 'damaged', 'retired']);

export function toLot(row: LotRow): CardLot {
  return {
    id: row.id,
    reference: row.reference,
    supplier: row.supplier,
    chipModel: row.chip_model,
    receivedAt: row.received_at ? row.received_at.toISOString().slice(0, 10) : null,
    notes: row.notes,
    unitsTotal: row.units_total,
    unitsInStock: row.units_in_stock,
    unitsAssigned: row.units_assigned,
    createdAt: row.created_at.toISOString(),
  };
}

export function toUnit(row: UnitRow): CardUnit {
  // Um estado fora do enum lê-se como `stock`: defesa em profundidade, igual ao resto dos conversores.
  const status = (UNIT_STATUS_SET.has(row.status) ? row.status : 'stock') as CardUnitStatus;
  return {
    id: row.id,
    serial: row.serial,
    status,
    notes: row.notes,
    companyId: row.company_id,
    companyName: row.company_name,
    createdAt: row.created_at.toISOString(),
  };
}

/**
 * Inventário de cartões físicos: lotes, unidades e a atribuição a uma organização (T-BE-26, ADR-0035).
 *
 * Tudo aqui exige `inventory.manage`, que só o `platform_admin` tem — é inventário da plataforma, não de
 * nenhum cliente. O que o cliente vê do inventário está no `CardsController`: as suas atribuições e o
 * passaporte dos seus cartões.
 */
@Controller()
export class InventoryController {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  @Get('card-lots')
  async listLots(@Req() req: AuthedRequest): Promise<CardLotList> {
    const user = requirePermission(req, 'inventory.manage');
    const rows = await this.database.withContext(dbContextOf(user), async (db) => {
      const result = await db.query<LotRow>(`${LOT_SELECT} order by l.created_at desc, l.id`);
      return result.rows;
    });
    return { items: rows.map(toLot) };
  }

  @Post('card-lots')
  async createLot(
    @Body(new ZodValidationPipe(cardLotCreateRequestSchema)) body: CardLotCreateRequest,
    @Req() req: AuthedRequest,
  ): Promise<CardLotDetail> {
    const user = requirePermission(req, 'inventory.manage');
    const lot = await this.database.withContext(dbContextOf(user), async (db) => {
      await this.assertReferenceFree(db, body.reference);
      const inserted = await db.query<{ id: string }>(
        `insert into app.card_lots (reference, supplier, chip_model, received_at, notes)
         values ($1, $2, $3, $4::date, $5) returning id`,
        [body.reference, body.supplier, body.chipModel, body.receivedAt ?? null, body.notes ?? null],
      );
      const id = inserted.rows[0]!.id;
      if (body.serials && body.serials.length > 0) await this.insertUnits(db, id, body.serials);
      return this.lotDetailOr404(db, id);
    });
    await this.audit.record({
      action: 'inventory.lot_created',
      actor: auditActorOf(user),
      target: lot.reference,
      metadata: { units: lot.unitsTotal, supplier: lot.supplier },
    });
    return lot;
  }

  @Get('card-lots/:id')
  async getLot(@Param('id') id: string, @Req() req: AuthedRequest): Promise<CardLotDetail> {
    const user = requirePermission(req, 'inventory.manage');
    return this.database.withContext(dbContextOf(user), (db) => this.lotDetailOr404(db, id));
  }

  // Não cria recurso novo: muda um que já existe, logo 200 e não 201 (a mesma convenção das ações do cartão).
  @HttpCode(200)
  @Post('card-lots/:id/units')
  async addUnits(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(cardUnitsAddRequestSchema)) body: CardUnitsAddRequest,
    @Req() req: AuthedRequest,
  ): Promise<CardLotDetail> {
    const user = requirePermission(req, 'inventory.manage');
    const lot = await this.database.withContext(dbContextOf(user), async (db) => {
      await this.lotDetailOr404(db, id);
      await this.insertUnits(db, id, body.serials);
      return this.lotDetailOr404(db, id);
    });
    await this.audit.record({
      action: 'inventory.units_added',
      actor: auditActorOf(user),
      target: lot.reference,
      metadata: { added: body.serials.length, total: lot.unitsTotal },
    });
    return lot;
  }

  /**
   * Atribui uma unidade física a uma organização: é o registo da venda. A unidade fica `assigned` e a
   * organização passa a vê-la nas suas atribuições, para a ligar a um cartão seu quando quiser.
   */
  // Não cria recurso novo: muda um que já existe, logo 200 e não 201 (a mesma convenção das ações do cartão).
  @HttpCode(200)
  @Post('card-units/:id/assign')
  async assign(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(cardUnitAssignRequestSchema)) body: CardUnitAssignRequest,
    @Req() req: AuthedRequest,
  ): Promise<CardUnit> {
    const user = requirePermission(req, 'inventory.manage');
    const { unit, companyName } = await this.database.withContext(dbContextOf(user), async (db) => {
      const current = await this.unitOr404(db, id);
      // A organização tem de existir: sem isto, a chave estrangeira devolvia 500 em vez de 404.
      const company = await db.query<{ name: string }>('select name from app.companies where id = $1', [body.companyId]);
      const name = company.rows[0]?.name;
      if (name === undefined) throw new NotFoundException({ error: { code: 'not_found' } });
      // Só se vende o que está no armazém: uma unidade atribuída, danificada ou abatida não se revende sem
      // passar primeiro pelo `release`, que é o que deixa rasto de que voltou.
      if (current.status !== 'stock' && current.status !== 'returned') {
        throw new ConflictException({ error: { code: 'unit_not_available' } });
      }
      // O número de série e a referência do lote ficam gravados na atribuição: é o que o cliente pode ver do
      // inventário, sem um segundo caminho de autorização às tabelas da plataforma (ADR-0035).
      // O índice único parcial é que garante a atribuição única; este insert falha se já houver uma aberta.
      await db.query(
        `insert into app.card_assignments (unit_id, company_id, serial, lot_reference, note)
         select u.id, $2, u.serial, l.reference, $3
           from app.card_units u join app.card_lots l on l.id = u.lot_id
          where u.id = $1`,
        [id, body.companyId, body.note ?? null],
      );
      await db.query(`update app.card_units set status = 'assigned' where id = $1`, [id]);
      return { unit: await this.unitOr404(db, id), companyName: name };
    });
    await this.audit.record({
      action: 'inventory.unit_assigned',
      actor: { ...auditActorOf(user), companyId: body.companyId },
      target: unit.serial,
      metadata: { company: companyName },
    });
    return unit;
  }

  /** Fecha a atribuição aberta: a unidade volta ao armazém, ou sai de serviço. */
  // Não cria recurso novo: muda um que já existe, logo 200 e não 201 (a mesma convenção das ações do cartão).
  @HttpCode(200)
  @Post('card-units/:id/release')
  async release(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(cardUnitReleaseRequestSchema)) body: CardUnitReleaseRequest,
    @Req() req: AuthedRequest,
  ): Promise<CardUnit> {
    const user = requirePermission(req, 'inventory.manage');
    const { unit, companyId } = await this.database.withContext(dbContextOf(user), async (db) => {
      await this.unitOr404(db, id);
      const closed = await db.query<{ company_id: string }>(
        `update app.card_assignments set released_at = now(), note = coalesce($2, note)
          where unit_id = $1 and released_at is null returning company_id`,
        [id, body.note ?? null],
      );
      if (closed.rows.length === 0) throw new ConflictException({ error: { code: 'unit_not_assigned' } });
      await db.query('update app.card_units set status = $2 where id = $1', [id, body.status]);
      return { unit: await this.unitOr404(db, id), companyId: closed.rows[0]!.company_id };
    });
    await this.audit.record({
      action: 'inventory.unit_released',
      actor: { ...auditActorOf(user), companyId },
      target: unit.serial,
      metadata: { status: body.status },
    });
    return unit;
  }

  /** Recusa cedo uma referência repetida, para devolver 409 em vez de deixar rebentar a constraint. */
  private async assertReferenceFree(db: Queryable, reference: string): Promise<void> {
    const existing = await db.query('select 1 from app.card_lots where reference = $1', [reference]);
    if (existing.rows.length > 0) throw new ConflictException({ error: { code: 'lot_reference_taken' } });
  }

  /**
   * Regista as séries do lote. Repetidas dentro do mesmo lote são ignoradas (`on conflict do nothing`), em
   * vez de fazerem falhar o lote inteiro: colar uma lista duas vezes é mais provável do que querer duplicar.
   */
  private async insertUnits(db: Queryable, lotId: string, serials: readonly string[]): Promise<void> {
    await db.query(
      `insert into app.card_units (lot_id, serial)
       select $1, unnest($2::text[]) on conflict (lot_id, serial) do nothing`,
      [lotId, [...serials]],
    );
  }

  private async lotDetailOr404(db: Queryable, id: string): Promise<CardLotDetail> {
    const result = await db.query<LotRow>(`${LOT_SELECT} where l.id = $1`, [id]);
    const row = result.rows[0];
    if (!row) throw new NotFoundException({ error: { code: 'not_found' } });
    const units = await db.query<UnitRow>(`${UNIT_SELECT} where u.lot_id = $1 order by u.serial`, [id]);
    return { ...toLot(row), units: units.rows.map(toUnit) };
  }

  private async unitOr404(db: Queryable, id: string): Promise<CardUnit> {
    const result = await db.query<UnitRow>(`${UNIT_SELECT} where u.id = $1`, [id]);
    const row = result.rows[0];
    if (!row) throw new NotFoundException({ error: { code: 'not_found' } });
    return toUnit(row);
  }
}

/**
 * O que a **organização** vê do inventário: as unidades físicas que lhe foram atribuídas (T-BE-26).
 *
 * Fica num controlador próprio, e não no `InventoryController`, porque a permissão é outra: aqui é
 * `cards.view` do cliente, ali é `inventory.manage` do operador. Misturar os dois no mesmo controlador era
 * convidar a que uma rota nova nascesse com a permissão errada.
 */
@Controller('card-assignments')
export class CardAssignmentsController {
  constructor(@Inject(DatabaseService) private readonly database: DatabaseService) {}

  @Get()
  async list(@Req() req: AuthedRequest): Promise<CardAssignmentList> {
    const user = requirePermission(req, 'cards.view');
    const companyId = requireCompany(user);
    return this.database.withContext(dbContextOf(user), async (db) => {
      const result = await db.query<AssignmentRow>(
        `${ASSIGNMENT_SELECT} where a.company_id = $1 order by a.released_at nulls first, a.assigned_at desc, a.id`,
        [companyId],
      );
      return { items: result.rows.map(toAssignment) };
    });
  }
}

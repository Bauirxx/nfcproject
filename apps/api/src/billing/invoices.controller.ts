import { randomBytes } from 'node:crypto';
import {
  Body,
  ConflictException,
  Controller,
  Get,
  Header,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import {
  invoiceCreateRequestSchema,
  invoiceListQuerySchema,
  paymentCreateRequestSchema,
  type Invoice,
  type InvoiceCreateRequest,
  type InvoicePage,
  type Payment,
  type PaymentCreateRequest,
} from '@nfc-business/shared/schemas';
import type { InvoiceStatus, PaymentMethod } from '@nfc-business/shared/constants';
import type { z } from 'zod';
import { buildInvoicePdf } from './invoice-pdf';
import { AuditService } from '../audit/audit.service';
import { auditActorOf, dbContextOf, requirePermission } from '../common/access';
import type { AuthedRequest } from '../common/auth.guard';
import type { SessionUser } from '../common/session-user';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { DatabaseService, type Queryable } from '../database/database.service';

type InvoiceListQuery = z.output<typeof invoiceListQuerySchema>;

export interface InvoiceRow {
  id: string;
  reference: string;
  company_id: string;
  company_name: string | null;
  description: string;
  amount_cents: string | number;
  currency: string;
  status: InvoiceStatus;
  due_date: Date | null;
  issued_at: Date;
  paid_at: Date | null;
  note: string | null;
}

export interface PaymentRow {
  id: string;
  invoice_id: string;
  method: PaymentMethod;
  reference: string | null;
  amount_cents: string | number;
  paid_at: Date;
  note: string | null;
}

const INVOICE_SELECT = `select i.id, i.reference, i.company_id, c.name as company_name, i.description,
  i.amount_cents, i.currency, i.status, i.due_date, i.issued_at, i.paid_at, i.note
  from app.invoices i left join app.companies c on c.id = i.company_id`;

const PAYMENT_SELECT = `select p.id, p.invoice_id, p.method, p.reference, p.amount_cents, p.paid_at, p.note
  from app.payments p`;

/** `bigint` chega do driver como texto: converter aqui, num sítio só, e nunca com `parseFloat`. */
export function cents(value: string | number): number {
  return typeof value === 'number' ? value : Number.parseInt(value, 10);
}

export function toPayment(row: PaymentRow): Payment {
  return {
    id: row.id,
    invoiceId: row.invoice_id,
    method: row.method,
    reference: row.reference,
    amountCents: cents(row.amount_cents),
    paidAt: row.paid_at.toISOString(),
    note: row.note,
  };
}

export function toInvoice(row: InvoiceRow, payments: Payment[], forPlatform: boolean): Invoice {
  return {
    id: row.id,
    reference: row.reference,
    companyId: row.company_id,
    companyName: forPlatform ? row.company_name : null,
    description: row.description,
    amountCents: cents(row.amount_cents),
    currency: row.currency,
    status: row.status,
    // `date` chega como `Date` em UTC; só a parte civil interessa numa data de vencimento.
    dueDate: row.due_date ? row.due_date.toISOString().slice(0, 10) : null,
    issuedAt: row.issued_at.toISOString(),
    paidAt: row.paid_at ? row.paid_at.toISOString() : null,
    note: row.note,
    paidCents: payments.reduce((total, payment) => total + payment.amountCents, 0),
    payments,
  };
}

/** Referência visível: ano e seis caracteres aleatórios. Nunca sequencial — não revela quantos clientes há. */
export function newInvoiceReference(now = new Date()): string {
  return `FT-${now.getUTCFullYear()}-${randomBytes(3).toString('hex').toUpperCase()}`;
}

const notFound = () => new NotFoundException({ error: { code: 'not_found' } });

/**
 * Faturação e pagamentos (T-BE-32, ADR-0040).
 *
 * **Não há integração com M-Pesa nem e-Mola**, e isso é a decisão e não uma omissão: nenhum dos dois tem API
 * pública documentada que se possa assumir sem contrato. O que existe aqui é o registo do que foi faturado e
 * do que foi pago, com o método e a referência da transação. Quando houver contrato, um adaptador cria o
 * mesmo registo automaticamente e nada disto muda.
 *
 * Emitir, cancelar e registar pagamentos é do operador (`billing.manage`). **O cliente lê as suas faturas**
 * (`billing.view`): quem não vê o que lhe é faturado não pode contestar nada.
 */
@Controller('invoices')
export class InvoicesController {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  @Get()
  async list(
    @Query(new ZodValidationPipe(invoiceListQuerySchema)) query: InvoiceListQuery,
    @Req() req: AuthedRequest,
  ): Promise<InvoicePage> {
    const user = requirePermission(req, 'billing.view');
    const forPlatform = user.role === 'platform_admin';
    const offset = (query.page - 1) * query.pageSize;
    return this.database.withContext(dbContextOf(user), async (db) => {
      // O filtro por organização é só do operador: a um cliente, a RLS já limita as linhas às suas, e aceitar
      // o `companyId` do pedido daria a ilusão de que ele escolhe.
      const companyFilter = forPlatform ? (query.companyId ?? null) : null;
      const where = `where ($1::text is null or i.company_id = $1) and ($2::text is null or i.status = $2)`;
      const params = [companyFilter, query.status ?? null];
      const total = await db.query<{ n: number }>(
        `select count(*)::int as n from app.invoices i ${where}`,
        params,
      );
      const rows = await db.query<InvoiceRow>(
        `${INVOICE_SELECT} ${where} order by i.issued_at desc, i.id limit $3 offset $4`,
        [...params, query.pageSize, offset],
      );
      const items = await Promise.all(
        rows.rows.map(async (row) => toInvoice(row, await this.paymentsOf(db, row.id), forPlatform)),
      );
      return { items, page: query.page, pageSize: query.pageSize, total: total.rows[0]?.n ?? 0 };
    });
  }

  @Post()
  async create(
    @Body(new ZodValidationPipe(invoiceCreateRequestSchema)) body: InvoiceCreateRequest,
    @Req() req: AuthedRequest,
  ): Promise<Invoice> {
    const user = requirePermission(req, 'billing.manage');
    const invoice = await this.database.withContext(dbContextOf(user), async (db) => {
      const company = await db.query('select 1 from app.companies where id = $1', [body.companyId]);
      if (company.rows.length === 0) throw notFound();
      const inserted = await db.query<{ id: string }>(
        `insert into app.invoices (company_id, reference, description, amount_cents, due_date, note, created_by)
         values ($1, $2, $3, $4, $5, nullif($6, ''), $7::uuid) returning id`,
        [
          body.companyId,
          newInvoiceReference(),
          body.description,
          body.amountCents,
          body.dueDate ?? null,
          body.note ?? '',
          user.id,
        ],
      );
      return this.invoiceOr404(db, inserted.rows[0]!.id, user);
    });
    await this.audit.record({
      action: 'invoice.issued',
      actor: { ...auditActorOf(user), companyId: invoice.companyId },
      target: invoice.reference,
      metadata: { amountCents: invoice.amountCents },
    });
    return invoice;
  }

  @Get(':id')
  async get(@Param('id') id: string, @Req() req: AuthedRequest): Promise<Invoice> {
    const user = requirePermission(req, 'billing.view');
    return this.database.withContext(dbContextOf(user), (db) => this.invoiceOr404(db, id, user));
  }

  /**
   * O documento em PDF, gerado no servidor (T-BE-38; ADR-0042).
   *
   * A autorização é a mesma de ver a fatura — `billing.view` e a RLS a limitar as linhas —, e por isso um
   * cliente descarrega as suas e nunca as de outro: o PDF sai do que a consulta devolveu, não de parâmetros
   * do pedido. O nome do destinatário é lido aqui e não de `invoice.companyName`, que só vem preenchido
   * para o operador: o cliente também tem direito a ver o seu nome no seu documento.
   */
  @Get(':id/pdf')
  @Header('Content-Type', 'application/pdf')
  @Header('Cache-Control', 'no-store')
  async pdf(@Param('id') id: string, @Req() req: AuthedRequest, @Res() res: Response): Promise<void> {
    const user = requirePermission(req, 'billing.view');
    const { invoice, recipient } = await this.database.withContext(dbContextOf(user), async (db) => {
      const found = await this.invoiceOr404(db, id, user);
      const company = await db.query<{ name: string; contact_email: string }>(
        'select name, contact_email from app.companies where id = $1',
        [found.companyId],
      );
      const row = company.rows[0];
      return {
        invoice: found,
        recipient: { name: row?.name ?? found.companyName ?? 'Cliente', email: row?.contact_email ?? '' },
      };
    });
    const pdf = await buildInvoicePdf(invoice, recipient);
    // O nome do ficheiro vem da referência, que a aplicação gera e cujo formato é fechado — não há aqui um
    // campo escrito pelo utilizador a entrar num cabeçalho HTTP.
    res.setHeader('Content-Disposition', `attachment; filename="aviso-${invoice.reference}.pdf"`);
    res.setHeader('Content-Length', String(pdf.length));
    res.end(pdf);
  }

  /**
   * Regista um pagamento confirmado. Quando a soma dos pagamentos cobre o total, a fatura passa a `paid` —
   * calculado a partir dos pagamentos e não marcado à mão, para o estado não poder divergir do que está lá.
   */
  @Post(':id/payments')
  @HttpCode(200)
  async pay(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(paymentCreateRequestSchema)) body: PaymentCreateRequest,
    @Req() req: AuthedRequest,
  ): Promise<Invoice> {
    const user = requirePermission(req, 'billing.manage');
    const invoice = await this.database.withContext(dbContextOf(user), async (db) => {
      const current = await this.invoiceOr404(db, id, user);
      if (current.status === 'cancelled') throw new ConflictException({ error: { code: 'invoice_cancelled' } });
      await db.query(
        `insert into app.payments (invoice_id, company_id, method, reference, amount_cents, note, created_by)
         values ($1, $2, $3, nullif($4, ''), $5, nullif($6, ''), $7::uuid)`,
        [id, current.companyId, body.method, body.reference ?? '', body.amountCents, body.note ?? '', user.id],
      );
      // O estado vem da soma, não de um campo escrito à parte.
      await db.query(
        `update app.invoices i
            set status = case when (select coalesce(sum(p.amount_cents), 0) from app.payments p
                                     where p.invoice_id = i.id) >= i.amount_cents then 'paid' else i.status end,
                paid_at = case when (select coalesce(sum(p.amount_cents), 0) from app.payments p
                                      where p.invoice_id = i.id) >= i.amount_cents then coalesce(i.paid_at, now())
                               else i.paid_at end
          where i.id = $1`,
        [id],
      );
      return this.invoiceOr404(db, id, user);
    });
    await this.audit.record({
      action: 'payment.recorded',
      actor: { ...auditActorOf(user), companyId: invoice.companyId },
      target: invoice.reference,
      metadata: { method: body.method, amountCents: body.amountCents, reference: body.reference ?? '' },
    });
    return invoice;
  }

  /** Cancela a fatura. Uma fatura com pagamentos registados não se cancela: estorna-se, e isso é outro assunto. */
  @Post(':id/cancel')
  @HttpCode(200)
  async cancel(@Param('id') id: string, @Req() req: AuthedRequest): Promise<Invoice> {
    const user = requirePermission(req, 'billing.manage');
    const invoice = await this.database.withContext(dbContextOf(user), async (db) => {
      const current = await this.invoiceOr404(db, id, user);
      if (current.payments.length > 0) throw new ConflictException({ error: { code: 'invoice_has_payments' } });
      await db.query("update app.invoices set status = 'cancelled' where id = $1", [id]);
      return this.invoiceOr404(db, id, user);
    });
    await this.audit.record({
      action: 'invoice.cancelled',
      actor: { ...auditActorOf(user), companyId: invoice.companyId },
      target: invoice.reference,
    });
    return invoice;
  }

  private async paymentsOf(db: Queryable, invoiceId: string): Promise<Payment[]> {
    const result = await db.query<PaymentRow>(`${PAYMENT_SELECT} where p.invoice_id = $1 order by p.paid_at`, [
      invoiceId,
    ]);
    return result.rows.map(toPayment);
  }

  private async invoiceOr404(db: Queryable, id: string, user: SessionUser): Promise<Invoice> {
    const result = await db.query<InvoiceRow>(`${INVOICE_SELECT} where i.id = $1`, [id]);
    const row = result.rows[0];
    if (!row) throw notFound();
    return toInvoice(row, await this.paymentsOf(db, id), user.role === 'platform_admin');
  }
}

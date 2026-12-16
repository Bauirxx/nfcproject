// Faturação e pagamentos (T-BE-32, ADR-0040). Mesmas regras do backend: o cliente lê as suas faturas, e
// emitir, cancelar e registar pagamentos é só do operador da plataforma.
import type { HttpHandler } from 'msw';
import {
  invoiceCreateRequestSchema,
  invoiceListQuerySchema,
  paymentCreateRequestSchema,
  type Invoice,
  type Payment,
} from '@nfc-business/shared/schemas';
import { nextId, type DbInvoice, type DbPayment, type DbUser, type MockDb } from '../db';
import { isoNow, recordAudit } from '../domain';
import { fail, json, paginate, readBody, readQuery, requirePermission, route } from './http';

function toPayment(payment: DbPayment): Payment {
  return {
    id: payment.id,
    invoiceId: payment.invoiceId,
    method: payment.method,
    reference: payment.reference,
    amountCents: payment.amountCents,
    paidAt: payment.paidAt,
    note: payment.note,
  };
}

export function toInvoice(db: MockDb, invoice: DbInvoice, forPlatform: boolean): Invoice {
  const payments = db.payments.filter((payment) => payment.invoiceId === invoice.id).map(toPayment);
  const company = db.companies.find((candidate) => candidate.id === invoice.companyId);
  return {
    id: invoice.id,
    reference: invoice.reference,
    companyId: invoice.companyId,
    companyName: forPlatform ? (company?.name ?? null) : null,
    description: invoice.description,
    amountCents: invoice.amountCents,
    currency: invoice.currency,
    status: invoice.status,
    dueDate: invoice.dueDate,
    issuedAt: invoice.issuedAt,
    paidAt: invoice.paidAt,
    note: invoice.note,
    paidCents: payments.reduce((total, payment) => total + payment.amountCents, 0),
    payments,
  };
}

/** Como no backend: ano e seis caracteres aleatórios, nunca sequencial. */
function newInvoiceReference(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(3));
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  return `FT-${new Date().getUTCFullYear()}-${hex.toUpperCase()}`;
}

function visibleTo(actor: DbUser, invoice: DbInvoice): boolean {
  return actor.role === 'platform_admin' || invoice.companyId === actor.companyId;
}

/** Recalcula o estado a partir da soma dos pagamentos, como o backend faz no `update`. */
function reconcile(db: MockDb, invoice: DbInvoice): void {
  const pago = db.payments
    .filter((payment) => payment.invoiceId === invoice.id)
    .reduce((total, payment) => total + payment.amountCents, 0);
  if (pago >= invoice.amountCents && invoice.status !== 'cancelled') {
    invoice.status = 'paid';
    invoice.paidAt = invoice.paidAt ?? isoNow();
  }
}

export const billingHandlers: HttpHandler[] = [
  route('get', '/api/invoices', ({ db, url }) => {
    const actor = requirePermission(db, 'billing.view');
    const forPlatform = actor.role === 'platform_admin';
    const query = readQuery(url, invoiceListQuerySchema);
    const invoices = db.invoices
      .filter((invoice) => visibleTo(actor, invoice))
      .filter((invoice) => !forPlatform || query.companyId === undefined || invoice.companyId === query.companyId)
      .filter((invoice) => query.status === undefined || invoice.status === query.status)
      .sort((a, b) => b.issuedAt.localeCompare(a.issuedAt))
      .map((invoice) => toInvoice(db, invoice, forPlatform));
    return json(paginate(invoices, query.page, query.pageSize));
  }),

  route('post', '/api/invoices', async ({ db, request }) => {
    const actor = requirePermission(db, 'billing.manage');
    const body = await readBody(request, invoiceCreateRequestSchema);
    const company = db.companies.find((candidate) => candidate.id === body.companyId);
    if (!company) fail(404, 'not_found');
    const invoice: DbInvoice = {
      id: nextId('inv'),
      companyId: company.id,
      reference: newInvoiceReference(),
      description: body.description,
      amountCents: body.amountCents,
      currency: 'MZN',
      status: 'issued',
      dueDate: body.dueDate ?? null,
      issuedAt: isoNow(),
      paidAt: null,
      note: body.note ?? null,
    };
    db.invoices.push(invoice);
    recordAudit(db, actor, 'invoice.issued', invoice.reference);
    return json(toInvoice(db, invoice, true), 201);
  }),

  route('get', '/api/invoices/:id', ({ db, param }) => {
    const actor = requirePermission(db, 'billing.view');
    const invoice = db.invoices.find((candidate) => candidate.id === param('id') && visibleTo(actor, candidate));
    if (!invoice) fail(404, 'not_found');
    return json(toInvoice(db, invoice, actor.role === 'platform_admin'));
  }),

  route('post', '/api/invoices/:id/payments', async ({ db, request, param }) => {
    const actor = requirePermission(db, 'billing.manage');
    const invoice = db.invoices.find((candidate) => candidate.id === param('id'));
    if (!invoice) fail(404, 'not_found');
    if (invoice.status === 'cancelled') fail(409, 'invoice_cancelled');
    const body = await readBody(request, paymentCreateRequestSchema);
    db.payments.push({
      id: nextId('pay'),
      invoiceId: invoice.id,
      companyId: invoice.companyId,
      method: body.method,
      reference: body.reference ?? null,
      amountCents: body.amountCents,
      paidAt: isoNow(),
      note: body.note ?? null,
    });
    reconcile(db, invoice);
    recordAudit(db, actor, 'payment.recorded', invoice.reference);
    return json(toInvoice(db, invoice, true));
  }),

  route('post', '/api/invoices/:id/cancel', ({ db, param }) => {
    const actor = requirePermission(db, 'billing.manage');
    const invoice = db.invoices.find((candidate) => candidate.id === param('id'));
    if (!invoice) fail(404, 'not_found');
    if (db.payments.some((payment) => payment.invoiceId === invoice.id)) fail(409, 'invoice_has_payments');
    invoice.status = 'cancelled';
    recordAudit(db, actor, 'invoice.cancelled', invoice.reference);
    return json(toInvoice(db, invoice, true));
  }),
];

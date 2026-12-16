// Faturação e pagamentos (T-BE-32, ADR-0040).
//
// Dinheiro em **centavos inteiros**, do contrato à base de dados. Nunca em vírgula flutuante, e nunca
// formatado no contrato: quem mostra decide como mostrar, quem calcula soma inteiros.
import { z } from 'zod';
import { INVOICE_STATUSES, PAYMENT_METHODS } from '../constants';
import { isSingleLineText } from '../validators';
import { dateSchema, dateTimeSchema, idSchema, paginatedSchema, paginationQuerySchema, type Paginated } from './common';

export const invoiceStatusSchema = z.enum(INVOICE_STATUSES);
export const paymentMethodSchema = z.enum(PAYMENT_METHODS);

/** Até 100 000 000 centavos (1 000 000 MZN): um valor acima disto é um erro de quem escreveu, não uma fatura. */
export const amountCentsSchema = z.coerce.number().int('invalid_amount').min(1, 'too_small').max(100_000_000, 'too_big');

const shortText = (max: number) => z.string().trim().max(max, 'too_long').refine(isSingleLineText, 'invalid_text');

export const paymentSchema = z.object({
  id: idSchema,
  invoiceId: idSchema,
  method: paymentMethodSchema,
  reference: z.string().nullable(),
  amountCents: z.number().int(),
  paidAt: dateTimeSchema,
  note: z.string().nullable(),
});
export type Payment = z.infer<typeof paymentSchema>;

export const invoiceSchema = z.object({
  id: idSchema,
  reference: z.string(),
  companyId: idSchema,
  /** Só vem preenchido para o operador da plataforma. */
  companyName: z.string().nullable(),
  description: z.string(),
  amountCents: z.number().int(),
  currency: z.string(),
  status: invoiceStatusSchema,
  dueDate: dateSchema.nullable(),
  issuedAt: dateTimeSchema,
  paidAt: dateTimeSchema.nullable(),
  note: z.string().nullable(),
  /** Soma dos pagamentos registados. O que falta é `amountCents - paidCents`. */
  paidCents: z.number().int(),
  payments: z.array(paymentSchema),
});
export type Invoice = z.infer<typeof invoiceSchema>;

export const invoicePageSchema = paginatedSchema(invoiceSchema);
export type InvoicePage = Paginated<Invoice>;

export const invoiceListQuerySchema = paginationQuerySchema.extend({
  status: invoiceStatusSchema.optional(),
  /** Só para o operador da plataforma; ignorado nos pedidos de um cliente, que só vê os seus. */
  companyId: idSchema.optional(),
});
export type InvoiceListQuery = z.input<typeof invoiceListQuerySchema>;

export const invoiceCreateRequestSchema = z.object({
  companyId: idSchema,
  description: shortText(200).min(3, 'too_short'),
  amountCents: amountCentsSchema,
  dueDate: dateSchema.optional(),
  note: shortText(300).optional(),
});
export type InvoiceCreateRequest = z.infer<typeof invoiceCreateRequestSchema>;

export const paymentCreateRequestSchema = z.object({
  method: paymentMethodSchema,
  amountCents: amountCentsSchema,
  /** Referência da transação no fornecedor — o código do SMS do M-Pesa, por exemplo. */
  reference: shortText(60).optional(),
  note: shortText(300).optional(),
});
export type PaymentCreateRequest = z.infer<typeof paymentCreateRequestSchema>;

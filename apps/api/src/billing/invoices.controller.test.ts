// Conversores da faturação (T-BE-32, ADR-0040). O que se fixa aqui é o que sai da base de dados para o
// contrato: centavos inteiros vindos de um `bigint` que o driver entrega como texto, a data de vencimento
// como data civil, o estado derivado dos pagamentos e nada de colunas internas.
import { describe, expect, it } from 'vitest';
import {
  cents,
  newInvoiceReference,
  toInvoice,
  toPayment,
  type InvoiceRow,
  type PaymentRow,
} from './invoices.controller';

const invoiceRow: InvoiceRow = {
  id: 'inv_1',
  reference: 'FT-2026-AB12CD',
  company_id: 'co_1',
  company_name: 'Acme',
  description: 'Mensalidade de dezembro',
  // O driver entrega `bigint` como texto: é a forma real da linha, e é essa que o conversor tem de aguentar.
  amount_cents: '150000',
  currency: 'MZN',
  status: 'issued',
  due_date: new Date('2027-01-15T00:00:00.000Z'),
  issued_at: new Date('2026-12-16T08:00:00.000Z'),
  paid_at: null,
  note: null,
};

const paymentRow: PaymentRow = {
  id: 'pay_1',
  invoice_id: 'inv_1',
  method: 'mpesa',
  reference: 'PP261216.1030.A12345',
  amount_cents: '50000',
  paid_at: new Date('2026-12-16T10:30:00.000Z'),
  note: null,
};

describe('cents', () => {
  it('lê o `bigint` que o driver entrega como texto, sem passar por vírgula flutuante', () => {
    expect(cents('150000')).toBe(150_000);
    expect(cents(150_000)).toBe(150_000);
  });

  it('aguenta um valor acima do que cabe num inteiro de 32 bits', () => {
    expect(cents('9999999999')).toBe(9_999_999_999);
  });
});

describe('toPayment', () => {
  it('devolve o método, o valor e a referência da transação', () => {
    expect(toPayment(paymentRow)).toMatchObject({
      method: 'mpesa',
      amountCents: 50_000,
      reference: 'PP261216.1030.A12345',
    });
  });

  it('não devolve colunas internas do registo', () => {
    expect(Object.keys(toPayment(paymentRow)).sort()).toEqual(
      ['amountCents', 'id', 'invoiceId', 'method', 'note', 'paidAt', 'reference'].sort(),
    );
  });
});

describe('toInvoice', () => {
  it('soma os pagamentos: o que falta é o total menos o somado', () => {
    const invoice = toInvoice(invoiceRow, [toPayment(paymentRow)], true);
    expect(invoice.amountCents).toBe(150_000);
    expect(invoice.paidCents).toBe(50_000);
  });

  it('uma fatura sem pagamentos tem zero pago, e não `null`', () => {
    expect(toInvoice(invoiceRow, [], true).paidCents).toBe(0);
  });

  it('devolve o vencimento como data civil, sem hora nem fuso', () => {
    expect(toInvoice(invoiceRow, [], true).dueDate).toBe('2027-01-15');
  });

  it('uma fatura sem vencimento não inventa nenhum', () => {
    expect(toInvoice({ ...invoiceRow, due_date: null }, [], true).dueDate).toBeNull();
  });

  it('o nome do cliente só vai para o operador da plataforma', () => {
    expect(toInvoice(invoiceRow, [], true).companyName).toBe('Acme');
    // Ao próprio cliente o nome não acrescenta nada — e assim a resposta é a mesma, veja-a quem a vir.
    expect(toInvoice(invoiceRow, [], false).companyName).toBeNull();
  });

  it('não devolve colunas internas do registo', () => {
    expect(Object.keys(toInvoice(invoiceRow, [], true)).sort()).toEqual(
      [
        'amountCents',
        'companyId',
        'companyName',
        'currency',
        'description',
        'dueDate',
        'id',
        'issuedAt',
        'note',
        'paidAt',
        'paidCents',
        'payments',
        'reference',
        'status',
      ].sort(),
    );
  });
});

describe('newInvoiceReference', () => {
  it('traz o ano e seis caracteres hexadecimais em maiúsculas', () => {
    expect(newInvoiceReference(new Date('2026-12-16T00:00:00.000Z'))).toMatch(/^FT-2026-[0-9A-F]{6}$/);
  });

  it('não é sequencial: duas referências seguidas não se adivinham uma da outra', () => {
    const muitas = new Set(Array.from({ length: 50 }, () => newInvoiceReference()));
    expect(muitas.size).toBeGreaterThan(40);
  });
});

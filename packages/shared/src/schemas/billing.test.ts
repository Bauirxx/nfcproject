// Contrato da faturação (T-BE-32, ADR-0040). O que se fixa aqui é que o dinheiro é um inteiro em centavos e
// que o cliente não escreve nem o estado nem a referência da sua própria fatura.
import { describe, expect, it } from 'vitest';
import {
  amountCentsSchema,
  invoiceCreateRequestSchema,
  invoiceListQuerySchema,
  paymentCreateRequestSchema,
} from './billing';

describe('amountCentsSchema', () => {
  it('aceita um inteiro de centavos', () => {
    expect(amountCentsSchema.parse(150_050)).toBe(150_050);
  });

  it('recusa zero, valores negativos e centavos fracionados', () => {
    expect(amountCentsSchema.safeParse(0).success).toBe(false);
    expect(amountCentsSchema.safeParse(-100).success).toBe(false);
    expect(amountCentsSchema.safeParse(10.5).success).toBe(false);
  });

  it('recusa um valor absurdo: acima de um milhão de meticais é erro de quem escreveu', () => {
    expect(amountCentsSchema.safeParse(100_000_000).success).toBe(true);
    expect(amountCentsSchema.safeParse(100_000_001).success).toBe(false);
  });
});

describe('invoiceCreateRequestSchema', () => {
  const base = { companyId: 'co_1', description: 'Mensalidade de dezembro', amountCents: 150_000 };

  it('aceita o essencial: cliente, descrição e valor', () => {
    expect(invoiceCreateRequestSchema.safeParse(base).success).toBe(true);
  });

  it('exige uma descrição com conteúdo', () => {
    expect(invoiceCreateRequestSchema.safeParse({ ...base, description: 'a' }).success).toBe(false);
    expect(invoiceCreateRequestSchema.safeParse({ ...base, description: 'a'.repeat(201) }).success).toBe(false);
  });

  it('recusa uma descrição com quebras de linha', () => {
    expect(invoiceCreateRequestSchema.safeParse({ ...base, description: 'Mensalidade\nde dezembro' }).success).toBe(
      false,
    );
  });

  it('aceita o vencimento como data civil e recusa uma data com hora', () => {
    expect(invoiceCreateRequestSchema.safeParse({ ...base, dueDate: '2027-01-15' }).success).toBe(true);
    expect(invoiceCreateRequestSchema.safeParse({ ...base, dueDate: '2027-01-15T10:00:00Z' }).success).toBe(false);
  });

  it('não aceita o estado, a referência nem a data de pagamento vindos do pedido', () => {
    const result = invoiceCreateRequestSchema.safeParse({
      ...base,
      status: 'paid',
      reference: 'FT-2026-AAAAAA',
      paidAt: '2026-12-16T10:00:00.000Z',
    });
    expect(result.success).toBe(true);
    expect(Object.keys(result.data!).sort()).toEqual(['amountCents', 'companyId', 'description']);
  });
});

describe('paymentCreateRequestSchema', () => {
  it('aceita os métodos locais e recusa qualquer outro', () => {
    for (const method of ['mpesa', 'emola', 'transfer', 'cash']) {
      expect(paymentCreateRequestSchema.safeParse({ method, amountCents: 1000 }).success).toBe(true);
    }
    expect(paymentCreateRequestSchema.safeParse({ method: 'bitcoin', amountCents: 1000 }).success).toBe(false);
  });

  it('aceita a referência da transação até 60 caracteres', () => {
    expect(paymentCreateRequestSchema.safeParse({ method: 'mpesa', amountCents: 1000, reference: 'PP26121' }).success).toBe(
      true,
    );
    expect(
      paymentCreateRequestSchema.safeParse({ method: 'mpesa', amountCents: 1000, reference: 'a'.repeat(61) }).success,
    ).toBe(false);
  });

  it('não aceita a fatura no corpo: ela vem do caminho do pedido', () => {
    const result = paymentCreateRequestSchema.safeParse({ method: 'mpesa', amountCents: 1000, invoiceId: 'inv_outra' });
    expect(result.success).toBe(true);
    expect(Object.keys(result.data!).sort()).toEqual(['amountCents', 'method']);
  });
});

describe('invoiceListQuerySchema', () => {
  it('aceita filtrar por estado e por cliente', () => {
    expect(invoiceListQuerySchema.safeParse({ status: 'issued', companyId: 'co_1' }).success).toBe(true);
  });

  it('recusa um estado fora da lista fechada', () => {
    expect(invoiceListQuerySchema.safeParse({ status: 'em-atraso' }).success).toBe(false);
  });
});

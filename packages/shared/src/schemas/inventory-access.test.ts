// Contrato do inventário (T-BE-26) e do acesso delegado (T-BE-27). O que se fixa aqui são os limites que
// ambos os lados aplicam: o frontend para avisar, o backend para recusar.
import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import {
  accessGrantCreateRequestSchema,
  cardLotCreateRequestSchema,
  cardPassportSchema,
  cardUnitLinkRequestSchema,
  cardUnitReleaseRequestSchema,
  cardUnitsAddRequestSchema,
  grantReasonSchema,
  serialSchema,
} from './index';

function issueCodes(schema: z.ZodType, value: unknown): string[] {
  const result = schema.safeParse(value);
  return result.success ? [] : result.error.issues.map((issue) => issue.message);
}

const lot = { reference: 'L-2026-001', supplier: 'Chips Lda', chipModel: 'NTAG215' };

describe('schemas do inventário', () => {
  it('aceita um lote mínimo e corta espaços à volta', () => {
    const parsed = cardLotCreateRequestSchema.parse({ ...lot, reference: '  L-2026-001  ' });
    expect(parsed.reference).toBe('L-2026-001');
    expect(parsed.serials).toBeUndefined();
  });

  it('a referência do lote é texto de uma linha, nem vazia nem gigante', () => {
    expect(issueCodes(cardLotCreateRequestSchema, { ...lot, reference: 'L' })).toContain('too_short');
    expect(issueCodes(cardLotCreateRequestSchema, { ...lot, reference: 'L'.repeat(41) })).toContain('too_long');
    expect(issueCodes(cardLotCreateRequestSchema, { ...lot, reference: 'L-1\nL-2' })).toContain('invalid_text');
  });

  it('o número de série é texto: prefixos, zeros à esquerda e letras são válidos', () => {
    for (const serial of ['0001', 'NTAG-000123', 'a1']) {
      expect(serialSchema.safeParse(serial).success).toBe(true);
    }
    expect(issueCodes(serialSchema, '')).toContain('required');
    expect(issueCodes(serialSchema, 'S'.repeat(61))).toContain('too_long');
  });

  it('aceita até 500 séries de cada vez e recusa a lista vazia', () => {
    const serials = Array.from({ length: 500 }, (_, index) => `S-${index}`);
    expect(cardUnitsAddRequestSchema.safeParse({ serials }).success).toBe(true);
    expect(issueCodes(cardUnitsAddRequestSchema, { serials: [...serials, 'S-500'] })).toContain('too_long');
    expect(issueCodes(cardUnitsAddRequestSchema, { serials: [] })).toContain('required');
  });

  it('receber de volta tem destino fechado, e `returned` por omissão', () => {
    expect(cardUnitReleaseRequestSchema.parse({}).status).toBe('returned');
    for (const status of ['damaged', 'retired']) {
      expect(cardUnitReleaseRequestSchema.safeParse({ status }).success).toBe(true);
    }
    // `stock` e `assigned` não são destinos: quem os põe é o servidor.
    for (const status of ['stock', 'assigned', 'perdida']) {
      expect(cardUnitReleaseRequestSchema.safeParse({ status }).success).toBe(false);
    }
  });

  it('ligar uma unidade ao cartão identifica a atribuição, nunca a unidade da plataforma', () => {
    expect(Object.keys(cardUnitLinkRequestSchema.shape)).toEqual(['assignmentId']);
  });

  it('o passaporte admite `unit` a nulo — cartões anteriores ao inventário não são um erro', () => {
    const parsed = cardPassportSchema.safeParse({
      cardId: 'c_1',
      cardLabel: 'Paula · principal',
      unit: null,
      history: [],
    });
    expect(parsed.success).toBe(true);
  });
});

describe('schemas do acesso delegado', () => {
  const reason = 'Investigar o perfil duplicado comunicado pelo cliente no pedido 412.';

  it('o motivo tem de dizer alguma coisa: «suporte» não chega', () => {
    expect(grantReasonSchema.safeParse(reason).success).toBe(true);
    expect(issueCodes(grantReasonSchema, 'suporte')).toContain('too_short');
    expect(issueCodes(grantReasonSchema, 'a'.repeat(301))).toContain('too_long');
    expect(issueCodes(grantReasonSchema, `${reason}\n<script>`)).toContain('invalid_text');
  });

  it('a validade vai de 1 hora a 7 dias, com 24 horas por omissão', () => {
    expect(accessGrantCreateRequestSchema.parse({ companyId: 'co_1', reason }).hours).toBe(24);
    expect(accessGrantCreateRequestSchema.safeParse({ companyId: 'co_1', reason, hours: 168 }).success).toBe(true);
    expect(issueCodes(accessGrantCreateRequestSchema, { companyId: 'co_1', reason, hours: 169 })).toContain('too_long');
    expect(issueCodes(accessGrantCreateRequestSchema, { companyId: 'co_1', reason, hours: 0 })).toContain('too_short');
    // Nada de meias horas nem de texto a passar por número.
    expect(accessGrantCreateRequestSchema.safeParse({ companyId: 'co_1', reason, hours: 1.5 }).success).toBe(false);
    expect(accessGrantCreateRequestSchema.safeParse({ companyId: 'co_1', reason, hours: '24' }).success).toBe(false);
  });

  it('o pedido não aceita campos fora do contrato', () => {
    expect(Object.keys(accessGrantCreateRequestSchema.shape).sort()).toEqual(['companyId', 'hours', 'reason']);
  });
});

import { z } from 'zod';
import { CARD_UNIT_STATUSES, LIMITS } from '../constants';
import { isSingleLineText } from '../validators';
import { dateSchema, dateTimeSchema, idSchema } from './common';

// Inventário de cartões físicos (T-BE-26, ADR-0035).
//
// Três níveis: o **lote** comprado, a **unidade** física com o seu número de série, e a **atribuição** que
// liga uma unidade a uma organização e, dentro dela, a um cartão lógico. Os lotes e as unidades são da
// plataforma; a atribuição é a única coisa que o cliente vê do inventário, e só as linhas dele.

/** Referência interna do lote, por exemplo `L-2026-001`. Única em toda a plataforma. */
export const lotReferenceSchema = z
  .string()
  .trim()
  .min(2, 'too_short')
  .max(40, 'too_long')
  .refine(isSingleLineText, 'invalid_text');

/**
 * Número de série gravado ou impresso na unidade. Mantém-se texto e não número: os fornecedores usam
 * prefixos, zeros à esquerda e letras. Único **dentro do lote**, porque fornecedores diferentes repetem
 * numerações.
 */
export const serialSchema = z
  .string()
  .trim()
  .min(1, 'required')
  .max(60, 'too_long')
  .refine(isSingleLineText, 'invalid_text');

export const lotTextSchema = z
  .string()
  .trim()
  .min(2, 'too_short')
  .max(LIMITS.nameMax, 'too_long')
  .refine(isSingleLineText, 'invalid_text');

// O tipo `CardUnitStatus` vive em `constants.ts`, com a lista: um só sítio para a mesma verdade.
export const cardUnitStatusSchema = z.enum(CARD_UNIT_STATUSES);

export const cardUnitSchema = z.object({
  id: idSchema,
  serial: z.string(),
  status: cardUnitStatusSchema,
  notes: z.string().nullable(),
  /** Organização a que está atribuída neste momento, se alguma. */
  companyId: idSchema.nullable(),
  companyName: z.string().nullable(),
  createdAt: dateTimeSchema,
});
export type CardUnit = z.infer<typeof cardUnitSchema>;

export const cardLotSchema = z.object({
  id: idSchema,
  reference: z.string(),
  supplier: z.string(),
  chipModel: z.string(),
  receivedAt: dateSchema.nullable(),
  notes: z.string().nullable(),
  unitsTotal: z.number().int().min(0),
  unitsInStock: z.number().int().min(0),
  unitsAssigned: z.number().int().min(0),
  createdAt: dateTimeSchema,
});
export type CardLot = z.infer<typeof cardLotSchema>;

export const cardLotListSchema = z.object({ items: z.array(cardLotSchema) });
export type CardLotList = z.infer<typeof cardLotListSchema>;

export const cardLotDetailSchema = cardLotSchema.extend({ units: z.array(cardUnitSchema) });
export type CardLotDetail = z.infer<typeof cardLotDetailSchema>;

/** Até 500 séries de uma vez: um lote grande entra em vários pedidos, dentro do limite de 100 KB (regra 7). */
export const serialListSchema = z.array(serialSchema).min(1, 'required').max(500, 'too_long');

export const cardLotCreateRequestSchema = z.object({
  reference: lotReferenceSchema,
  supplier: lotTextSchema,
  chipModel: lotTextSchema,
  receivedAt: dateSchema.optional(),
  notes: z.string().trim().max(LIMITS.bioMax, 'too_long').optional(),
  /** Séries a registar já na criação. Um lote pode nascer vazio e receber as séries depois. */
  serials: serialListSchema.optional(),
});
export type CardLotCreateRequest = z.infer<typeof cardLotCreateRequestSchema>;

export const cardUnitsAddRequestSchema = z.object({ serials: serialListSchema });
export type CardUnitsAddRequest = z.infer<typeof cardUnitsAddRequestSchema>;

export const cardUnitAssignRequestSchema = z.object({
  companyId: idSchema,
  note: z.string().trim().max(LIMITS.noteMax, 'too_long').optional(),
});
export type CardUnitAssignRequest = z.infer<typeof cardUnitAssignRequestSchema>;

export const cardUnitReleaseRequestSchema = z.object({
  /** Para onde volta a unidade: ao armazém, ou fora de serviço. */
  status: z.enum(['returned', 'damaged', 'retired']).default('returned'),
  note: z.string().trim().max(LIMITS.noteMax, 'too_long').optional(),
});
export type CardUnitReleaseRequest = z.infer<typeof cardUnitReleaseRequestSchema>;

/**
 * Atribuição como o cliente a vê: o cartão físico que lhe pertence. Sem o id da unidade nem do lote — o
 * cliente não tem nada que fazer com o inventário da plataforma; o que lhe serve é o número de série, que é
 * o que está escrito no plástico que tem na mão.
 */
export const cardAssignmentSchema = z.object({
  id: idSchema,
  serial: z.string(),
  lotReference: z.string(),
  /** Cartão lógico a que está ligada, se já estiver. */
  cardId: idSchema.nullable(),
  cardLabel: z.string().nullable(),
  assignedAt: dateTimeSchema,
  releasedAt: dateTimeSchema.nullable(),
  note: z.string().nullable(),
});
export type CardAssignment = z.infer<typeof cardAssignmentSchema>;

export const cardAssignmentListSchema = z.object({ items: z.array(cardAssignmentSchema) });
export type CardAssignmentList = z.infer<typeof cardAssignmentListSchema>;

export const cardUnitLinkRequestSchema = z.object({ assignmentId: idSchema });
export type CardUnitLinkRequest = z.infer<typeof cardUnitLinkRequestSchema>;

/**
 * Passaporte do cartão: de onde veio o plástico e por onde andou. `unit` é nulo nos cartões criados antes do
 * inventário existir, ou nos que ainda não têm plástico associado — dizer isso é melhor do que falhar.
 */
export const cardPassportSchema = z.object({
  cardId: idSchema,
  cardLabel: z.string(),
  unit: z
    .object({
      serial: z.string(),
      lotReference: z.string(),
      assignedAt: dateTimeSchema,
    })
    .nullable(),
  /** Da mais recente para a mais antiga, incluindo as atribuições já fechadas. */
  history: z.array(cardAssignmentSchema),
});
export type CardPassport = z.infer<typeof cardPassportSchema>;

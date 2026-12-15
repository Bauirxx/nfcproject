import { z } from 'zod';
import { isSingleLineText } from '../validators';
import { dateTimeSchema, idSchema } from './common';

// Acesso delegado aos dados privados de uma organização (T-BE-27, ADR-0036).
//
// O operador da plataforma deixou de aceder a `app.profiles` e `app.contact_shares` por ser operador. Para
// lhes aceder precisa de uma delegação com âmbito, motivo escrito e validade — que expira sozinha, fica em
// auditoria e é visível à própria organização.

/**
 * Motivo da delegação. Mínimo de 10 caracteres de propósito: «suporte» não é um motivo, e um campo que
 * aceita uma palavra transforma-se num campo que ninguém lê. Máximo de 300, em texto simples.
 */
export const grantReasonSchema = z
  .string()
  .trim()
  .min(10, 'too_short')
  .max(300, 'too_long')
  .refine(isSingleLineText, 'invalid_text');

/** Duração em horas. Até 7 dias: uma delegação que dura mais é acesso permanente com outro nome. */
export const grantHoursSchema = z.number().int().min(1, 'too_short').max(168, 'too_long');

export const accessGrantSchema = z.object({
  id: idSchema,
  companyId: idSchema,
  companyName: z.string().nullable(),
  /** A quem foi dado o acesso, e quem o concedeu. */
  granteeEmail: z.string(),
  createdByEmail: z.string().nullable(),
  reason: z.string(),
  expiresAt: dateTimeSchema,
  revokedAt: dateTimeSchema.nullable(),
  createdAt: dateTimeSchema,
  /** Calculado no servidor: nem revogada nem expirada. */
  active: z.boolean(),
});
export type AccessGrant = z.infer<typeof accessGrantSchema>;

export const accessGrantListSchema = z.object({ items: z.array(accessGrantSchema) });
export type AccessGrantList = z.infer<typeof accessGrantListSchema>;

export const accessGrantCreateRequestSchema = z.object({
  companyId: idSchema,
  reason: grantReasonSchema,
  hours: grantHoursSchema.default(24),
});
export type AccessGrantCreateRequest = z.infer<typeof accessGrantCreateRequestSchema>;

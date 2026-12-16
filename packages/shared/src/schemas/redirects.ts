// Lista de domínios de destino aprovados pela plataforma (T-BE-29, ADR-0037). É o que separa o modo de
// redirecionamento de um encaminhador aberto: o cliente escolhe o endereço, mas o domínio é aprovado por
// quem opera a plataforma e responde por ela.
import { z } from 'zod';
import { LIMITS } from '../constants';
import { isRedirectDomain, isSingleLineText } from '../validators';
import { dateTimeSchema, idSchema } from './common';

export const redirectDomainNameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(4, 'too_short')
  .max(LIMITS.redirectDomainMax, 'too_long')
  .refine(isRedirectDomain, 'invalid_domain');

export const redirectDomainNoteSchema = z
  .string()
  .trim()
  .max(200, 'too_long')
  .refine(isSingleLineText, 'invalid_text');

export const redirectDomainSchema = z.object({
  id: idSchema,
  domain: z.string(),
  note: z.string().nullable(),
  createdAt: dateTimeSchema,
});
export type RedirectDomain = z.infer<typeof redirectDomainSchema>;

export const redirectDomainListSchema = z.object({ items: z.array(redirectDomainSchema) });
export type RedirectDomainList = z.infer<typeof redirectDomainListSchema>;

export const redirectDomainCreateRequestSchema = z.object({
  domain: redirectDomainNameSchema,
  note: redirectDomainNoteSchema.optional(),
});
export type RedirectDomainCreateRequest = z.infer<typeof redirectDomainCreateRequestSchema>;

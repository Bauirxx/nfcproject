// Captação de contactos na página pública (T-BE-30, ADR-0038). É a única escrita que um visitante sem sessão
// faz numa tabela de cliente: o contrato é por isso mais apertado do que o de qualquer outro formulário.
import { z } from 'zod';
import { LEAD_STATUSES, LIMITS } from '../constants';
import {
  containsHtml,
  containsLink,
  isCardToken,
  isE164,
  isEmail,
  isMultilineText,
  isSingleLineText,
  isSlug,
} from '../validators';
import { dateTimeSchema, idSchema, paginatedSchema, paginationQuerySchema, type Paginated } from './common';

export const leadStatusSchema = z.enum(LEAD_STATUSES);

const leadName = z
  .string()
  .trim()
  .min(LIMITS.nameMin, 'too_short')
  .max(LIMITS.nameMax, 'too_long')
  .refine(isSingleLineText, 'invalid_text');

/**
 * Mensagem opcional: texto simples, sem HTML e **sem links**, pela mesma razão da nota de um envio (regra 5)
 * — um campo livre que chega a uma caixa de entrada é um vetor de spam se aceitar endereços.
 */
const leadMessage = z
  .string()
  .trim()
  .max(LIMITS.leadMessageMax, 'too_long')
  .refine(isMultilineText, 'invalid_text')
  .refine((value) => !containsHtml(value), 'invalid_text')
  .refine((value) => !containsLink(value), 'no_links');

export const leadSchema = z.object({
  id: idSchema,
  profileId: idSchema,
  profileName: z.string().nullable(),
  cardLabel: z.string().nullable(),
  name: z.string(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  message: z.string().nullable(),
  status: leadStatusSchema,
  createdAt: dateTimeSchema,
});
export type Lead = z.infer<typeof leadSchema>;

export const leadPageSchema = paginatedSchema(leadSchema);
export type LeadPage = Paginated<Lead>;

export const leadListQuerySchema = paginationQuerySchema.extend({
  status: leadStatusSchema.optional(),
  profileId: idSchema.optional(),
});
export type LeadListQuery = z.input<typeof leadListQuerySchema>;

export const leadStatusRequestSchema = z.object({ status: leadStatusSchema });
export type LeadStatusRequest = z.infer<typeof leadStatusRequestSchema>;

/**
 * O que o visitante envia. O alvo é o token do cartão ou o endereço do perfil — o mesmo par de
 * `POST /api/public/events` —, e a organização é resolvida no servidor a partir dele: o visitante nunca
 * escolhe a que organização escreve.
 *
 * `website` é um campo-armadilha (honeypot): fica escondido no formulário, nenhuma pessoa o preenche, e um
 * robô que o preencha recebe a mesma resposta de sucesso sem que nada seja gravado.
 */
const leadFieldsSchema = z.object({
  name: leadName,
  email: z.string().trim().max(LIMITS.emailMax, 'too_long').refine(isEmail, 'invalid_email').optional(),
  phone: z.string().trim().refine(isE164, 'invalid_phone').optional(),
  message: leadMessage.optional(),
  website: z.string().max(200).optional(),
});

export const publicLeadRequestSchema = z
  .union([
    leadFieldsSchema.extend({ token: z.string().refine(isCardToken, 'invalid_token') }),
    leadFieldsSchema.extend({ slug: z.string().refine(isSlug, 'invalid_slug') }),
  ])
  // Sem email nem telefone não há contacto nenhum para devolver.
  .refine((body) => body.email !== undefined || body.phone !== undefined, 'contact_required');
export type PublicLeadRequest = z.infer<typeof publicLeadRequestSchema>;

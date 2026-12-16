// Domínio próprio por cliente (T-BE-31, ADR-0039). O domínio é uma porta adicional para a mesma página
// pública: o endereço gravado no chip não muda (ADR-0026).
import { z } from 'zod';
import { DOMAIN_STATUSES, LIMITS } from '../constants';
import { isRedirectDomain } from '../validators';
import { dateTimeSchema, idSchema } from './common';

export const domainStatusSchema = z.enum(DOMAIN_STATUSES);

/**
 * O mesmo validador de nome de domínio da lista de destinos (T-BE-29): só o nome, em minúsculas, sem esquema
 * nem caminho. Um domínio próprio não é um URL — é um nome que vai apontar para o alojamento.
 */
export const hostnameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(4, 'too_short')
  .max(LIMITS.redirectDomainMax, 'too_long')
  .refine(isRedirectDomain, 'invalid_domain');

export const customDomainSchema = z.object({
  id: idSchema,
  hostname: z.string(),
  profileId: idSchema,
  profileName: z.string().nullable(),
  /** Só para o operador da plataforma; `null` nas respostas ao próprio cliente. */
  companyName: z.string().nullable(),
  status: domainStatusSchema,
  /**
   * Valor a publicar em `_nfc-business.<domínio>` como registo TXT. É visível ao cliente de propósito: é ele
   * que o tem de pôr no DNS. Não dá acesso a nada — só prova posse do domínio.
   */
  verification: z.string(),
  verifiedAt: dateTimeSchema.nullable(),
  checkedAt: dateTimeSchema.nullable(),
  createdAt: dateTimeSchema,
});
export type CustomDomain = z.infer<typeof customDomainSchema>;

export const customDomainListSchema = z.object({ items: z.array(customDomainSchema) });
export type CustomDomainList = z.infer<typeof customDomainListSchema>;

export const customDomainCreateRequestSchema = z.object({
  hostname: hostnameSchema,
  profileId: idSchema,
});
export type CustomDomainCreateRequest = z.infer<typeof customDomainCreateRequestSchema>;

/** O que a rota pública devolve a partir do nome do domínio: o endereço do perfil, e nada mais. */
export const publicHostSchema = z.object({ slug: z.string() });
export type PublicHost = z.infer<typeof publicHostSchema>;

import { z } from 'zod';
import { LIMITS, MEMBER_ROLES, SERVICES } from '../constants';
import { isSingleLineText } from '../validators';
import { serviceSchema } from './auth';
import { dateTimeSchema, emailSchema, hexColorSchema, idSchema } from './common';

// Empresas (só platform_admin)

export const companyBrandSchema = z.object({
  primaryColor: hexColorSchema,
  accentColor: hexColorSchema,
});
export type CompanyBrand = z.infer<typeof companyBrandSchema>;

export const companyNameSchema = z
  .string()
  .trim()
  .min(LIMITS.nameMin, 'too_short')
  .max(LIMITS.companyMax, 'too_long')
  .refine(isSingleLineText, 'invalid_text');

/**
 * Estado de uma empresa. `inactive` suspende a empresa: os membros não conseguem iniciar sessão e os
 * cartões devolvem a página pública neutra 404; dados preservados, reversível (T-BE-21).
 */
export const companyStatusSchema = z.enum(['active', 'inactive']);
export type CompanyStatus = z.infer<typeof companyStatusSchema>;

/**
 * O que a organização é (T-BE-24). Um particular é **uma organização de um**: a mesma tabela, as mesmas
 * políticas RLS e os mesmos testes de isolamento de uma empresa, com exatamente um membro — o próprio.
 * `company` é o valor por omissão, que é o que todas as organizações criadas até aqui são.
 */
export const companyKindSchema = z.enum(['company', 'individual']);
export type CompanyKind = z.infer<typeof companyKindSchema>;

export const companySchema = z.object({
  id: idSchema,
  name: z.string(),
  contactEmail: z.string(),
  logoUrl: z.string().nullable(),
  brand: companyBrandSchema,
  kind: companyKindSchema,
  status: companyStatusSchema,
  /** Serviços contratados (T-BE-25). Só o `platform_admin` lê e escreve esta lista. */
  services: z.array(serviceSchema),
  cardsCount: z.number().int().min(0),
  membersCount: z.number().int().min(0),
  createdAt: dateTimeSchema,
});
export type Company = z.infer<typeof companySchema>;

export const companyListSchema = z.object({ items: z.array(companySchema) });
export type CompanyList = z.infer<typeof companyListSchema>;

export const companyCreateRequestSchema = z
  .object({
    /** Omitido vale `company`: um cliente antigo que não conheça o campo continua a criar empresas. */
    kind: companyKindSchema.default('company'),
    name: companyNameSchema,
    contactEmail: emailSchema,
    /**
     * Primeiro administrador da organização: recebe um convite (o registo é só por convite). Obrigatório
     * numa empresa, porque quem a gere raramente é a caixa de correio geral; num particular pode ser
     * omitido e o convite vai para o `contactEmail` — o particular é o administrador de si próprio.
     */
    adminEmail: emailSchema.optional(),
    brand: companyBrandSchema,
    logoFileId: idSchema.nullable().optional(),
    /**
     * Serviços contratados (T-BE-25). Omitido, a organização fica com os serviços que a tabela
     * `app.services` marca como `default_contracted` — que é o que todas as organizações criadas até aqui
     * têm, por isso um cliente antigo da API continua a criar organizações completas.
     */
    services: z.array(serviceSchema).max(SERVICES.length).optional(),
  })
  .superRefine((value, ctx) => {
    if (value.kind === 'company' && value.adminEmail === undefined) {
      ctx.addIssue({ code: 'custom', message: 'required', path: ['adminEmail'] });
    }
  });
export type CompanyCreateRequest = z.infer<typeof companyCreateRequestSchema>;

export const companyUpdateRequestSchema = z.object({
  name: companyNameSchema.optional(),
  contactEmail: emailSchema.optional(),
  brand: companyBrandSchema.optional(),
  /** `null` remove o logótipo. */
  logoFileId: idSchema.nullable().optional(),
  /** Alterna o estado (T-BE-21). Só o platform_admin pode mudar. */
  status: companyStatusSchema.optional(),
  /**
   * Muda o que a organização é (T-BE-24): um particular que constitui empresa, ou o contrário. Passar a
   * `individual` só é aceite enquanto a organização tiver no máximo um membro — o backend verifica.
   */
  kind: companyKindSchema.optional(),
  /**
   * Serviços contratados (T-BE-25). A lista substitui a anterior por inteiro: o que não vier aqui deixa de
   * estar contratado. Omitir o campo não mexe nos contratos. Aceita a lista vazia — um cliente pode ficar
   * sem nenhum serviço sem perder os dados nem os cartões em circulação.
   */
  services: z.array(serviceSchema).max(SERVICES.length).optional(),
});
export type CompanyUpdateRequest = z.infer<typeof companyUpdateRequestSchema>;

// Membros (company_admin)

export const memberRoleSchema = z.enum(MEMBER_ROLES);

export const memberSchema = z.object({
  id: idSchema,
  name: z.string().nullable(),
  email: z.string(),
  role: memberRoleSchema,
  status: z.enum(['active', 'invited']),
  createdAt: dateTimeSchema,
});
export type Member = z.infer<typeof memberSchema>;

export const memberListSchema = z.object({ items: z.array(memberSchema) });
export type MemberList = z.infer<typeof memberListSchema>;

export const memberInviteRequestSchema = z.object({
  email: emailSchema,
  role: memberRoleSchema,
});
export type MemberInviteRequest = z.infer<typeof memberInviteRequestSchema>;

export const memberUpdateRequestSchema = z.object({ role: memberRoleSchema });
export type MemberUpdateRequest = z.infer<typeof memberUpdateRequestSchema>;

/**
 * Reposição do MFA de um administrador de empresa pelo platform_admin (ADR-0023). Vai por email porque o
 * platform_admin não vê as listas de membros das empresas: só age sobre um endereço que já conhece.
 */
export const adminMfaResetRequestSchema = z.object({ email: emailSchema });
export type AdminMfaResetRequest = z.infer<typeof adminMfaResetRequestSchema>;

/**
 * Resposta do reenvio do convite do administrador de um cliente (T-BE-41). Só a contagem: o operador da
 * plataforma não gere as listas de membros dos clientes (ADR-0036) e não precisa de saber a quem foi, porque
 * foi ele que escreveu o endereço ao criar o cliente.
 */
export const inviteResendResultSchema = z.object({ sent: z.number().int().positive() });
export type InviteResendResult = z.infer<typeof inviteResendResultSchema>;

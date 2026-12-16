import { z } from 'zod';
import { CARD_ACTIONS, CARD_HISTORY_ACTIONS, CARD_MODES, CARD_STATUSES, LIMITS } from '../constants';
import { isRedirectUrlShape, isSingleLineText } from '../validators';
import { dateTimeSchema, idSchema, paginatedSchema, paginationQuerySchema, type Paginated } from './common';

export const cardStatusSchema = z.enum(CARD_STATUSES);
export const cardModeSchema = z.enum(CARD_MODES);
export const cardActionSchema = z.enum(CARD_ACTIONS);

/**
 * Destino do modo de redirecionamento (T-BE-29). O schema garante a forma — https, sem credenciais, sem
 * porta, até 300 caracteres. **A lista de domínios aprovados é verificada no servidor**, que a lê de
 * `app.redirect_domains`: um schema partilhado não pode trazer a lista, e fingir que traz daria uma
 * validação que o cliente podia contornar.
 */
export const redirectUrlSchema = z
  .string()
  .trim()
  .min(1, 'required')
  .max(LIMITS.redirectUrlMax, 'too_long')
  .refine(isRedirectUrlShape, 'invalid_url');

export const cardLabelSchema = z
  .string()
  .trim()
  .min(LIMITS.nameMin, 'too_short')
  .max(LIMITS.cardLabelMax, 'too_long')
  .refine(isSingleLineText, 'invalid_text');

export const cardSchema = z.object({
  id: idSchema,
  label: z.string(),
  /** Token público de 128 bits. O URL a gravar no chip é `<origem>/c/<token>`. */
  token: z.string(),
  /**
   * O endereço a gravar no chip, montado pelo SERVIDOR com a origem pública configurada
   * (`PUBLIC_APP_URL`). Não é derivado no cliente de propósito: a gravação do chip é irreversível e,
   * com `window.location.origin`, o painel aberto num preview do Vercel ou em `localhost` mostraria um
   * endereço que deixaria o cartão físico inútil (ADR-0026). `null` quando a origem não está
   * configurada — nesse caso não se grava nada.
   */
  chipUrl: z.string().nullable(),
  status: cardStatusSchema,
  /** O que a página pública faz: mostra o perfil ou encaminha para `redirectUrl` (T-BE-29). */
  mode: cardModeSchema,
  /** Guardado mesmo quando o modo é `profile`, para se poder voltar atrás sem reescrever o endereço. */
  redirectUrl: z.string().nullable(),
  profileId: idSchema.nullable(),
  profileName: z.string().nullable(),
  createdAt: dateTimeSchema,
  updatedAt: dateTimeSchema,
});
export type Card = z.infer<typeof cardSchema>;

export const cardPageSchema = paginatedSchema(cardSchema);
export type CardPage = Paginated<Card>;

export const cardListQuerySchema = paginationQuerySchema.extend({
  search: z.string().trim().max(80).optional(),
  status: cardStatusSchema.optional(),
});
export type CardListQuery = z.input<typeof cardListQuerySchema>;

export const cardCreateRequestSchema = z.object({
  label: cardLabelSchema,
  profileId: idSchema.nullable().optional(),
});
export type CardCreateRequest = z.infer<typeof cardCreateRequestSchema>;

export const cardUpdateRequestSchema = z.object({
  label: cardLabelSchema.optional(),
  /** `null` desassocia o perfil. */
  profileId: idSchema.nullable().optional(),
});
export type CardUpdateRequest = z.infer<typeof cardUpdateRequestSchema>;

export const cardHistoryEntrySchema = z.object({
  id: idSchema,
  action: z.enum(CARD_HISTORY_ACTIONS),
  actorName: z.string(),
  createdAt: dateTimeSchema,
});
export type CardHistoryEntry = z.infer<typeof cardHistoryEntrySchema>;

export const cardHistorySchema = z.object({ items: z.array(cardHistoryEntrySchema) });
export type CardHistory = z.infer<typeof cardHistorySchema>;

/**
 * Põe o cartão em modo de redirecionamento. Não há `mode` no pedido de propósito: pedir o destino é pedir o
 * modo, e `POST :id/redirect/clear` é o caminho de volta. Um corpo com `mode` sem destino, ou com destino
 * sem modo, seriam dois estados inválidos a mais para validar.
 */
export const cardRedirectRequestSchema = z.object({ url: redirectUrlSchema });
export type CardRedirectRequest = z.infer<typeof cardRedirectRequestSchema>;

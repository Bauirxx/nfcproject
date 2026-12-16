import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { CardAction, CardStatus } from '@nfc-business/shared/constants';
import {
  cardAssignmentListSchema,
  cardAssignmentSchema,
  cardHistorySchema,
  cardPageSchema,
  cardPassportSchema,
  cardSchema,
  profilePageSchema,
  redirectDomainListSchema,
  type CardCreateRequest,
  type CardUpdateRequest,
} from '@nfc-business/shared/schemas';
import { endpoints } from '@/shared/api/endpoints';
import { apiParsed } from '@/shared/lib/parsed-api';

/** Parâmetros já concretos da lista (o schema usa `z.coerce`, cujo tipo de entrada é `unknown`). */
export type CardListParams = {
  page: number;
  pageSize: number;
  search?: string | undefined;
  status?: CardStatus | undefined;
};

export const cardKeys = {
  all: ['cards'] as const,
  list: (query: CardListParams) => ['cards', 'list', query] as const,
  detail: (id: string) => ['cards', 'detail', id] as const,
  history: (id: string) => ['cards', 'history', id] as const,
  passport: (id: string) => ['cards', 'passport', id] as const,
  assignments: ['cards', 'assignments'] as const,
};

export const redirectKeys = {
  all: ['redirects'] as const,
  domains: ['redirects', 'domains'] as const,
};

export function useCardsQuery(query: CardListParams) {
  return useQuery({
    queryKey: cardKeys.list(query),
    queryFn: () => apiParsed(cardPageSchema, endpoints.cards.list, { query }),
    placeholderData: keepPreviousData,
  });
}

export function useCardQuery(id: string) {
  return useQuery({
    queryKey: cardKeys.detail(id),
    queryFn: () => apiParsed(cardSchema, endpoints.cards.one(id)),
  });
}

export function useCardHistoryQuery(id: string) {
  return useQuery({
    queryKey: cardKeys.history(id),
    queryFn: () => apiParsed(cardHistorySchema, endpoints.cards.history(id)),
  });
}

export function useCreateCard() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CardCreateRequest) => apiParsed(cardSchema, endpoints.cards.list, { method: 'POST', body }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: cardKeys.all }),
  });
}

export function useUpdateCard(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CardUpdateRequest) => apiParsed(cardSchema, endpoints.cards.one(id), { method: 'PATCH', body }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: cardKeys.all }),
  });
}

export function useCardAction(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (action: CardAction) => apiParsed(cardSchema, endpoints.cards.action(id, action), { method: 'POST' }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: cardKeys.all }),
  });
}

// Passaporte do cartão físico (T-BE-26): de onde veio o plástico e por onde andou.

export function useCardPassportQuery(id: string) {
  return useQuery({
    queryKey: cardKeys.passport(id),
    queryFn: () => apiParsed(cardPassportSchema, endpoints.cards.passport(id)),
  });
}

/**
 * Unidades que a plataforma atribuiu a esta organização. Serve para escolher qual ligar ao cartão; as que já
 * estão ligadas a outro cartão são filtradas aqui, e o servidor recusa-as de qualquer maneira.
 */
export function useCardAssignmentsQuery() {
  return useQuery({
    queryKey: cardKeys.assignments,
    queryFn: () => apiParsed(cardAssignmentListSchema, endpoints.inventory.assignments),
  });
}

// Ligar e desligar devolvem a atribuição, não o passaporte: o passaporte é recarregado a seguir, para que a
// secção mostre sempre o que o servidor diz e não o que o cliente supôs.
export function useLinkCardUnit(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    meta: { inlineError: true },
    mutationFn: (assignmentId: string) =>
      apiParsed(cardAssignmentSchema, endpoints.cards.unit(id), { method: 'POST', body: { assignmentId } }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: cardKeys.all }),
  });
}

export function useUnlinkCardUnit(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    meta: { inlineError: true },
    mutationFn: () => apiParsed(cardAssignmentSchema, endpoints.cards.unitUnlink(id), { method: 'POST' }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: cardKeys.all }),
  });
}

// Modo de redirecionamento (T-BE-29, ADR-0037).

/**
 * Domínios aprovados para destino. Lida no formulário do cartão para dizer de antemão o que é aceite: sem
 * isto, a recusa só chegava depois de submeter, e o cliente não ficava a saber o que podia escrever.
 */
export function useRedirectDomainsQuery() {
  return useQuery({
    queryKey: redirectKeys.domains,
    queryFn: () => apiParsed(redirectDomainListSchema, endpoints.redirects.domains),
  });
}

export function useSetCardRedirect(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    meta: { inlineError: true },
    mutationFn: (url: string) =>
      apiParsed(cardSchema, endpoints.cards.redirect(id), { method: 'POST', body: { url } }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: cardKeys.all }),
  });
}

export function useClearCardRedirect(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    meta: { inlineError: true },
    mutationFn: () => apiParsed(cardSchema, endpoints.cards.redirectClear(id), { method: 'POST' }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: cardKeys.all }),
  });
}

/** Perfis da empresa para associar a um cartão (lista curta para um select). */
export function useProfileOptionsQuery() {
  return useQuery({
    queryKey: ['profiles', 'options'],
    queryFn: async () => {
      const page = await apiParsed(profilePageSchema, endpoints.profiles.list, { query: { pageSize: 100 } });
      return page.items.map((profile) => ({ id: profile.id, displayName: profile.displayName }));
    },
  });
}

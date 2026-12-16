import { useMutation, useQueryClient } from '@tanstack/react-query';
import { redirectDomainSchema, type RedirectDomainCreateRequest } from '@nfc-business/shared/schemas';
import { endpoints } from '@/shared/api/endpoints';
import { apiParsed } from '@/shared/lib/parsed-api';
import { cardKeys, redirectKeys } from '../cards/queries';

/**
 * Aprovar e retirar domínios de destino (T-BE-29). Ambas invalidam também as chaves dos cartões: a lista de
 * domínios é lida na página de cada cartão, e um domínio retirado muda o que lá aparece.
 */
export function useCreateRedirectDomain() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: RedirectDomainCreateRequest) =>
      apiParsed(redirectDomainSchema, endpoints.redirects.domains, { method: 'POST', body }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: redirectKeys.all });
      void queryClient.invalidateQueries({ queryKey: cardKeys.all });
    },
  });
}

export function useRemoveRedirectDomain() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiParsed(redirectDomainSchema, endpoints.redirects.domain(id), { method: 'DELETE' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: redirectKeys.all });
      void queryClient.invalidateQueries({ queryKey: cardKeys.all });
    },
  });
}

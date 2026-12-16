import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  customDomainListSchema,
  customDomainSchema,
  type CustomDomainCreateRequest,
} from '@nfc-business/shared/schemas';
import { endpoints } from '@/shared/api/endpoints';
import { apiParsed } from '@/shared/lib/parsed-api';

export const domainKeys = {
  all: ['domains'] as const,
  list: ['domains', 'list'] as const,
};

export function useCustomDomainsQuery() {
  return useQuery({
    queryKey: domainKeys.list,
    queryFn: () => apiParsed(customDomainListSchema, endpoints.domains.list),
  });
}

export function useCreateCustomDomain() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CustomDomainCreateRequest) =>
      apiParsed(customDomainSchema, endpoints.domains.list, { method: 'POST', body }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: domainKeys.all }),
  });
}

/** A verificação consulta o DNS no servidor: devolve o domínio com o estado novo, verificado ou falhado. */
export function useVerifyCustomDomain() {
  const queryClient = useQueryClient();
  return useMutation({
    meta: { inlineError: true },
    mutationFn: (id: string) => apiParsed(customDomainSchema, endpoints.domains.verify(id), { method: 'POST' }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: domainKeys.all }),
  });
}

export function useRemoveCustomDomain() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiParsed(customDomainSchema, endpoints.domains.one(id), { method: 'DELETE' }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: domainKeys.all }),
  });
}

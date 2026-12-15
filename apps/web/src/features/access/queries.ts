import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  accessGrantListSchema,
  accessGrantSchema,
  type AccessGrantCreateRequest,
} from '@nfc-business/shared/schemas';
import { endpoints } from '@/shared/api/endpoints';
import { apiParsed } from '@/shared/lib/parsed-api';

export const accessKeys = {
  all: ['access'] as const,
  grants: ['access', 'grants'] as const,
};

/**
 * Delegações visíveis a quem tem sessão: todas, para o operador; só as da própria organização, para o
 * cliente — quem corta as linhas é a RLS, não o frontend.
 */
export function useAccessGrantsQuery() {
  return useQuery({
    queryKey: accessKeys.grants,
    queryFn: () => apiParsed(accessGrantListSchema, endpoints.access.grants),
  });
}

export function useCreateAccessGrant() {
  const queryClient = useQueryClient();
  return useMutation({
    meta: { inlineError: true },
    mutationFn: (body: AccessGrantCreateRequest) =>
      apiParsed(accessGrantSchema, endpoints.access.grants, { method: 'POST', body }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: accessKeys.all }),
  });
}

export function useRevokeAccessGrant() {
  const queryClient = useQueryClient();
  return useMutation({
    meta: { inlineError: true },
    mutationFn: (grantId: string) =>
      apiParsed(accessGrantSchema, endpoints.access.revoke(grantId), { method: 'POST' }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: accessKeys.all }),
  });
}

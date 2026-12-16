import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { LeadStatus } from '@nfc-business/shared/constants';
import { leadPageSchema, leadSchema } from '@nfc-business/shared/schemas';
import { endpoints } from '@/shared/api/endpoints';
import { apiParsed } from '@/shared/lib/parsed-api';

export type LeadListParams = {
  page: number;
  pageSize: number;
  status?: LeadStatus | undefined;
  profileId?: string | undefined;
};

export const leadKeys = {
  all: ['leads'] as const,
  list: (query: LeadListParams) => ['leads', 'list', query] as const,
};

export function useLeadsQuery(query: LeadListParams) {
  return useQuery({
    queryKey: leadKeys.list(query),
    queryFn: () => apiParsed(leadPageSchema, endpoints.leads.list, { query }),
    placeholderData: keepPreviousData,
  });
}

export function useChangeLeadStatus() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, status }: { id: string; status: LeadStatus }) =>
      apiParsed(leadSchema, endpoints.leads.one(id), { method: 'PATCH', body: { status } }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: leadKeys.all }),
  });
}

export function useDeleteLead() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiParsed(leadSchema, endpoints.leads.one(id), { method: 'DELETE' }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: leadKeys.all }),
  });
}

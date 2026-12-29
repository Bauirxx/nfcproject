import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  companyListSchema,
  companySchema,
  inviteResendResultSchema,
  type CompanyCreateRequest,
  type CompanyUpdateRequest,
} from '@nfc-business/shared/schemas';
import { endpoints } from '@/shared/api/endpoints';
import { apiFetch } from '@/shared/api/client';
import { apiParsed } from '@/shared/lib/parsed-api';

export const companyKeys = {
  all: ['companies'] as const,
  list: ['companies', 'list'] as const,
  detail: (id: string) => ['companies', 'detail', id] as const,
};

export function useCompaniesQuery(options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: companyKeys.list,
    queryFn: () => apiParsed(companyListSchema, endpoints.companies.list),
    // A lista é do operador da plataforma: quem não a pode ver não a deve pedir (T-BE-32).
    enabled: options.enabled ?? true,
  });
}

export function useCompanyQuery(id: string) {
  return useQuery({
    queryKey: companyKeys.detail(id),
    queryFn: () => apiParsed(companySchema, endpoints.companies.one(id)),
  });
}

/**
 * Repõe o MFA de um administrador de empresa, por email (platform_admin, ADR-0023). O erro aparece no próprio
 * formulário (`inlineError`), porque o email pode simplesmente não corresponder a nenhum administrador.
 */
export function useResetAdminMfa() {
  return useMutation({
    meta: { inlineError: true },
    mutationFn: (email: string) =>
      apiFetch(endpoints.members.adminMfaReset, { method: 'POST', body: { email } }),
  });
}

/**
 * Reenvia o convite ao administrador de um cliente que ainda não o aceitou (T-BE-41). Devolve quantos foram
 * reenviados; o erro aparece junto da ação (nenhum por aceitar, ou cedo demais para o Supabase enviar outro).
 */
export function useResendAdminInvite() {
  return useMutation({
    meta: { inlineError: true },
    mutationFn: (companyId: string) =>
      apiParsed(inviteResendResultSchema, endpoints.companies.adminInvite(companyId), { method: 'POST' }),
  });
}

export function useCreateCompany() {
  const queryClient = useQueryClient();
  return useMutation({
    meta: { inlineError: true },
    mutationFn: (body: CompanyCreateRequest) => apiParsed(companySchema, endpoints.companies.list, { method: 'POST', body }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: companyKeys.all }),
  });
}

export function useUpdateCompany(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    meta: { inlineError: true },
    mutationFn: (body: CompanyUpdateRequest) =>
      apiParsed(companySchema, endpoints.companies.one(id), { method: 'PATCH', body }),
    onSuccess: (company) => {
      queryClient.setQueryData(companyKeys.detail(id), company);
      void queryClient.invalidateQueries({ queryKey: companyKeys.all });
    },
  });
}

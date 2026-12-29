import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { MemberRole } from '@nfc-business/shared/constants';
import { memberListSchema, memberSchema, type MemberInviteRequest } from '@nfc-business/shared/schemas';
import { endpoints } from '@/shared/api/endpoints';
import { apiFetch } from '@/shared/api/client';
import { apiParsed } from '@/shared/lib/parsed-api';

export const memberKeys = {
  all: ['members'] as const,
  list: ['members', 'list'] as const,
};

export function useMembersQuery() {
  return useQuery({
    queryKey: memberKeys.list,
    queryFn: () => apiParsed(memberListSchema, endpoints.members.list),
  });
}

export function useInviteMember() {
  const queryClient = useQueryClient();
  return useMutation({
    meta: { inlineError: true },
    mutationFn: (body: MemberInviteRequest) => apiParsed(memberSchema, endpoints.members.list, { method: 'POST', body }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: memberKeys.all }),
  });
}

export function useUpdateMemberRole() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, role }: { id: string; role: MemberRole }) =>
      apiParsed(memberSchema, endpoints.members.one(id), { method: 'PATCH', body: { role } }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: memberKeys.all }),
  });
}

/** Repõe o MFA de um membro da empresa (ADR-0023). A lista não mostra o estado do MFA, por isso não a invalida. */
export function useResetMemberMfa() {
  return useMutation({
    // O erro aparece no próprio diálogo de confirmação (por exemplo, membro sem MFA ativo).
    meta: { inlineError: true },
    mutationFn: (id: string) => apiFetch(endpoints.members.mfaReset(id), { method: 'POST' }),
  });
}

/**
 * Reenvia o convite a um membro que ainda não o aceitou (T-BE-41). Invalida a lista na mesma: o estado não
 * muda, mas a leitura confirma que o membro continua por aceitar e não foi aceite entretanto noutro
 * separador.
 */
export function useResendMemberInvite() {
  const queryClient = useQueryClient();
  return useMutation({
    // O erro aparece junto da linha (já ativo, ou cedo demais para o Supabase voltar a enviar).
    meta: { inlineError: true },
    mutationFn: (id: string) => apiParsed(memberSchema, endpoints.members.resendInvite(id), { method: 'POST' }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: memberKeys.all }),
  });
}

export function useRemoveMember() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiFetch(endpoints.members.one(id), { method: 'DELETE' }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: memberKeys.all }),
  });
}

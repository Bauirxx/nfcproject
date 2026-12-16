import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { InvoiceStatus } from '@nfc-business/shared/constants';
import {
  invoicePageSchema,
  invoiceSchema,
  type InvoiceCreateRequest,
  type PaymentCreateRequest,
} from '@nfc-business/shared/schemas';
import { endpoints } from '@/shared/api/endpoints';
import { apiParsed } from '@/shared/lib/parsed-api';

export type InvoiceListParams = {
  page: number;
  pageSize: number;
  status?: InvoiceStatus | undefined;
  companyId?: string | undefined;
};

export const billingKeys = {
  all: ['invoices'] as const,
  list: (query: InvoiceListParams) => ['invoices', 'list', query] as const,
};

export function useInvoicesQuery(query: InvoiceListParams) {
  return useQuery({
    queryKey: billingKeys.list(query),
    queryFn: () => apiParsed(invoicePageSchema, endpoints.billing.invoices, { query }),
    placeholderData: keepPreviousData,
  });
}

export function useCreateInvoice() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: InvoiceCreateRequest) =>
      apiParsed(invoiceSchema, endpoints.billing.invoices, { method: 'POST', body }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: billingKeys.all }),
  });
}

export function useRecordPayment() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: PaymentCreateRequest & { id: string }) =>
      apiParsed(invoiceSchema, endpoints.billing.payments(id), { method: 'POST', body }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: billingKeys.all }),
  });
}

export function useCancelInvoice() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiParsed(invoiceSchema, endpoints.billing.cancel(id), { method: 'POST' }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: billingKeys.all }),
  });
}

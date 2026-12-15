import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  cardLotDetailSchema,
  cardLotListSchema,
  cardUnitSchema,
  type CardLotCreateRequest,
  type CardUnitAssignRequest,
  type CardUnitReleaseRequest,
  type CardUnitsAddRequest,
} from '@nfc-business/shared/schemas';
import { endpoints } from '@/shared/api/endpoints';
import { apiParsed } from '@/shared/lib/parsed-api';

export const inventoryKeys = {
  all: ['inventory'] as const,
  lots: ['inventory', 'lots'] as const,
  lot: (id: string) => ['inventory', 'lot', id] as const,
};

export function useLotsQuery() {
  return useQuery({
    queryKey: inventoryKeys.lots,
    queryFn: () => apiParsed(cardLotListSchema, endpoints.inventory.lots),
  });
}

export function useLotQuery(id: string, enabled = true) {
  return useQuery({
    enabled,
    queryKey: inventoryKeys.lot(id),
    queryFn: () => apiParsed(cardLotDetailSchema, endpoints.inventory.lot(id)),
  });
}

export function useCreateLot() {
  const queryClient = useQueryClient();
  return useMutation({
    meta: { inlineError: true },
    mutationFn: (body: CardLotCreateRequest) =>
      apiParsed(cardLotDetailSchema, endpoints.inventory.lots, { method: 'POST', body }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: inventoryKeys.all }),
  });
}

export function useAddUnits(lotId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    meta: { inlineError: true },
    mutationFn: (body: CardUnitsAddRequest) =>
      apiParsed(cardLotDetailSchema, endpoints.inventory.lotUnits(lotId), { method: 'POST', body }),
    onSuccess: (lot) => {
      queryClient.setQueryData(inventoryKeys.lot(lotId), lot);
      void queryClient.invalidateQueries({ queryKey: inventoryKeys.all });
    },
  });
}

export function useAssignUnit() {
  const queryClient = useQueryClient();
  return useMutation({
    meta: { inlineError: true },
    mutationFn: ({ unitId, ...body }: CardUnitAssignRequest & { unitId: string }) =>
      apiParsed(cardUnitSchema, endpoints.inventory.unitAssign(unitId), { method: 'POST', body }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: inventoryKeys.all }),
  });
}

export function useReleaseUnit() {
  const queryClient = useQueryClient();
  return useMutation({
    meta: { inlineError: true },
    mutationFn: ({ unitId, ...body }: CardUnitReleaseRequest & { unitId: string }) =>
      apiParsed(cardUnitSchema, endpoints.inventory.unitRelease(unitId), { method: 'POST', body }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: inventoryKeys.all }),
  });
}

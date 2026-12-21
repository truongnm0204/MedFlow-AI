import { keepPreviousData, useQuery } from '@tanstack/react-query';

import {
  fetchPharmacyInventoryBatches,
  fetchPharmacyInventoryReservations,
} from '../api/pharmacy-inventory.api';
import type {
  PharmacyInventoryBatchesQueryParams,
  PharmacyInventoryReservationsQueryParams,
} from '../types/pharmacy-inventory.types';

/** Query key theo contract: keyword + page + pageSize + cờ lọc. */
export function inventoryBatchesQueryKey(params?: PharmacyInventoryBatchesQueryParams) {
  return [
    'pharmacy',
    'inventory-batches',
    {
      keyword: params?.keyword ?? '',
      page: params?.page ?? 1,
      pageSize: params?.pageSize ?? 20,
      medicineId: params?.medicineId ?? null,
      includeBlocked: params?.includeBlocked ?? false,
      includeExpired: params?.includeExpired ?? false,
      expiringWithinDays: params?.expiringWithinDays ?? null,
    },
  ] as const;
}

export function usePharmacyInventoryBatches(
  params?: PharmacyInventoryBatchesQueryParams,
  enabled = true,
) {
  return useQuery({
    queryKey: inventoryBatchesQueryKey(params),
    queryFn: () => fetchPharmacyInventoryBatches(params),
    enabled,
    placeholderData: keepPreviousData,
    retry: false,
    staleTime: 15_000,
  });
}

export function inventoryReservationsQueryKey(params?: PharmacyInventoryReservationsQueryParams) {
  return [
    'pharmacy',
    'inventory-reservations',
    {
      keyword: params?.keyword ?? '',
      page: params?.page ?? 1,
      pageSize: params?.pageSize ?? 20,
    },
  ] as const;
}

export function usePharmacyInventoryReservations(
  params?: PharmacyInventoryReservationsQueryParams,
  enabled = true,
) {
  return useQuery({
    queryKey: inventoryReservationsQueryKey(params),
    queryFn: () => fetchPharmacyInventoryReservations(params),
    enabled,
    placeholderData: keepPreviousData,
    retry: false,
    staleTime: 15_000,
  });
}

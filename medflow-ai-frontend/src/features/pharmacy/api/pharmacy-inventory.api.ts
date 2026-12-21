import { apiClient } from '@/shared/lib/axios';

import type {
  PharmacyInventoryBatchesQueryParams,
  PharmacyInventoryBatchesResult,
  PharmacyInventoryReservationsQueryParams,
  PharmacyInventoryReservationsResult,
} from '../types/pharmacy-inventory.types';

import { extractPharmacyApiError } from './pharmacy.api';

/**
 * Lấy danh sách lô thuốc & hạn dùng (`GET /pharmacy/inventory/batches`).
 * Sắp xếp FEFO (expiryDate ASC) từ server; availableQuantity = onHand - reserved ACTIVE.
 */
export async function fetchPharmacyInventoryBatches(
  params?: PharmacyInventoryBatchesQueryParams,
): Promise<PharmacyInventoryBatchesResult> {
  try {
    const cleanParams: Record<string, string | number | boolean> = {
      page: params?.page ?? 1,
      pageSize: params?.pageSize ?? 20,
    };
    if (params?.keyword?.trim()) cleanParams.keyword = params.keyword.trim();
    if (params?.medicineId != null) cleanParams.medicineId = params.medicineId;
    if (params?.includeBlocked != null) cleanParams.includeBlocked = params.includeBlocked;
    if (params?.includeExpired != null) cleanParams.includeExpired = params.includeExpired;
    if (params?.expiringWithinDays != null) {
      cleanParams.expiringWithinDays = params.expiringWithinDays;
    }

    const { data } = await apiClient.get<PharmacyInventoryBatchesResult>(
      '/pharmacy/inventory/batches',
      { params: cleanParams },
    );
    return {
      items: data.items ?? [],
      totalCount: data.totalCount ?? 0,
      page: data.page ?? cleanParams.page,
      pageSize: data.pageSize ?? cleanParams.pageSize,
      generatedAtUtc: data.generatedAtUtc ?? null,
    };
  } catch (error) {
    throw extractPharmacyApiError(error, 'Không thể tải danh sách lô thuốc.');
  }
}

/**
 * Lấy danh sách tồn kho đang giữ chỗ (`GET /pharmacy/inventory/reservations`).
 * Chỉ reservation ACTIVE, sắp xếp expiresAt ASC.
 */
export async function fetchPharmacyInventoryReservations(
  params?: PharmacyInventoryReservationsQueryParams,
): Promise<PharmacyInventoryReservationsResult> {
  try {
    const cleanParams: Record<string, string | number> = {
      page: params?.page ?? 1,
      pageSize: params?.pageSize ?? 20,
    };
    if (params?.keyword?.trim()) cleanParams.keyword = params.keyword.trim();

    const { data } = await apiClient.get<PharmacyInventoryReservationsResult>(
      '/pharmacy/inventory/reservations',
      { params: cleanParams },
    );
    return {
      items: data.items ?? [],
      totalCount: data.totalCount ?? 0,
      page: data.page ?? cleanParams.page,
      pageSize: data.pageSize ?? cleanParams.pageSize,
      generatedAtUtc: data.generatedAtUtc ?? null,
    };
  } catch (error) {
    throw extractPharmacyApiError(error, 'Không thể tải danh sách tồn kho giữ chỗ.');
  }
}

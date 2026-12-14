import { apiClient } from '@/shared/lib/axios';

import type {
  DispenseContext,
  DispenseQueueQueryParams,
  DispenseQueueResult,
} from '../types/dispense-workbench.types';

import { extractPharmacyApiError } from './pharmacy.api';
import { contextResponseSchema, queueResponseSchema } from './dispense-workbench.schemas';
import { toContext, toQueueCounts, toQueueItem } from './dispense-workbench.normalizers';

/** GET /pharmacy/dispense-queue — lọc server theo tab + paymentStatus + ngày + từ khóa. */
export async function fetchDispenseQueue(
  params: DispenseQueueQueryParams,
): Promise<DispenseQueueResult> {
  const requestParams: Record<string, string | number | boolean> = {
    tab: params.tab,
    paymentStatus: params.paymentStatus ?? 'ALL',
    page: params.page ?? 1,
    pageSize: params.pageSize ?? 10,
    sort: params.sort ?? 'ticket',
  };
  if (params.tab === 'DA_PHAT') {
    requestParams.includeDispensedHistory = true;
  }
  if (params.date?.trim()) requestParams.date = params.date.trim();
  if (params.keyword?.trim()) requestParams.keyword = params.keyword.trim();

  try {
    const { data } = await apiClient.get<unknown>('/pharmacy/dispense-queue', {
      params: requestParams,
    });
    const parsed = queueResponseSchema.safeParse(data);
    if (!parsed.success) {
      throw new Error('Dữ liệu hàng đợi cấp phát không đúng contract.');
    }
    const items = parsed.data.items.map(toQueueItem).filter((item) => item.id.length > 0);
    return {
      items,
      counts: toQueueCounts(parsed.data.counts),
      totalCount: parsed.data.totalCount || items.length,
    };
  } catch (error) {
    throw extractPharmacyApiError(error, 'Không thể tải hàng đợi đơn cấp phát.');
  }
}

/** GET /pharmacy/dispense-context/{idOrCode} — nguồn duy nhất cho stepper + items FEFO. */
export async function fetchDispenseContext(idOrCode: string): Promise<DispenseContext> {
  const trimmed = idOrCode.trim();
  if (!trimmed) {
    throw new Error('Mã đơn thuốc không được để trống.');
  }

  try {
    const { data } = await apiClient.get<unknown>(
      `/pharmacy/dispense-context/${encodeURIComponent(trimmed)}`,
    );
    const parsed = contextResponseSchema.safeParse(data);
    if (!parsed.success) {
      throw new Error('Dữ liệu ngữ cảnh cấp phát không đúng contract.');
    }
    return toContext(parsed.data);
  } catch (error) {
    throw extractPharmacyApiError(error, 'Không thể tải ngữ cảnh cấp phát.');
  }
}

/** true khi mốc giữ chỗ đã qua (dùng đồng hồ server). */
export function isReservationExpired(expiresAt: string | null, nowMs: number): boolean {
  if (!expiresAt) return false;
  const parsed = new Date(expiresAt).getTime();
  return Number.isFinite(parsed) && parsed <= nowMs;
}

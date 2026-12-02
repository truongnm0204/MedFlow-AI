import { apiClient } from '@/shared/lib/axios';

import type { ReturnQueueSweepResultDto } from '../types/queue-policy.types';

/**
 * POST /admin/queue-entries/sweep-return
 * Quét các lượt đã đủ kết quả bắt buộc nhưng chưa có phiếu RETURN_CONSULTATION và chạy lại
 * enroller (idempotent). Hospital Admin / System Admin only.
 */
export async function sweepReturnQueueApi(): Promise<ReturnQueueSweepResultDto> {
  const { data } = await apiClient.post<ReturnQueueSweepResultDto>(
    '/admin/queue-entries/sweep-return',
  );
  return data;
}

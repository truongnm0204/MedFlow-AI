import { apiClient } from '@/shared/lib/axios';

import { normalizeVisitTimeline } from '../schemas/visit-timeline.schema';
import type { VisitTimelineDto } from '../types/visit-timeline.types';

/**
 * Đọc timeline chi tiết của lượt khám.
 *
 * PROVISIONAL: endpoint `GET /visits/{idOrCode}/timeline` và shape response chưa chốt với BE.
 * `apiClient` đã có base `/api/v1`, nên path ở đây KHÔNG lặp `/api/v1`.
 */
export async function fetchVisitTimelineApi(visitIdOrCode: string): Promise<VisitTimelineDto> {
  const cleanId = visitIdOrCode.trim();
  if (!cleanId) {
    throw new Error('Mã lượt khám không hợp lệ.');
  }

  const { data } = await apiClient.get<unknown>(`/visits/${encodeURIComponent(cleanId)}/timeline`);
  return normalizeVisitTimeline(data, cleanId);
}

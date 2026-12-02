import { apiClient } from '@/shared/lib/axios';

import { normalizeVisitTimeline } from '../schemas/visit-timeline.schema';
import type { VisitTimelineDto } from '../types/visit-timeline.types';

export type VisitTimelineAudience = 'patient' | 'reception' | 'doctor' | 'staff';

/**
 * BE chốt 4 alias cùng payload; FE dùng đúng path theo vai trò người xem.
 * `apiClient` đã có base `/api/v1` nên path ở đây KHÔNG lặp `/api/v1`.
 */
const TIMELINE_PATH_BY_AUDIENCE: Record<VisitTimelineAudience, (id: string) => string> = {
  patient: (id) => `/patients/me/visits/${id}/timeline`,
  reception: (id) => `/reception/visits/${id}/timeline`,
  doctor: (id) => `/doctor/visits/${id}/timeline`,
  staff: (id) => `/visits/${id}/timeline`,
};

export function visitTimelinePath(
  visitIdOrCode: string,
  audience: VisitTimelineAudience = 'staff',
): string {
  return TIMELINE_PATH_BY_AUDIENCE[audience](encodeURIComponent(visitIdOrCode));
}

/** Đọc timeline chi tiết của lượt khám theo đúng alias vai trò. */
export async function fetchVisitTimelineApi(
  visitIdOrCode: string,
  audience: VisitTimelineAudience = 'staff',
): Promise<VisitTimelineDto> {
  const cleanId = visitIdOrCode.trim();
  if (!cleanId) {
    throw new Error('Mã lượt khám không hợp lệ.');
  }

  const { data } = await apiClient.get<unknown>(visitTimelinePath(cleanId, audience));
  return normalizeVisitTimeline(data, cleanId);
}

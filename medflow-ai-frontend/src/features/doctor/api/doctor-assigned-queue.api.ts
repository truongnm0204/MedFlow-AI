import { apiClient } from '@/shared/lib/axios';

import type {
  DoctorAssignedQueueEntryDto,
  DoctorAssignedQueueQueryParams,
  DoctorAssignedQueueResponseDto,
  DoctorCallNextRequestPayload,
  DoctorCallNextResponseDto,
} from '../types/doctor-assigned-queue.types';
import { normalizeIsExaminationFeePaid } from '../utils/doctor-assigned-queue-entry';

function normalizeEntry(entry: DoctorAssignedQueueEntryDto): DoctorAssignedQueueEntryDto {
  if (typeof entry.isExaminationFeePaid === 'boolean') return entry;
  return {
    ...entry,
    isExaminationFeePaid: normalizeIsExaminationFeePaid(entry.isExaminationFeePaid),
  };
}

/** Chuẩn hóa additive: vắng/sai kiểu -> `null`; boolean giữ nguyên. */
function normalizeResponse(data: DoctorAssignedQueueResponseDto): DoctorAssignedQueueResponseDto {
  return {
    ...data,
    servicePoints: data.servicePoints.map((point) => ({
      ...point,
      entries: point.entries.map(normalizeEntry),
    })),
  };
}

/**
 * Lấy danh sách hàng đợi được phân công của Bác sĩ (`GET /doctor/assigned-queue`).
 */
export async function fetchDoctorAssignedQueue(
  params?: DoctorAssignedQueueQueryParams,
): Promise<DoctorAssignedQueueResponseDto> {
  const { data } = await apiClient.get<DoctorAssignedQueueResponseDto>(
    '/doctor/assigned-queue',
    params ? { params } : undefined,
  );
  return normalizeResponse(data);
}

export async function callNextDoctorPatient(
  servicePointId: string,
  payload?: DoctorCallNextRequestPayload,
): Promise<DoctorCallNextResponseDto> {
  const encoded = encodeURIComponent(servicePointId.trim());
  const body = payload?.notes !== undefined ? { notes: payload.notes } : {};
  const { data } = await apiClient.post<DoctorCallNextResponseDto>(
    `/queue/service-points/${encoded}/call-next`,
    body,
  );
  return data;
}

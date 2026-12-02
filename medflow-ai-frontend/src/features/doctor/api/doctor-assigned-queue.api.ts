import { apiClient } from '@/shared/lib/axios';

import type {
  CallQueueEntryResultDto,
  DoctorAssignedQueueEntryDto,
  DoctorAssignedQueueQueryParams,
  DoctorAssignedQueueResponseDto,
  DoctorCallNextRequestPayload,
  DoctorCallNextResponseDto,
} from '../types/doctor-assigned-queue.types';
import {
  normalizeIsExaminationFeePaid,
  normalizePresenceConfirmed,
} from '../utils/doctor-assigned-queue-entry';

function normalizeEntry(entry: DoctorAssignedQueueEntryDto): DoctorAssignedQueueEntryDto {
  return {
    ...entry,
    isExaminationFeePaid: normalizeIsExaminationFeePaid(entry.isExaminationFeePaid),
    presenceConfirmed: normalizePresenceConfirmed(entry.presenceConfirmed),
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

function readString(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value : null;
}

function readNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function readRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}

/** BE có thể trả thiếu field/null — chuẩn hóa phòng thủ, không ném lỗi hiển thị. */
export function normalizeCallQueueEntryResponse(raw: unknown): CallQueueEntryResultDto {
  const data = readRecord(raw);
  const patient = readRecord(data.patient);
  const room = readRecord(data.room);
  return {
    queueEntryId: readNumber(data.queueEntryId),
    status: readString(data.status) ?? 'CALLED',
    ticketNo: readString(data.ticketNo) ?? '',
    calledAt: readString(data.calledAt),
    patient: {
      patientId: readNumber(patient.patientId),
      name: readString(patient.name),
      patientCode: readString(patient.patientCode),
    },
    room: {
      name: readString(room.name),
      location: readString(room.location),
    },
    canCall: typeof data.canCall === 'boolean' ? data.canCall : null,
    disabledReason: readString(data.disabledReason),
  };
}

/** Gọi thủ công một lượt cụ thể (`POST /queue-entries/{idOrCode}/call`). */
export async function callQueueEntry(
  idOrCode: string,
  note?: string | null,
): Promise<CallQueueEntryResultDto> {
  const encoded = encodeURIComponent(idOrCode.trim());
  const trimmedNote = note?.trim();
  const body = trimmedNote ? { note: trimmedNote } : {};
  const { data } = await apiClient.post<unknown>(`/queue-entries/${encoded}/call`, body);
  return normalizeCallQueueEntryResponse(data);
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

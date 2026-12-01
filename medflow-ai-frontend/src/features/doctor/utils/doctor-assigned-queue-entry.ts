import { getErrorMessage } from '@/shared/lib/get-error-message';

import type { DoctorAssignedQueueEntryDto } from '../types/doctor-assigned-queue.types';
import type { DoctorQueueBadgeTone } from './doctor-assigned-queue-meta';

/**
 * A4/A5 chưa final: các field dưới đây là contract DỰ KIẾN Back-end sẽ trả.
 * Normalizer đọc defensive nhiều tên field để không vỡ UI khi contract chốt khác tên.
 */
const ENTRY_DATE_FIELDS = [
  'queueDate',
  'appointmentDate',
  'scheduledDate',
  'visitDate',
  'serviceDate',
  'scheduledAt',
] as const;

const NOT_CHECKED_IN_PRESENCE_STATES = new Set([
  'NOT_ARRIVED',
  'BOOKED',
  'SCHEDULED',
  'EXPECTED',
  'WAITING_CHECK_IN',
]);

const CHECKED_IN_PRESENCE_STATES = new Set(['PRESENT', 'ARRIVED', 'CHECKED_IN', 'LEFT']);

const NOT_CHECKED_IN_STATUSES = new Set([
  'BOOKED',
  'SCHEDULED',
  'EXPECTED',
  'NOT_ARRIVED',
  'WAITING_CHECK_IN',
]);

const WAITING_STATUSES = new Set(['WAITING', 'READY']);

export const PATIENT_NOT_CHECKED_IN_CODE = 'PATIENT_NOT_CHECKED_IN';
export const PATIENT_NOT_CHECKED_IN_MESSAGE = 'Bệnh nhân chưa check-in tại quầy tiếp đón';
export const APPOINTMENT_NOT_CHECKED_IN_LABEL = 'Đã hẹn – chưa đến quầy';
export const WAITING_TO_BE_CALLED_LABEL = 'Chờ gọi';

function normalizeCode(value: string | null | undefined): string {
  return (value ?? '').trim().toUpperCase().replace(/[- ]/g, '_');
}

function readEntryField(entry: DoctorAssignedQueueEntryDto, field: string): unknown {
  return (entry as unknown as Record<string, unknown>)[field];
}

/**
 * Xác định bệnh nhân đã check-in tại quầy chưa.
 * Thứ tự ưu tiên: cờ boolean rõ ràng -> presenceState/presenceStatus -> status -> checkedInAt -> visitType.
 * A4/A5 có thể trả `checkedIn`, `presenceState`; DTO hiện tại chỉ có `presenceStatus` + `checkedInAt`.
 */
export function isEntryCheckedIn(entry: DoctorAssignedQueueEntryDto): boolean {
  const explicit = entry.checkedIn ?? entry.isCheckedIn;
  if (typeof explicit === 'boolean') return explicit;

  const presence = normalizeCode(entry.presenceState ?? entry.presenceStatus);
  if (presence) {
    if (NOT_CHECKED_IN_PRESENCE_STATES.has(presence)) return false;
    if (CHECKED_IN_PRESENCE_STATES.has(presence)) return true;
  }

  const status = normalizeCode(entry.status);
  if (NOT_CHECKED_IN_STATUSES.has(status)) return false;
  if (status === 'CHECKED_IN' || status === 'ARRIVED') return true;

  if (entry.checkedInAt?.trim()) return true;

  // Walk-in không có lịch hẹn nên mặc định đã có mặt; lịch hẹn thiếu mọi dấu hiệu check-in thì coi là chưa đến.
  return entry.visitType === 'WALK_IN';
}

export function entryStatusMeta(entry: DoctorAssignedQueueEntryDto): {
  label: string;
  tone: DoctorQueueBadgeTone;
} {
  if (WAITING_STATUSES.has(normalizeCode(entry.status)) && !isEntryCheckedIn(entry)) {
    return { label: APPOINTMENT_NOT_CHECKED_IN_LABEL, tone: 'amber' };
  }

  switch (normalizeCode(entry.status)) {
    case 'CALLED':
      return { label: 'Đã gọi vào', tone: 'sky' };
    case 'IN_PROGRESS':
      return { label: 'Đang khám', tone: 'emerald' };
    case 'COMPLETED':
      return { label: 'Hoàn tất', tone: 'slate' };
    case 'SKIPPED':
      return { label: 'Qua lượt', tone: 'rose' };
    case 'WAITING':
    case 'READY':
    default:
      return isEntryCheckedIn(entry)
        ? { label: WAITING_TO_BE_CALLED_LABEL, tone: 'amber' }
        : { label: APPOINTMENT_NOT_CHECKED_IN_LABEL, tone: 'amber' };
  }
}

function extractDatePart(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;

  const isoDate = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoDate) return `${isoDate[1]}-${isoDate[2]}-${isoDate[3]}`;

  const vnDate = trimmed.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (vnDate) return `${vnDate[3]}-${vnDate[2]}-${vnDate[1]}`;

  return null;
}

/** Ngày của từng dòng; fallback về ngày chung của trang khi entry không có field ngày. */
export function resolveEntryQueueDate(
  entry: DoctorAssignedQueueEntryDto,
  fallbackQueueDate?: string | null,
): string | null {
  for (const field of ENTRY_DATE_FIELDS) {
    const datePart = extractDatePart(readEntryField(entry, field));
    if (datePart) return datePart;
  }
  return fallbackQueueDate?.trim() || null;
}

/** `2026-11-07` -> `07/11/2026`; giá trị không phải ngày (vd "Hôm nay") giữ nguyên. */
export function formatQueueDateLabel(value: string | null | undefined): string {
  if (!value) return '—';
  const datePart = extractDatePart(value);
  if (!datePart) return value;
  const [year, month, day] = datePart.split('-');
  return `${day}/${month}/${year}`;
}

interface ProblemDetailsWithCode {
  code?: unknown;
}

/** Đọc `error.response.data.code` (không parse chuỗi detail) để map 409 PATIENT_NOT_CHECKED_IN. */
export function resolveQueueActionErrorMessage(error: unknown, fallback: string): string {
  const response = (error as { response?: { status?: number; data?: unknown } } | null)?.response;
  const data = response?.data;
  if (
    response?.status === 409 &&
    data &&
    typeof data === 'object' &&
    (data as ProblemDetailsWithCode).code === PATIENT_NOT_CHECKED_IN_CODE
  ) {
    return PATIENT_NOT_CHECKED_IN_MESSAGE;
  }
  return getErrorMessage(error, fallback);
}

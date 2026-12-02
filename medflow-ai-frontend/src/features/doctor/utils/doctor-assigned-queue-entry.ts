import { getErrorMessage } from '@/shared/lib/get-error-message';

import type { DoctorAssignedQueueEntryDto } from '../types/doctor-assigned-queue.types';
import type { DoctorQueueBadgeTone } from './doctor-assigned-queue-meta';

/**
 * Contract A4 đã chốt: AssignedPatientEntryDto có field `date` (yyyy-MM-dd).
 * `queueDate`/`scheduledAt` chỉ còn là fallback tối thiểu cho dữ liệu cũ.
 */
const ENTRY_DATE_FIELDS = ['date', 'queueDate', 'scheduledAt'] as const;

const NOT_CHECKED_IN_PRESENCE_STATES: Record<string, true> = { NOT_ARRIVED: true };
const CHECKED_IN_PRESENCE_STATES: Record<string, true> = { PRESENT: true, LEFT: true };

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
 * Contract A4: trạng thái giữ STT nhưng chưa đến là `RESERVED_NOT_ARRIVED`.
 * Fallback tối thiểu: presenceStatus + checkedInAt chỉ dùng khi status không quyết định được.
 */
export function isEntryCheckedIn(entry: DoctorAssignedQueueEntryDto): boolean {
  const status = normalizeCode(entry.status);
  if (status === 'RESERVED_NOT_ARRIVED') return false;
  if (status === 'CHECKED_IN' || status === 'ARRIVED') return true;

  const presence = normalizeCode(entry.presenceStatus);
  if (presence) {
    if (NOT_CHECKED_IN_PRESENCE_STATES[presence]) return false;
    if (CHECKED_IN_PRESENCE_STATES[presence]) return true;
  }

  if (entry.checkedInAt?.trim()) return true;

  // Walk-in không có lịch hẹn nên mặc định đã có mặt; lịch hẹn thiếu mọi dấu hiệu check-in thì coi là chưa đến.
  return entry.visitType === 'WALK_IN';
}

export function entryStatusMeta(entry: DoctorAssignedQueueEntryDto): {
  label: string;
  tone: DoctorQueueBadgeTone;
} {
  switch (normalizeCode(entry.status)) {
    case 'RESERVED_NOT_ARRIVED':
      return { label: APPOINTMENT_NOT_CHECKED_IN_LABEL, tone: 'amber' };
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

export interface ExaminationFeeBadgeMeta {
  label: string;
  tone: DoctorQueueBadgeTone;
}

/**
 * BE additive: chỉ nhận boolean thật. Field vắng hoặc sai kiểu -> `null`
 * (không được mặc định `false`, vì BE chưa merge sẽ khiến mọi ca bị gắn badge sai).
 */
export function normalizeIsExaminationFeePaid(value: unknown): boolean | null {
  return typeof value === 'boolean' ? value : null;
}

/**
 * Badge thông tin phí khám cho hàng đợi/bàn khám (chỉ hiển thị, không khóa hành động):
 * - `isExaminationFeePaid === false` -> "Chưa trả phí khám"
 * - cờ vắng/không rõ + `unpaidAmount > 0` -> "Còn nợ phí khám"
 * - `true` hoặc không có dữ liệu -> không badge
 */
export function resolveExaminationFeeBadge(
  isExaminationFeePaid: unknown,
  unpaidAmount?: unknown,
): ExaminationFeeBadgeMeta | null {
  const feePaid = normalizeIsExaminationFeePaid(isExaminationFeePaid);
  if (feePaid === false) return { label: 'Chưa trả phí khám', tone: 'amber' };
  if (feePaid === null && typeof unpaidAmount === 'number' && unpaidAmount > 0) {
    return { label: 'Còn nợ phí khám', tone: 'amber' };
  }
  return null;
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

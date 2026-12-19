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
    case 'CANCELLED':
      return { label: 'Đã hủy', tone: 'rose' };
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

/** BE additive `presenceConfirmed`: chỉ nhận boolean thật; vắng/sai kiểu -> `null` (legacy). */
export function normalizePresenceConfirmed(value: unknown): boolean | null {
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
  detail?: unknown;
  error?: unknown;
  message?: unknown;
}

interface ErrorWithResponse {
  message?: unknown;
  response?: { status?: number; data?: unknown };
}

export const QUEUE_NOT_CALLABLE_CODE = 'QUEUE_NOT_CALLABLE';
export const QUEUE_EXAM_FEE_UNPAID_CODE = 'QUEUE_EXAM_FEE_UNPAID';
export const QUEUE_PRESENCE_REQUIRED_CODE = 'QUEUE_PRESENCE_REQUIRED';
export const DOCTOR_DAILY_CAPACITY_REACHED_CODE = 'DOCTOR_DAILY_CAPACITY_REACHED';
export const DOCTOR_SHIFT_CAPACITY_REACHED_CODE = 'DOCTOR_SHIFT_CAPACITY_REACHED';

/** Fallback tiếng Việt khi 409 capacity không kèm detail đọc được (detail BE vẫn được ưu tiên). */
export const DOCTOR_CAPACITY_REACHED_FALLBACK_MESSAGE =
  'Phòng/bác sĩ đã đạt sức chứa tối đa — không thể gọi thêm.';

const CAPACITY_ERROR_CODES: Record<string, true> = {
  [DOCTOR_DAILY_CAPACITY_REACHED_CODE]: true,
  [DOCTOR_SHIFT_CAPACITY_REACHED_CODE]: true,
};

function readProblemDetailsParts(error: unknown): {
  status: number | null;
  code: string | null;
  detail: string;
} {
  const errorRecord =
    error !== null && typeof error === 'object' ? (error as ErrorWithResponse) : null;
  const response = errorRecord?.response;
  const data = response?.data;
  const problem =
    data !== null && typeof data === 'object' ? (data as ProblemDetailsWithCode) : null;
  const code = typeof problem?.code === 'string' ? problem.code.trim() : null;
  const detailRaw = problem ? (problem.detail ?? problem.error ?? problem.message) : null;
  return {
    status: typeof response?.status === 'number' ? response.status : null,
    code,
    detail: typeof detailRaw === 'string' ? detailRaw : '',
  };
}

/**
 * Thông điệp capacity cho luồng gọi số: ưu tiên `detail` tiếng Việt của BE
 * (đã kèm số đã dùng/giới hạn, bỏ tiền tố `[CODE]`); fallback câu chung khi detail rỗng.
 * Trả `null` khi lỗi không phải 409 capacity (mã `code` hoặc detail không khớp).
 */
export function resolveCapacityCallErrorMessage(error: unknown): string | null {
  const { status, code, detail } = readProblemDetailsParts(error);
  if (status !== 409) return null;

  const isCapacityCode = code !== null && CAPACITY_ERROR_CODES[code] === true;
  const isCapacityDetail = /sức chứa tối đa/i.test(detail);
  if (!isCapacityCode && !isCapacityDetail) return null;

  if (detail.trim()) {
    const prefix = code ? `[${code}]` : null;
    const stripped =
      prefix && detail.startsWith(prefix) ? detail.slice(prefix.length).trim() : detail.trim();
    if (stripped) return stripped;
  }
  return DOCTOR_CAPACITY_REACHED_FALLBACK_MESSAGE;
}

export const MANUAL_CALL_QUEUE_NOT_CALLABLE_MESSAGE =
  'Lượt này không thể gọi (đã gọi/đang khám/đã xong).';
export const MANUAL_CALL_EXAM_FEE_UNPAID_MESSAGE = 'Bệnh nhân chưa thanh toán phí khám.';
export const MANUAL_CALL_FORBIDDEN_MESSAGE = 'Bạn không phụ trách phòng của lượt này.';
export const MANUAL_CALL_PRESENCE_REQUIRED_MESSAGE = 'Cần xác nhận có mặt trước khi gọi.';

export const MANUAL_CALL_FEE_UNPAID_DISABLED_REASON = 'Bệnh nhân chưa thanh toán phí khám';
export const MANUAL_CALL_PRESENCE_UNCONFIRMED_DISABLED_REASON =
  MANUAL_CALL_PRESENCE_REQUIRED_MESSAGE;
export const MANUAL_CALL_NOTE_MAX_LENGTH = 500;

const MANUAL_CALL_ALLOWED_STATUSES: Record<string, true> = {
  WAITING: true,
  READY: true,
};

const MANUAL_CALL_BLOCKED_STATUS_REASONS: Record<string, string> = {
  CALLED: 'Lượt đã gọi',
  IN_CONSULTATION: 'Đang khám',
  IN_PROGRESS: 'Đang khám',
  COMPLETED: 'Đã xong',
  CANCELLED: 'Đã hủy',
  SKIPPED: 'Qua lượt',
  RESERVED_NOT_ARRIVED: 'Chưa đến quầy',
};

/**
 * PM: phí khám `false` chặn trước (lý do phí), sau đó nút chỉ bật khi status WAITING/READY.
 * `isExaminationFeePaid === null` nghĩa là BE cũ chưa trả field -> không chặn (server vẫn chặn).
 */
export function resolveManualCallAvailability(entry: DoctorAssignedQueueEntryDto): {
  canCall: boolean;
  disabledReason: string | null;
} {
  if (normalizeIsExaminationFeePaid(entry.isExaminationFeePaid) === false) {
    return { canCall: false, disabledReason: MANUAL_CALL_FEE_UNPAID_DISABLED_REASON };
  }
  const queueType = normalizeCode(entry.queueType);
  const isReturnQueueType = queueType === 'AUTO_RETURN' || queueType === 'RETURN_CONSULTATION';
  if (isReturnQueueType && normalizePresenceConfirmed(entry.presenceConfirmed) === false) {
    return {
      canCall: false,
      disabledReason: MANUAL_CALL_PRESENCE_UNCONFIRMED_DISABLED_REASON,
    };
  }
  const status = normalizeCode(entry.status);
  if (!MANUAL_CALL_ALLOWED_STATUSES[status]) {
    return {
      canCall: false,
      disabledReason: MANUAL_CALL_BLOCKED_STATUS_REASONS[status] ?? 'Không thể gọi lượt này',
    };
  }
  return { canCall: true, disabledReason: null };
}

/** Map lỗi gọi thủ công theo `error.response.data.code`; 403 không có code nên map theo status. */
export function resolveManualCallErrorMessage(error: unknown): string {
  const errorRecord =
    error !== null && typeof error === 'object' ? (error as ErrorWithResponse) : null;
  const response = errorRecord?.response;
  const data = response?.data;
  const problem =
    data !== null && typeof data === 'object' ? (data as ProblemDetailsWithCode) : null;
  const code = problem?.code;
  const responseDetail = problem
    ? String(problem.detail ?? problem.error ?? problem.message ?? '')
    : '';
  const rawMessage = errorRecord?.message;
  const detail = [
    typeof rawMessage === 'string' ? rawMessage : '',
    responseDetail,
    getErrorMessage(error, ''),
  ].join(' ');

  if (code === QUEUE_PRESENCE_REQUIRED_CODE || /chưa xác nhận có mặt/i.test(detail)) {
    return MANUAL_CALL_PRESENCE_REQUIRED_MESSAGE;
  }
  if (response?.status === 409) {
    if (code === QUEUE_NOT_CALLABLE_CODE) return MANUAL_CALL_QUEUE_NOT_CALLABLE_MESSAGE;
    if (code === QUEUE_EXAM_FEE_UNPAID_CODE) return MANUAL_CALL_EXAM_FEE_UNPAID_MESSAGE;
    const capacityMessage = resolveCapacityCallErrorMessage(error);
    if (capacityMessage) return capacityMessage;
  }
  if (response?.status === 403) return MANUAL_CALL_FORBIDDEN_MESSAGE;
  return getErrorMessage(error, 'Không thể gọi bệnh nhân.');
}

/** Đọc `error.response.data.code` (không parse chuỗi detail) để map 409 PATIENT_NOT_CHECKED_IN. */
export function resolveQueueActionErrorMessage(error: unknown, fallback: string): string {
  const errorRecord =
    error !== null && typeof error === 'object' ? (error as ErrorWithResponse) : null;
  const response = errorRecord?.response;
  const data = response?.data;
  const problem =
    data !== null && typeof data === 'object' ? (data as ProblemDetailsWithCode) : null;
  if (response?.status === 409 && problem?.code === PATIENT_NOT_CHECKED_IN_CODE) {
    return PATIENT_NOT_CHECKED_IN_MESSAGE;
  }
  if (
    problem?.code === QUEUE_PRESENCE_REQUIRED_CODE ||
    /chưa xác nhận có mặt/i.test(getErrorMessage(error, ''))
  ) {
    return MANUAL_CALL_PRESENCE_REQUIRED_MESSAGE;
  }
  const capacityMessage = resolveCapacityCallErrorMessage(error);
  if (capacityMessage) return capacityMessage;
  return getErrorMessage(error, fallback);
}

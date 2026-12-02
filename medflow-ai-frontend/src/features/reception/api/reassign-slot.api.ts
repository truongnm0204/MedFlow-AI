import { AxiosError } from 'axios';

import { apiClient } from '@/shared/lib/axios';
import { getErrorMessage } from '@/shared/lib/get-error-message';
import type { ServicePriceSource } from '@/shared/types/service-price.types';

import type {
  AlternativeSlot,
  CancelAppointmentResult,
  ReassignSlotResult,
} from '../types/reassign-slot.types';

function normalizeIdOrCode(idOrCode: string | number): string {
  const clean = String(idOrCode ?? '').trim();
  if (!clean) {
    throw new Error('Mã lịch hẹn không hợp lệ.');
  }
  return clean;
}

/** HH:mm từ chuỗi ISO hoặc "HH:mm[:ss]"; giữ nguyên nếu không nhận dạng được. */
export function formatAlternativeSlotTime(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const value = raw.trim();
  if (!value) return null;

  const isoMatch = /T(\d{2}):(\d{2})/.exec(value);
  if (isoMatch) return `${isoMatch[1]}:${isoMatch[2]}`;

  const hhmm = /^(\d{1,2}):(\d{2})/.exec(value);
  if (hhmm) return `${hhmm[1].padStart(2, '0')}:${hhmm[2]}`;

  return value;
}

function pickString(record: AlternativeSlotDto, key: keyof AlternativeSlotDto): string | null {
  const value = record[key];
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function pickId(raw: unknown): number | string | undefined {
  return typeof raw === 'number' || typeof raw === 'string' ? raw : undefined;
}

function pickCapacity(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) return Math.max(0, raw);
  if (typeof raw === 'string' && raw.trim()) {
    const parsed = Number(raw);
    if (Number.isFinite(parsed)) return Math.max(0, parsed);
  }
  return null;
}

function normalizeShift(raw: string | null): 'MORNING' | 'AFTERNOON' | null {
  const normalized = raw?.toUpperCase();
  return normalized === 'MORNING' || normalized === 'AFTERNOON' ? normalized : null;
}

function pickPrice(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0) return raw;
  if (typeof raw === 'string' && raw.trim()) {
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed >= 0) return parsed;
  }
  return null;
}

function normalizePriceSource(raw: string | null): ServicePriceSource | null {
  return raw === 'SERVICE_DEFAULT' || raw === 'DOCTOR_SERVICE' ? raw : null;
}

interface AlternativeSlotDto {
  slotId?: unknown;
  doctorId?: unknown;
  doctorName?: unknown;
  roomCode?: unknown;
  roomName?: unknown;
  startsAt?: unknown;
  timeRange?: unknown;
  shift?: unknown;
  remainingSlots?: unknown;
  /** Field cũ trước contract provisional — chỉ dùng fallback. */
  remainingCapacity?: unknown;
  /** PROVISIONAL: giá khám của bác sĩ tại slot. */
  price?: unknown;
  priceAmount?: unknown;
  doctorPrice?: unknown;
  priceSource?: unknown;
}

function normalizeAlternativeSlot(raw: unknown): AlternativeSlot | null {
  if (typeof raw !== 'object' || raw === null) return null;

  const dto = raw as AlternativeSlotDto;
  if (typeof dto.slotId !== 'number' && typeof dto.slotId !== 'string') return null;

  const doctorName = pickString(dto, 'doctorName');
  if (!doctorName) return null;

  const startsAtLabel = formatAlternativeSlotTime(dto.startsAt);
  const startTimeLabel = startsAtLabel ?? formatAlternativeSlotTime(dto.timeRange) ?? '';
  const timeRange = pickString(dto, 'timeRange') ?? startTimeLabel;

  return {
    slotId: dto.slotId,
    doctorId: pickId(dto.doctorId) ?? null,
    doctorName,
    roomCode: pickString(dto, 'roomCode'),
    roomName: pickString(dto, 'roomName'),
    startsAt: pickString(dto, 'startsAt'),
    startTimeLabel,
    timeRange,
    shift: normalizeShift(pickString(dto, 'shift')),
    remainingSlots: pickCapacity(dto.remainingSlots ?? dto.remainingCapacity),
    price: pickPrice(dto.price ?? dto.priceAmount ?? dto.doctorPrice),
    priceSource: normalizePriceSource(pickString(dto, 'priceSource')),
  };
}

/**
 * Chấp nhận cả `{ slots: [...] }` và mảng trực tiếp. Slot thiếu `slotId`/`doctorName` bị bỏ qua
 * thay vì render dòng hỏng.
 */
export function normalizeAlternativeSlots(payload: unknown): AlternativeSlot[] {
  const wrappedSlots = (payload as { slots?: unknown } | null)?.slots;
  const list = Array.isArray(payload) ? payload : Array.isArray(wrappedSlots) ? wrappedSlots : [];

  return list
    .map(normalizeAlternativeSlot)
    .filter((slot): slot is AlternativeSlot => slot !== null)
    .sort((a, b) => a.startTimeLabel.localeCompare(b.startTimeLabel));
}

/** GET /reception/appointments/{idOrCode}/alternative-slots */
export async function fetchAlternativeSlots(idOrCode: string | number): Promise<AlternativeSlot[]> {
  const id = normalizeIdOrCode(idOrCode);
  const { data } = await apiClient.get<unknown>(
    `/reception/appointments/${encodeURIComponent(id)}/alternative-slots`,
  );
  return normalizeAlternativeSlots(data);
}

interface ReassignSlotResponseDto {
  appointmentId?: unknown;
  appointmentCode?: unknown;
  newAppointmentId?: unknown;
  newAppointmentCode?: unknown;
  targetSlotId?: unknown;
  newSlotId?: unknown;
  doctorId?: unknown;
  doctorName?: unknown;
  roomCode?: unknown;
  roomName?: unknown;
  startsAt?: unknown;
  timeRange?: unknown;
  status?: unknown;
  message?: unknown;
  /** PROVISIONAL: giá khám mới nếu BE trả kèm. */
  price?: unknown;
  priceAmount?: unknown;
  priceSource?: unknown;
}

/**
 * POST /reception/appointments/{idOrCode}/reassign-slot
 * Lỗi phân nhánh theo `code` trong ProblemDetails (xem `REASSIGN_CODE_MESSAGES`).
 */
export async function reassignAppointmentSlot(
  idOrCode: string | number,
  input: { targetSlotId: number | string; reason: string },
): Promise<Omit<ReassignSlotResult, 'slot'>> {
  const id = normalizeIdOrCode(idOrCode);
  const { data } = await apiClient.post<unknown>(
    `/reception/appointments/${encodeURIComponent(id)}/reassign-slot`,
    {
      targetSlotId: input.targetSlotId,
      reason: input.reason,
    },
  );

  const payload =
    typeof data === 'object' && data !== null ? (data as ReassignSlotResponseDto) : {};
  return {
    appointmentId: pickId(payload.appointmentId),
    appointmentCode:
      typeof payload.appointmentCode === 'string' && payload.appointmentCode.trim()
        ? payload.appointmentCode.trim()
        : undefined,
    newAppointmentId: pickId(payload.newAppointmentId),
    newAppointmentCode:
      typeof payload.newAppointmentCode === 'string' && payload.newAppointmentCode.trim()
        ? payload.newAppointmentCode.trim()
        : undefined,
    targetSlotId: pickId(payload.targetSlotId),
    newSlotId: pickId(payload.newSlotId),
    doctorId: pickId(payload.doctorId),
    doctorName:
      typeof payload.doctorName === 'string' && payload.doctorName.trim()
        ? payload.doctorName.trim()
        : undefined,
    roomCode:
      typeof payload.roomCode === 'string' && payload.roomCode.trim()
        ? payload.roomCode.trim()
        : undefined,
    roomName:
      typeof payload.roomName === 'string' && payload.roomName.trim()
        ? payload.roomName.trim()
        : undefined,
    startsAt:
      typeof payload.startsAt === 'string' && payload.startsAt.trim()
        ? payload.startsAt.trim()
        : undefined,
    timeRange:
      typeof payload.timeRange === 'string' && payload.timeRange.trim()
        ? payload.timeRange.trim()
        : undefined,
    status:
      typeof payload.status === 'string' && payload.status.trim()
        ? payload.status.trim()
        : undefined,
    message: typeof payload.message === 'string' ? payload.message : undefined,
    price: pickPrice(payload.price ?? payload.priceAmount),
    priceSource: normalizePriceSource(
      typeof payload.priceSource === 'string' ? payload.priceSource : null,
    ),
  };
}

/** POST /reception/appointments/{idOrCode}/cancel — 409 nếu đã check-in/quá trạng thái. */
export async function cancelReceptionAppointment(
  idOrCode: string | number,
  input: { reason: string },
): Promise<CancelAppointmentResult> {
  const id = normalizeIdOrCode(idOrCode);
  const { data } = await apiClient.post<unknown>(
    `/reception/appointments/${encodeURIComponent(id)}/cancel`,
    { reason: input.reason },
  );

  const payload = typeof data === 'object' && data !== null ? (data as { message?: unknown }) : {};
  return {
    message:
      typeof payload.message === 'string' && payload.message.trim()
        ? payload.message.trim()
        : undefined,
  };
}

const GENERIC_AXIOS_MESSAGE = /^Request failed with status code/i;

interface ProblemDetailsWithCode {
  code?: unknown;
  errorCode?: unknown;
}

/** ProblemDetails FINAL: `{ status, title, detail, code }`. `code` là field máy đọc. */
export function getApiErrorCode(error: unknown): string | null {
  if (!(error instanceof AxiosError)) return null;
  const data = error.response?.data;
  if (typeof data !== 'object' || data === null) return null;

  const payload = data as ProblemDetailsWithCode;
  for (const candidate of [payload.code, payload.errorCode]) {
    if (typeof candidate === 'string' && candidate.trim()) return candidate.trim();
  }
  return null;
}

/** Thông điệp theo `code` của reassign/alternative-slots; detail BE là fallback sau cùng. */
const REASSIGN_CODE_MESSAGES: Readonly<Record<string, string>> = {
  REASSIGN_REASON_REQUIRED: 'Vui lòng chọn hoặc nhập lý do đổi lịch hẹn.',
  REASSIGN_REASON_TOO_LONG: 'Lý do đổi lịch hẹn quá dài.',
  REASSIGN_INVALID_TARGET: 'Khung giờ được chọn không hợp lệ.',
  REASSIGN_TARGET_WRONG_HOSPITAL: 'Khung giờ không thuộc cơ sở y tế hiện tại.',
  REASSIGN_DIFFERENT_SERVICE: 'Khung giờ không cùng dịch vụ với lịch hẹn.',
  REASSIGN_DIFFERENT_DAY: 'Chỉ được đổi trong cùng ngày hẹn.',
  REASSIGN_SLOT_STARTED: 'Khung giờ đã bắt đầu, không thể đổi sang.',
  REASSIGN_SAME_DOCTOR: 'Khung giờ thuộc cùng bác sĩ hiện tại. Vui lòng chọn bác sĩ khác.',
  REASSIGN_DOCTOR_UNAUTHORIZED: 'Bác sĩ của khung giờ chưa được phân quyền dịch vụ này.',
  APPOINTMENT_NOT_FOUND: 'Không tìm thấy lịch hẹn.',
  REASSIGN_TARGET_NOT_FOUND: 'Không tìm thấy khung giờ đã chọn.',
  REASSIGN_SLOT_CLOSED: 'Khung giờ đã đóng.',
  REASSIGN_SLOT_UNAVAILABLE: 'Khung giờ không còn khả dụng.',
  REASSIGN_SLOT_FULL: 'Khung giờ đã đầy. Vui lòng chọn khung giờ khác.',
  REASSIGN_ALREADY_CHECKED_IN: 'Lịch hẹn đã check-in, không thể đổi.',
  REASSIGN_SOURCE_NOT_MODIFIABLE: 'Lịch hẹn hiện không thể đổi (đã check-in, huỷ hoặc hoàn tất).',
  REASSIGN_SOURCE_CHANGED: 'Lịch hẹn vừa thay đổi. Vui lòng tải lại.',
  REASSIGN_SOURCE_INVALID: 'Lịch hẹn không còn khả dụng để đổi.',
  REASSIGN_CONCURRENT: 'Có người vừa thao tác cùng lịch hẹn. Vui lòng thử lại.',
};

const CANCEL_CODE_MESSAGES: Readonly<Record<string, string>> = {
  CANCEL_REASON_REQUIRED: 'Vui lòng nhập lý do huỷ.',
  CANCEL_REASON_TOO_LONG: 'Lý do huỷ tối đa 500 ký tự.',
  APPOINTMENT_NOT_FOUND: 'Không tìm thấy lịch hẹn.',
  CANCEL_CHECKED_IN: 'Lịch hẹn đã check-in, không thể huỷ.',
  CANCEL_STATUS_INVALID: 'Lịch hẹn không ở trạng thái có thể huỷ.',
  CANCEL_QUEUE_ACTIVE: 'Bệnh nhân đang chờ hoặc hàng đợi đang hoạt động, không thể huỷ.',
  CANCEL_ALREADY_CANCELLED: 'Lịch hẹn đã được huỷ trước đó.',
  CANCEL_CONCURRENT: 'Có người vừa thao tác cùng lịch hẹn. Vui lòng thử lại.',
};

function statusFallbackMessage(
  status: number | undefined,
  scope: 'reassign' | 'cancel',
): string | null {
  if (scope === 'cancel') {
    if (status === 400) return 'Lý do huỷ không hợp lệ. Vui lòng nhập từ 1 đến 500 ký tự.';
    if (status === 404) return 'Không tìm thấy lịch hẹn.';
    if (status === 409) return 'Lịch hẹn không ở trạng thái có thể huỷ.';
    return null;
  }
  if (status === 404) return 'Không tìm thấy lịch hẹn hoặc khung giờ tại cơ sở này.';
  if (status === 400) return 'Yêu cầu đổi lịch hẹn không hợp lệ.';
  if (status === 409) return 'Khung giờ không còn khả dụng. Vui lòng chọn khung giờ khác.';
  return null;
}

/** Message tiếng Việt cho lỗi đổi ca — ưu tiên `code`, rồi detail BE, rồi HTTP status. */
export function resolveReassignRequestError(error: unknown): string {
  if (error instanceof AxiosError) {
    const code = getApiErrorCode(error);
    if (code && REASSIGN_CODE_MESSAGES[code]) return REASSIGN_CODE_MESSAGES[code];

    const fromServer = getErrorMessage(error, '');
    if (fromServer && !GENERIC_AXIOS_MESSAGE.test(fromServer)) {
      return fromServer;
    }
    const fallback = statusFallbackMessage(error.response?.status, 'reassign');
    if (fallback) return fallback;
  }
  return getErrorMessage(error, 'Không thể đổi lịch hẹn. Vui lòng thử lại.');
}

/** Message tiếng Việt cho lỗi huỷ lịch tại quầy — ưu tiên `code`. */
export function resolveCancelRequestError(error: unknown): string {
  if (error instanceof AxiosError) {
    const code = getApiErrorCode(error);
    if (code && CANCEL_CODE_MESSAGES[code]) return CANCEL_CODE_MESSAGES[code];

    const fromServer = getErrorMessage(error, '');
    if (fromServer && !GENERIC_AXIOS_MESSAGE.test(fromServer)) {
      return fromServer;
    }
    const fallback = statusFallbackMessage(error.response?.status, 'cancel');
    if (fallback) return fallback;
  }
  return getErrorMessage(error, 'Không thể huỷ lịch hẹn. Vui lòng thử lại.');
}

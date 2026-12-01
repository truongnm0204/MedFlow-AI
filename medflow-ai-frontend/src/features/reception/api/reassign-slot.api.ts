import { AxiosError } from 'axios';

import { apiClient } from '@/shared/lib/axios';
import { getErrorMessage } from '@/shared/lib/get-error-message';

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

function pickCapacity(raw: unknown): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) return Math.max(0, raw);
  if (typeof raw === 'string' && raw.trim()) {
    const parsed = Number(raw);
    if (Number.isFinite(parsed)) return Math.max(0, parsed);
  }
  return 0;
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
    doctorId:
      typeof dto.doctorId === 'number' || typeof dto.doctorId === 'string' ? dto.doctorId : null,
    doctorName,
    roomCode: pickString(dto, 'roomCode'),
    roomName: pickString(dto, 'roomName'),
    startsAt: pickString(dto, 'startsAt'),
    startTimeLabel,
    timeRange,
    shift: pickString(dto, 'shift'),
    remainingSlots: pickCapacity(dto.remainingSlots ?? dto.remainingCapacity),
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
  newSlotId?: unknown;
  doctorName?: unknown;
  timeRange?: unknown;
  message?: unknown;
}

/**
 * POST /reception/appointments/{idOrCode}/reassign-slot
 * Slot đầy 409, khác dịch vụ 400, khác ngày 400, giá khác 409.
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
    appointmentId:
      typeof payload.appointmentId === 'number' || typeof payload.appointmentId === 'string'
        ? payload.appointmentId
        : undefined,
    appointmentCode:
      typeof payload.appointmentCode === 'string' && payload.appointmentCode.trim()
        ? payload.appointmentCode.trim()
        : undefined,
    newSlotId:
      typeof payload.newSlotId === 'number' || typeof payload.newSlotId === 'string'
        ? payload.newSlotId
        : undefined,
    doctorName:
      typeof payload.doctorName === 'string' && payload.doctorName.trim()
        ? payload.doctorName.trim()
        : undefined,
    timeRange:
      typeof payload.timeRange === 'string' && payload.timeRange.trim()
        ? payload.timeRange.trim()
        : undefined,
    message: typeof payload.message === 'string' ? payload.message : undefined,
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

/** Message tiếng Việt cho lỗi đổi ca (ưu tiên ProblemDetails, fallback theo HTTP status). */
export function resolveReassignRequestError(error: unknown): string {
  if (error instanceof AxiosError) {
    const status = error.response?.status;
    const fromServer = getErrorMessage(error, '');
    if (fromServer && !GENERIC_AXIOS_MESSAGE.test(fromServer)) {
      return fromServer;
    }
    if (status === 409) {
      return 'Khung giờ đã đầy hoặc không còn khả dụng. Vui lòng chọn khung giờ khác.';
    }
    if (status === 400) {
      return 'Khung giờ không thuộc cùng dịch vụ với lịch hẹn. Vui lòng chọn khung giờ khác.';
    }
    if (status === 404) {
      return 'Không tìm thấy lịch hẹn hoặc khung giờ tại cơ sở này.';
    }
  }
  return getErrorMessage(error, 'Không thể đổi lịch hẹn. Vui lòng thử lại.');
}

/** Message tiếng Việt cho lỗi huỷ lịch tại quầy. */
export function resolveCancelRequestError(error: unknown): string {
  if (error instanceof AxiosError) {
    const status = error.response?.status;
    const fromServer = getErrorMessage(error, '');
    if (fromServer && !GENERIC_AXIOS_MESSAGE.test(fromServer)) {
      return fromServer;
    }
    if (status === 409) {
      return 'Lịch hẹn đã check-in hoặc đã ở trạng thái không thể huỷ.';
    }
    if (status === 404) {
      return 'Không tìm thấy lịch hẹn tại cơ sở này.';
    }
  }
  return getErrorMessage(error, 'Không thể huỷ lịch hẹn. Vui lòng thử lại.');
}

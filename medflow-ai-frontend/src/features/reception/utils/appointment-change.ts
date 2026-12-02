import { AxiosError } from 'axios';

import { getErrorMessage } from '@/shared/lib/get-error-message';

import { formatAlternativeSlotTime, getApiErrorCode } from '../api/reassign-slot.api';
import type { ScheduledCheckInAppointment } from '../types/checkin.types';
import type {
  AppointmentActionContext,
  AppointmentReasonValue,
  ReassignSlotResult,
} from '../types/reassign-slot.types';
import { CANCEL_REASON_MAX_LENGTH, CUSTOM_REASON_PRESET } from '../types/reassign-slot.types';

/**
 * 409 khi check-in chỉ được coi là "cần đổi ca / huỷ" với các lý do vận hành
 * (bác sĩ nghỉ, ca đóng, buồng/khoa tạm ngưng, cần dời lịch). Các 409 khác
 * (đã check-in, đã huỷ, vắng mặt, đang có lượt khác) không mở nút đổi ca.
 */
const REASSIGNABLE_CONFLICT_PATTERNS = [
  /bác sĩ.*?(tạm ngưng|nghỉ|không khả dụng|không hoạt động)/i,
  /buồng khám.*?không khả dụng/i,
  /khoa phòng.*?tạm ngưng/i,
  /khung giờ.*?(không còn|không khả dụng|đã đóng)/i,
  /ca (khám|trực|đã).*?(đóng|không khả dụng|không còn)/i,
  /(dời|đổi) (lịch|ca)/i,
];

const REASSIGNABLE_CONFLICT_CODES =
  /DOCTOR_INACTIVE|SLOT_UNAVAILABLE|SHIFT_CLOSED|RESCHEDULE_REQUIRED|APPOINTMENT_REQUIRES_RESCHEDULE/i;

export function isAppointmentNoShowError(error: unknown): boolean {
  if (!(error instanceof AxiosError) || error.response?.status !== 409) return false;
  return getApiErrorCode(error)?.toUpperCase() === 'APPOINTMENT_NO_SHOW';
}

/**
 * `code` trong ProblemDetails là nguồn chính (JSON camelCase). Chỉ fallback regex
 * detail rất nhẹ khi BE không trả `code` (một số proxy/legacy 409).
 */
export function isReassignableCheckInConflict(error: unknown): boolean {
  if (!(error instanceof AxiosError) || error.response?.status !== 409) return false;

  const code = getApiErrorCode(error);
  if (code) return REASSIGNABLE_CONFLICT_CODES.test(code);

  const message = getErrorMessage(error, '');
  return REASSIGNABLE_CONFLICT_PATTERNS.some((pattern) => pattern.test(message));
}

export function resolveCancelReason(value: AppointmentReasonValue): {
  reason: string | null;
  error: string | null;
} {
  if (!value.preset) return { reason: null, error: null };
  const reason = value.preset === CUSTOM_REASON_PRESET ? value.customText.trim() : value.preset;
  if (!reason) return { reason: null, error: 'Vui lòng nhập lý do huỷ.' };
  if (reason.length > CANCEL_REASON_MAX_LENGTH) {
    return { reason: null, error: `Lý do huỷ tối đa ${CANCEL_REASON_MAX_LENGTH} ký tự.` };
  }
  return { reason, error: null };
}

export function resolveAppointmentReason(value: AppointmentReasonValue): string | null {
  if (!value.preset) return null;
  if (value.preset === CUSTOM_REASON_PRESET) {
    const custom = value.customText.trim();
    return custom.length > 0 ? custom : null;
  }
  return value.preset;
}

export function buildCheckInActionContext(
  appointment: ScheduledCheckInAppointment,
): AppointmentActionContext {
  return {
    idOrCode: String(appointment.appointmentId ?? appointment.appointmentCode ?? appointment.id),
    appointmentCode: appointment.appointmentCode,
    patientName: appointment.patientName,
    patientCode: appointment.patientCode,
    doctorName: appointment.doctorName,
    timeRange: appointment.time,
    appointmentDate: appointment.date,
    serviceId: null,
    serviceName: appointment.department || null,
  };
}

/** Cập nhật form check-in tại chỗ sau khi đổi ca, không cần chờ refetch. */
export function applyReassignResultToCheckIn(
  appointment: ScheduledCheckInAppointment,
  result: ReassignSlotResult,
): ScheduledCheckInAppointment {
  // FINAL response: booking mới nằm ở newAppointmentId/newAppointmentCode; fallback cặp cũ.
  const nextIdRaw = result.newAppointmentId ?? result.appointmentId;
  const parsedId =
    typeof nextIdRaw === 'number'
      ? nextIdRaw
      : typeof nextIdRaw === 'string' && nextIdRaw.trim()
        ? Number(nextIdRaw)
        : Number.NaN;

  const responseStartTime = formatAlternativeSlotTime(result.startsAt);
  const nextTimeRange = result.timeRange ?? result.slot.timeRange;
  const nextScheduledAt = result.startsAt ?? result.slot.startsAt ?? null;
  const nextAppointmentDate =
    nextScheduledAt && /^\d{4}-\d{2}-\d{2}/.test(nextScheduledAt)
      ? nextScheduledAt.slice(0, 10)
      : appointment.appointmentDate;

  return {
    ...appointment,
    id: Number.isFinite(parsedId) ? String(parsedId) : appointment.id,
    appointmentId: Number.isFinite(parsedId) ? parsedId : appointment.appointmentId,
    appointmentCode:
      result.newAppointmentCode ?? result.appointmentCode ?? appointment.appointmentCode,
    doctorName: result.doctorName ?? result.slot.doctorName,
    department: appointment.department,
    roomName:
      result.roomName ??
      result.slot.roomName ??
      result.roomCode ??
      result.slot.roomCode ??
      appointment.roomName,
    time: nextTimeRange ?? responseStartTime,
    timeRange: nextTimeRange,
    scheduledAt: nextScheduledAt ?? appointment.scheduledAt,
    appointmentDate: nextAppointmentDate,
    // Slot mới chưa có cửa sổ muộn từ BE — xoá giá trị cũ để không cảnh báo sai.
    lateAfter: undefined,
    slotEndsAt: undefined,
    status: 'BOOKED',
    rescheduleRequired: false,
  };
}

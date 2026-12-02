import { getNow } from '@/shared/lib/server-clock';
import {
  formatClockTime,
  parseAppointmentInstant,
  parseTimeRange,
  resolveLateArrivalWindow,
  type AppointmentTimingSource,
} from '@/shared/lib/appointment-timing';

import type { AppointmentListItem, AppointmentRecordStatus } from '../types/appointment-list.types';

/** Nhóm lịch hẹn còn "chờ đến giờ khám" → mới áp dụng nhãn quá giờ/vắng mặt. */
export const PATIENT_AWAITING_STATUSES: AppointmentRecordStatus[] = [
  'BOOKED',
  'CONFIRMED',
  'PENDING',
];

export const PATIENT_LATE_LABEL = 'Đã quá giờ hẹn';
export const PATIENT_NO_SHOW_LABEL = 'Vắng mặt';
export const PATIENT_NO_SHOW_NOTE = 'Lịch hẹn đã quá khung giờ tiếp đón';

export type PatientAppointmentTimeState = 'before' | 'late' | 'pastEnd';

export interface PatientAppointmentTiming {
  state: PatientAppointmentTimeState;
  /** null khi DTO chưa đủ dữ liệu để dựng khung giờ. */
  lateAfter: Date | null;
  slotEndsAt: Date | null;
  /** `HH:mm` giờ server của hạn chót slot; null khi không có khung giờ. */
  slotEndsAtLabel: string | null;
}

type PatientAppointmentTimingFields = Pick<
  AppointmentListItem,
  'lateAfter' | 'slotEndsAt' | 'scheduledAt' | 'scheduledDate' | 'scheduledTimeRange'
>;

export function isPatientAwaitingStatus(status: AppointmentRecordStatus): boolean {
  return PATIENT_AWAITING_STATUSES.includes(status);
}

/** Chuyển lịch hẹn cổng bệnh nhân về nguồn thời gian dùng chung với late-arrival. */
export function toAppointmentTimingSource(
  appointment: PatientAppointmentTimingFields | AppointmentListItem,
): AppointmentTimingSource {
  return {
    lateAfter: appointment.lateAfter,
    slotEndsAt: appointment.slotEndsAt,
    scheduledAt: appointment.scheduledAt,
    appointmentDate: appointment.scheduledDate,
    timeRange: appointment.scheduledTimeRange,
  };
}

/**
 * Phân loại lịch hẹn theo giờ server:
 * - `before`: trước `lateAfter` → giữ nhãn cũ của BE.
 * - `late`: trong [lateAfter, slotEndsAt) → cảnh báo cam "Đã quá giờ hẹn".
 * - `pastEnd`: đã qua `slotEndsAt` nhưng sweep chưa đổi NO_SHOW → hiển thị như vắng mặt.
 *
 * Ưu tiên field BE: `lateAfter`/`slotEndsAt` có mặt (kể cả null = "không có slot/grace")
 * thì không fallback; thiếu hẳn mới dựng từ `scheduledAt` hoặc ngày + timeRange.
 * `lateAfter` null nhưng có `slotEndsAt` vẫn phân loại được `pastEnd`, chỉ bỏ trạng thái `late`.
 */
export function resolvePatientAppointmentTimeState(
  source: AppointmentTimingSource,
  now: Date = getNow(),
): PatientAppointmentTiming {
  const hasServerFields = source.lateAfter !== undefined || source.slotEndsAt !== undefined;
  const window = hasServerFields ? null : resolveLateArrivalWindow(source);

  const lateAfter = hasServerFields
    ? parseAppointmentInstant(source.lateAfter)
    : (window?.lateAfter ?? null);
  const slotEndsAt = hasServerFields
    ? parseAppointmentInstant(source.slotEndsAt)
    : (window?.slotEndsAt ?? null);

  if (!slotEndsAt) {
    return { state: 'before', lateAfter, slotEndsAt: null, slotEndsAtLabel: null };
  }

  const nowMs = now.getTime();
  const state: PatientAppointmentTimeState =
    nowMs >= slotEndsAt.getTime()
      ? 'pastEnd'
      : lateAfter !== null && nowMs >= lateAfter.getTime()
        ? 'late'
        : 'before';

  return {
    state,
    lateAfter,
    slotEndsAt,
    slotEndsAtLabel: formatClockTime(slotEndsAt),
  };
}

/** Lịch hẹn hiển thị như vắng mặt: status NO_SHOW, hoặc đã qua slotEndsAt mà sweep chưa chuyển. */
export function isPatientNoShowDisplay(
  status: AppointmentRecordStatus,
  timing: PatientAppointmentTiming,
): boolean {
  if (status === 'NO_SHOW') return true;
  return isPatientAwaitingStatus(status) && timing.state === 'pastEnd';
}

/** Dòng phụ cảnh báo check-in muộn; null khi không ở trạng thái muộn. */
export function formatPatientLateNotice(timing: PatientAppointmentTiming): string | null {
  if (timing.state !== 'late' || !timing.slotEndsAtLabel) return null;
  return `Vui lòng check-in tại quầy trước ${timing.slotEndsAtLabel} (giờ kết thúc khung)`;
}

/**
 * Dòng thay thế khối "Lý do hủy lịch" cho NO_SHOW:
 * `Không check-in trong khung giờ tiếp đón (HH:mm–HH:mm)`.
 * Khung giờ ưu tiên scheduledAt + slotEndsAt của BE, fallback scheduledTimeRange.
 */
export function formatPatientNoShowCheckInLine(
  appointment: Pick<AppointmentListItem, 'scheduledTimeRange' | 'scheduledAt' | 'slotEndsAt'>,
): string {
  const start = parseAppointmentInstant(appointment.scheduledAt);
  const end = parseAppointmentInstant(appointment.slotEndsAt);
  let range: string | null = null;

  if (start && end) {
    range = `${formatClockTime(start)}–${formatClockTime(end)}`;
  } else {
    const parsed = parseTimeRange(appointment.scheduledTimeRange);
    if (parsed) range = `${parsed.start}–${parsed.end}`;
  }

  return range
    ? `Không check-in trong khung giờ tiếp đón (${range})`
    : 'Không check-in trong khung giờ tiếp đón';
}

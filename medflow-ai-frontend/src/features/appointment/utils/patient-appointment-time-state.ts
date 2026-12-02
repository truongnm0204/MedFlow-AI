import { getNow } from '@/shared/lib/server-clock';
import {
  formatClockTime,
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
  'lateAfter' | 'slotEndsAt' | 'scheduledDate' | 'scheduledTimeRange'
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
 * Ưu tiên `lateAfter`/`slotEndsAt` của BE; DTO cũ fallback từ ngày + timeRange
 * (dùng chung `@/shared/lib/appointment-timing`). Không có dữ liệu → `before`.
 */
export function resolvePatientAppointmentTimeState(
  source: AppointmentTimingSource,
  now: Date = getNow(),
): PatientAppointmentTiming {
  const window = resolveLateArrivalWindow(source);
  if (!window) {
    return { state: 'before', lateAfter: null, slotEndsAt: null, slotEndsAtLabel: null };
  }

  const nowMs = now.getTime();
  const state: PatientAppointmentTimeState =
    nowMs < window.lateAfter.getTime()
      ? 'before'
      : nowMs < window.slotEndsAt.getTime()
        ? 'late'
        : 'pastEnd';

  return {
    state,
    lateAfter: window.lateAfter,
    slotEndsAt: window.slotEndsAt,
    slotEndsAtLabel: formatClockTime(window.slotEndsAt),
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

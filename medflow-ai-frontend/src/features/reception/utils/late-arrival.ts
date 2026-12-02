import { getNow } from '@/shared/lib/server-clock';
import {
  formatClockTime,
  resolveAppointmentStartMs,
  resolveLateArrivalWindow,
  type AppointmentTimingSource,
  type LateArrivalWindow,
} from '@/shared/lib/appointment-timing';

/**
 * Cảnh báo đến muộn khi check-in lịch hẹn (màn lễ tân).
 *
 * Logic khung giờ/parse nằm ở `@/shared/lib/appointment-timing` để dùng chung với
 * cổng bệnh nhân; file này giữ API cũ của reception và thêm phần "đang muộn".
 */
export {
  formatClockTime,
  parseTimeRange,
  resolveLateArrivalWindow,
} from '@/shared/lib/appointment-timing';
export type {
  AppointmentTimingSource,
  LateArrivalWindow,
  ParsedTimeRange,
} from '@/shared/lib/appointment-timing';

export interface LateArrivalInfo extends LateArrivalWindow {
  /** Đang trong khung muộn: quá `lateAfter` và trước `slotEndsAt`. */
  isLate: boolean;
  /** Số phút muộn so với giờ hẹn (`scheduledAt`, làm tròn xuống), 0 khi chưa muộn. */
  lateMinutes: number;
}

/** Trạng thái đến muộn tại thời điểm `now` (mặc định giờ server qua `getNow()`). */
export function resolveLateArrival(
  source: AppointmentTimingSource,
  now: Date = getNow(),
): LateArrivalInfo | null {
  const window = resolveLateArrivalWindow(source);
  if (!window) return null;

  // Mốc hiển thị "Đến muộn X phút" là giờ BẮT ĐẦU slot (giờ hẹn), không phải lateAfter.
  const scheduledStartMs = resolveAppointmentStartMs(source);
  const nowMs = now.getTime();
  const lateAfterMs = window.lateAfter.getTime();
  const slotEndsAtMs = window.slotEndsAt.getTime();
  const isLate = nowMs > lateAfterMs && nowMs < slotEndsAtMs;

  return {
    ...window,
    isLate,
    lateMinutes:
      isLate && scheduledStartMs !== null
        ? Math.max(0, Math.floor((nowMs - scheduledStartMs) / 60_000))
        : 0,
  };
}

/** Câu cảnh báo hiển thị cho lễ tân. */
export function formatLateArrivalWarning(info: LateArrivalInfo): string {
  return `Đến muộn ${info.lateMinutes} phút — mất ưu tiên giờ hẹn, giữ STT, hạn chót ${formatClockTime(info.slotEndsAt)}`;
}

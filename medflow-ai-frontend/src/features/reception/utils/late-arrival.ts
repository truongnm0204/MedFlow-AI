import { getNow } from '@/shared/lib/server-clock';

/**
 * Cảnh báo đến muộn khi check-in lịch hẹn.
 *
 * TẠM TÍNH, chờ BE trả `lateAfter`/`slotEndsAt` trong ReceptionAppointmentDetailDto:
 * - `lateAfter` = `scheduledAt` + 15 phút (hết ân hạn).
 * - `slotEndsAt` = giờ CUỐI của `timeRange` gắn vào `appointmentDate` (không cộng thêm).
 * Khi BE expose field thật, chỉ thay phần dựng cửa sổ trong file này.
 */

export const LATE_GRACE_MINUTES = 15;

export interface AppointmentTimingSource {
  /** ISO đầy đủ, ví dụ `2026-12-02T09:00:00`. */
  scheduledAt?: string | null;
  /** DateOnly `yyyy-MM-dd` của ngày hẹn. */
  appointmentDate?: string | null;
  /** `HH:mm - HH:mm` (có thể thiếu dấu cách quanh gạch nối). */
  timeRange?: string | null;
}

export interface ParsedTimeRange {
  start: string;
  end: string;
  startMinutes: number;
  endMinutes: number;
}

export interface LateArrivalWindow {
  /** Hết ân hạn 15 phút tính từ giờ bắt đầu slot. */
  lateAfter: Date;
  /** Hạn chót check-in = giờ kết thúc slot. */
  slotEndsAt: Date;
}

export interface LateArrivalInfo extends LateArrivalWindow {
  /** Đang trong khung muộn: quá `lateAfter` và trước `slotEndsAt`. */
  isLate: boolean;
  /** Số phút quá `lateAfter` (làm tròn xuống), 0 khi chưa muộn. */
  lateMinutes: number;
}

interface DateParts {
  year: number;
  month: number;
  day: number;
}

interface StartPoint {
  timeMs: number;
  dateParts: DateParts;
}

function parseClock(value: string): { hours: number; minutes: number } | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (!Number.isFinite(hours) || !Number.isFinite(minutes) || hours > 23 || minutes > 59) {
    return null;
  }
  return { hours, minutes };
}

/** Parse `HH:mm - HH:mm`; trả null nếu sai định dạng hoặc giờ kết thúc không sau giờ bắt đầu. */
export function parseTimeRange(value?: string | null): ParsedTimeRange | null {
  if (!value) return null;
  const match = /^\s*(\d{1,2}:\d{2})\s*[-–—]\s*(\d{1,2}:\d{2})\s*$/.exec(value);
  if (!match) return null;

  const start = parseClock(match[1]);
  const end = parseClock(match[2]);
  if (!start || !end) return null;

  const startMinutes = start.hours * 60 + start.minutes;
  const endMinutes = end.hours * 60 + end.minutes;
  if (endMinutes <= startMinutes) return null;

  const startLabel = `${String(start.hours).padStart(2, '0')}:${String(start.minutes).padStart(2, '0')}`;
  const endLabel = `${String(end.hours).padStart(2, '0')}:${String(end.minutes).padStart(2, '0')}`;
  return { start: startLabel, end: endLabel, startMinutes, endMinutes };
}

function parseDateParts(value?: string | null): DateParts | null {
  if (!value) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() !== month - 1 ||
    probe.getUTCDate() !== day
  ) {
    return null;
  }
  return { year, month, day };
}

/** Tạo Date theo giờ local từ ngày + số phút trong ngày. */
function buildLocalDate(parts: DateParts, minutesOfDay: number): Date {
  return new Date(
    parts.year,
    parts.month - 1,
    parts.day,
    Math.floor(minutesOfDay / 60),
    minutesOfDay % 60,
    0,
    0,
  );
}

/**
 * Mốc bắt đầu slot: ưu tiên `scheduledAt`; nếu thiếu thì ghép ngày hẹn + giờ bắt đầu timeRange.
 * `scheduledAt` có timezone (Z/offset) dùng epoch chính xác; không có thì hiểu là giờ local server.
 */
function resolveStart(source: AppointmentTimingSource, range: ParsedTimeRange): StartPoint | null {
  const scheduledAt = source.scheduledAt?.trim();
  if (scheduledAt) {
    const hasTimezone = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(scheduledAt);
    if (hasTimezone) {
      const timeMs = Date.parse(scheduledAt);
      if (!Number.isNaN(timeMs)) {
        const local = new Date(timeMs);
        return {
          timeMs,
          dateParts: {
            year: local.getFullYear(),
            month: local.getMonth() + 1,
            day: local.getDate(),
          },
        };
      }
    } else {
      const match = /^(\d{4}-\d{2}-\d{2})[T ](\d{1,2}):(\d{2})/.exec(scheduledAt);
      const dateParts = parseDateParts(match?.[1]);
      const clock = match ? parseClock(`${match[2]}:${match[3]}`) : null;
      if (dateParts && clock) {
        return {
          timeMs: buildLocalDate(dateParts, clock.hours * 60 + clock.minutes).getTime(),
          dateParts,
        };
      }
    }
  }

  const dateParts = parseDateParts(source.appointmentDate);
  if (!dateParts) return null;
  return {
    timeMs: buildLocalDate(dateParts, range.startMinutes).getTime(),
    dateParts,
  };
}

/** Cửa sổ đến muộn của lịch hẹn; null khi thiếu `timeRange` hoặc mốc ngày/giờ để tính. */
export function resolveLateArrivalWindow(
  source: AppointmentTimingSource,
  graceMinutes: number = LATE_GRACE_MINUTES,
): LateArrivalWindow | null {
  const range = parseTimeRange(source.timeRange);
  if (!range) return null;

  const start = resolveStart(source, range);
  if (!start) return null;

  const slotDate = parseDateParts(source.appointmentDate) ?? start.dateParts;
  return {
    lateAfter: new Date(start.timeMs + graceMinutes * 60_000),
    slotEndsAt: buildLocalDate(slotDate, range.endMinutes),
  };
}

/** Trạng thái đến muộn tại thời điểm `now` (mặc định giờ server qua `getNow()`). */
export function resolveLateArrival(
  source: AppointmentTimingSource,
  now: Date = getNow(),
): LateArrivalInfo | null {
  const window = resolveLateArrivalWindow(source);
  if (!window) return null;

  const nowMs = now.getTime();
  const lateAfterMs = window.lateAfter.getTime();
  const slotEndsAtMs = window.slotEndsAt.getTime();
  const isLate = nowMs > lateAfterMs && nowMs < slotEndsAtMs;

  return {
    ...window,
    isLate,
    lateMinutes: isLate ? Math.max(0, Math.floor((nowMs - lateAfterMs) / 60_000)) : 0,
  };
}

/** `HH:mm` theo giờ local server. */
export function formatClockTime(date: Date): string {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

/** Câu cảnh báo hiển thị cho lễ tân. */
export function formatLateArrivalWarning(info: LateArrivalInfo): string {
  return `Đến muộn ${info.lateMinutes} phút — mất ưu tiên giờ hẹn, giữ STT, hạn chót ${formatClockTime(info.slotEndsAt)}`;
}

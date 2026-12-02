import { getNow } from '@/shared/lib/server-clock';

/**
 * Cảnh báo đến muộn khi check-in lịch hẹn.
 *
 * Nguồn chính là `lateAfter`/`slotEndsAt` do backend tính theo queue policy
 * (`ReceptionAppointmentDetailDto`): FE chỉ parse ISO 8601 rồi so với giờ server,
 * không tự áp ân hạn. `null` nghĩa là lịch không có slot → không cảnh báo.
 *
 * FALLBACK: DTO cũ không trả trường (undefined) nhưng có `scheduledAt`/`timeRange`
 * thì dựng lại cửa sổ theo ân hạn 15 phút như trước A3b, tránh mất cảnh báo.
 */

const FALLBACK_LATE_GRACE_MINUTES = 15;

export interface AppointmentTimingSource {
  /** Hết ân hạn đến muộn do BE tính (ISO 8601); null/thiếu thì không cảnh báo. */
  lateAfter?: string | null;
  /** Hạn chót slot do BE tính (ISO 8601); null/thiếu thì không cảnh báo. */
  slotEndsAt?: string | null;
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
  /** Hết ân hạn đến muộn — lấy trực tiếp từ BE, giữ làm Date để so sánh. */
  lateAfter: Date;
  /** Hạn chót check-in = `slot.ends_at` do BE trả. */
  slotEndsAt: Date;
}

export interface LateArrivalInfo extends LateArrivalWindow {
  /** Đang trong khung muộn: quá `lateAfter` và trước `slotEndsAt`. */
  isLate: boolean;
  /** Số phút muộn so với giờ hẹn (`scheduledAt`, làm tròn xuống), 0 khi chưa muộn. */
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

/** Parse ISO 8601 (có hoặc không kèm offset) thành Date; null khi rỗng/hỏng. */
function parseIsoInstant(value?: string | null): Date | null {
  if (!value) return null;
  const timeMs = Date.parse(value);
  return Number.isNaN(timeMs) ? null : new Date(timeMs);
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
function resolveStart(
  source: AppointmentTimingSource,
  range: ParsedTimeRange | null,
): StartPoint | null {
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
  if (!dateParts || !range) return null;
  return {
    timeMs: buildLocalDate(dateParts, range.startMinutes).getTime(),
    dateParts,
  };
}

/**
 * FALLBACK cho DTO cũ/nguồn chưa map `lateAfter`/`slotEndsAt`: dựng lại cửa sổ từ
 * `scheduledAt` + `timeRange` với ân hạn 15 phút như trước A3b. Không chạy khi BE
 * đã trả trường (kể cả null — null là "không có slot").
 */
function resolveFallbackWindow(source: AppointmentTimingSource): LateArrivalWindow | null {
  const range = parseTimeRange(source.timeRange);
  if (!range) return null;

  const start = resolveStart(source, range);
  if (!start) return null;

  const slotDate = parseDateParts(source.appointmentDate) ?? start.dateParts;
  return {
    lateAfter: new Date(start.timeMs + FALLBACK_LATE_GRACE_MINUTES * 60_000),
    slotEndsAt: buildLocalDate(slotDate, range.endMinutes),
  };
}

/**
 * Cửa sổ đến muộn của lịch hẹn.
 * - BE có trả trường → dùng đúng `lateAfter`/`slotEndsAt` (kể cả chỉ một field null → null).
 * - Trường vắng hẳn (DTO cũ) → fallback tính thủ công khi đủ dữ liệu.
 */
export function resolveLateArrivalWindow(
  source: AppointmentTimingSource,
): LateArrivalWindow | null {
  const hasServerFields = source.lateAfter !== undefined || source.slotEndsAt !== undefined;
  if (hasServerFields) {
    const lateAfter = parseIsoInstant(source.lateAfter);
    const slotEndsAt = parseIsoInstant(source.slotEndsAt);
    if (!lateAfter || !slotEndsAt) return null;
    return { lateAfter, slotEndsAt };
  }
  return resolveFallbackWindow(source);
}

/** Trạng thái đến muộn tại thời điểm `now` (mặc định giờ server qua `getNow()`). */
export function resolveLateArrival(
  source: AppointmentTimingSource,
  now: Date = getNow(),
): LateArrivalInfo | null {
  const window = resolveLateArrivalWindow(source);
  if (!window) return null;

  // Mốc hiển thị "Đến muộn X phút" là giờ BẮT ĐẦU slot (giờ hẹn), không phải lateAfter.
  const range = parseTimeRange(source.timeRange);
  const scheduledStartMs = resolveStart(source, range)?.timeMs;
  const nowMs = now.getTime();
  const lateAfterMs = window.lateAfter.getTime();
  const slotEndsAtMs = window.slotEndsAt.getTime();
  const isLate = nowMs > lateAfterMs && nowMs < slotEndsAtMs;

  return {
    ...window,
    isLate,
    lateMinutes:
      isLate && scheduledStartMs !== undefined
        ? Math.max(0, Math.floor((nowMs - scheduledStartMs) / 60_000))
        : 0,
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

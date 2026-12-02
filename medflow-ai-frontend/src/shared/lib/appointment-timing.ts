/**
 * Tính khung giờ hẹn dùng chung cho lễ tân (cảnh báo đến muộn) và cổng bệnh nhân
 * (nhãn "Đã quá giờ hẹn" / "Vắng mặt").
 *
 * Nguồn chính là `lateAfter`/`slotEndsAt` do backend tính theo queue policy:
 * FE chỉ parse ISO 8601 rồi so với giờ server, không tự áp ân hạn.
 * `null` nghĩa là lịch không có slot → không phân loại được.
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
  /** Thời điểm mở check-in do BE tính (ISO 8601); null/thiếu thì không khoá. */
  checkInOpensAt?: string | null;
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

interface DateParts {
  year: number;
  month: number;
  day: number;
}

interface StartPoint {
  timeMs: number;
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
export function parseAppointmentInstant(value?: string | null): Date | null {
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
        return { timeMs };
      }
    } else {
      const match = /^(\d{4}-\d{2}-\d{2})[T ](\d{1,2}):(\d{2})/.exec(scheduledAt);
      const dateParts = parseDateParts(match?.[1]);
      const clock = match ? parseClock(`${match[2]}:${match[3]}`) : null;
      if (dateParts && clock) {
        return { timeMs: buildLocalDate(dateParts, clock.hours * 60 + clock.minutes).getTime() };
      }
    }
  }

  const dateParts = parseDateParts(source.appointmentDate);
  if (!dateParts || !range) return null;
  return { timeMs: buildLocalDate(dateParts, range.startMinutes).getTime() };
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

  // Giữ độ dài khung giờ hiển thị, neo vào giờ bắt đầu thật (scheduledAt ưu tiên).
  const durationMs = (range.endMinutes - range.startMinutes) * 60_000;
  return {
    lateAfter: new Date(start.timeMs + FALLBACK_LATE_GRACE_MINUTES * 60_000),
    slotEndsAt: new Date(start.timeMs + durationMs),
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
    const lateAfter = parseAppointmentInstant(source.lateAfter);
    const slotEndsAt = parseAppointmentInstant(source.slotEndsAt);
    if (!lateAfter || !slotEndsAt) return null;
    return { lateAfter, slotEndsAt };
  }
  return resolveFallbackWindow(source);
}

/** Mốc bắt đầu slot (epoch ms) để tính số phút muộn; null khi không suy được. */
export function resolveAppointmentStartMs(source: AppointmentTimingSource): number | null {
  return resolveStart(source, parseTimeRange(source.timeRange))?.timeMs ?? null;
}

export type ArrivalTimingState = 'not-open' | 'early' | 'on-time' | 'late' | 'expired';

export interface ArrivalTiming {
  state: ArrivalTimingState;
  /** Lệch so với giờ hẹn (phút): sớm → làm tròn lên, muộn → làm tròn xuống; 0 khi không suy được mốc. */
  minutesFromScheduled: number;
  /** Mốc bắt đầu slot (giờ hẹn); null khi nguồn không đủ dữ liệu. */
  scheduledStartAt: Date | null;
  lateAfter: Date;
  slotEndsAt: Date;
  /** Mốc mở check-in (BE); null khi BE không trả hoặc không parse được. */
  checkInOpensAt: Date | null;
}

/**
 * Phân loại tình trạng đến khám tại thời điểm `nowMs`:
 * - now < checkInOpensAt → `not-open` (khoá check-in);
 * - trước giờ hẹn → `early`;
 * - [giờ hẹn, lateAfter) → `on-time`;
 * - [lateAfter, slotEndsAt) → `late` (X = now − giờ hẹn);
 * - >= slotEndsAt → `expired`.
 * `nowMs` do caller truyền từ đồng hồ server (`useServerToday`), không tự lấy giờ máy.
 */
export function resolveArrivalTiming(
  source: AppointmentTimingSource,
  nowMs: number,
): ArrivalTiming | null {
  const window = resolveLateArrivalWindow(source);
  if (!window) return null;

  const startMs = resolveAppointmentStartMs(source);
  const scheduledStartAt = startMs === null ? null : new Date(startMs);
  const lateAfterMs = window.lateAfter.getTime();
  const slotEndsAtMs = window.slotEndsAt.getTime();
  const checkInOpensAt = parseAppointmentInstant(source.checkInOpensAt);

  if (checkInOpensAt && nowMs < checkInOpensAt.getTime()) {
    return {
      state: 'not-open',
      minutesFromScheduled: 0,
      scheduledStartAt,
      lateAfter: window.lateAfter,
      slotEndsAt: window.slotEndsAt,
      checkInOpensAt,
    };
  }

  if (nowMs >= slotEndsAtMs) {
    return {
      state: 'expired',
      minutesFromScheduled: startMs === null ? 0 : Math.floor((nowMs - startMs) / 60_000),
      scheduledStartAt,
      lateAfter: window.lateAfter,
      slotEndsAt: window.slotEndsAt,
      checkInOpensAt,
    };
  }

  if (nowMs >= lateAfterMs) {
    return {
      state: 'late',
      minutesFromScheduled:
        startMs === null ? 0 : Math.max(0, Math.floor((nowMs - startMs) / 60_000)),
      scheduledStartAt,
      lateAfter: window.lateAfter,
      slotEndsAt: window.slotEndsAt,
      checkInOpensAt,
    };
  }

  if (startMs !== null && nowMs < startMs) {
    return {
      state: 'early',
      minutesFromScheduled: Math.ceil((startMs - nowMs) / 60_000),
      scheduledStartAt,
      lateAfter: window.lateAfter,
      slotEndsAt: window.slotEndsAt,
      checkInOpensAt,
    };
  }

  return {
    state: 'on-time',
    minutesFromScheduled: 0,
    scheduledStartAt,
    lateAfter: window.lateAfter,
    slotEndsAt: window.slotEndsAt,
    checkInOpensAt,
  };
}

/** `HH:mm` theo giờ local server. */
export function formatClockTime(date: Date): string {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

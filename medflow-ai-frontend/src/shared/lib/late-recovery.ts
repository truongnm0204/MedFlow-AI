import { formatClockTime } from './appointment-timing';
import { getNow } from './server-clock';

/**
 * Ngữ nghĩa Late Recovery (đến muộn): giữ STT nhưng xếp theo giờ check-in thực tế,
 * sau các lịch hẹn đúng giờ. FE chỉ hiển thị — thuật toán xếp hàng do BE quyết định.
 */

export function extractClock(value?: string | null): string | null {
  if (!value?.trim()) return null;
  const trimmed = value.trim();
  const direct = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(trimmed);
  if (direct) {
    return `${String(Number(direct[1])).padStart(2, '0')}:${direct[2]}`;
  }
  // BE serialize mốc giờ theo giờ bệnh viện kèm offset (+07:00): phần HH:mm trong chuỗi
  // đã là giờ tường của bệnh viện — lấy nguyên văn, KHÔNG render lại theo timezone máy
  // (sai khi máy xem khác múi giờ, và làm test phụ thuộc TZ của CI).
  const embedded = /[T\s](\d{1,2}):(\d{2})/.exec(trimmed);
  if (embedded && /^\d{4}-\d{2}-\d{2}/.test(trimmed)) {
    return `${String(Number(embedded[1])).padStart(2, '0')}:${embedded[2]}`;
  }
  const parsed = Date.parse(trimmed);
  if (!Number.isNaN(parsed)) return formatClockTime(new Date(parsed));
  if (embedded) {
    return `${String(Number(embedded[1])).padStart(2, '0')}:${embedded[2]}`;
  }
  return null;
}

/** `HH:mm` từ `checkedInAt` (ISO/giờ trong ngày) hoặc giờ server hiện tại khi thiếu. */
export function resolveCheckInClock(checkedInAt?: string | null, now: Date = getNow()): string {
  return extractClock(checkedInAt) ?? formatClockTime(now);
}

/** Mốc mở check-in (BE) — null khi thiếu/không parse được (không khoá). */
export function resolveCheckInOpensAt(value?: string | null): Date | null {
  if (!value?.trim()) return null;
  const parsed = Date.parse(value.trim());
  return Number.isNaN(parsed) ? null : new Date(parsed);
}

/** Trước mốc mở check-in thì khoá; thiếu field → coi như đã mở. */
export function isCheckInWindowLocked(
  checkInOpensAt?: string | null,
  now: Date = getNow(),
): boolean {
  const opensAt = resolveCheckInOpensAt(checkInOpensAt);
  return opensAt !== null && now.getTime() < opensAt.getTime();
}

/** Nhãn 'Check-in mở từ HH:MM'; null khi BE chưa trả field. */
export function formatCheckInOpenLabel(checkInOpensAt?: string | null): string | null {
  const clock = extractClock(checkInOpensAt);
  return clock ? `Check-in mở từ ${clock}` : null;
}

/** Nhãn 'Check-in đóng lúc HH:MM'; null khi BE chưa trả field hoặc không parse được. */
export function formatCheckInCloseLabel(checkInClosesAt?: string | null): string | null {
  const clock = extractClock(checkInClosesAt);
  return clock ? `Check-in đóng lúc ${clock}` : null;
}

/** Câu giải thích đầy đủ cho cảnh báo đến muộn (scan / lịch hẹn / modal check-in). */
export function formatLateRecoveryNotice(
  checkedInAt?: string | null,
  now: Date = getNow(),
): string {
  return `Giữ STT nhưng xếp theo giờ check-in (${resolveCheckInClock(checkedInAt, now)}), sau các lịch hẹn đúng giờ`;
}

/** Dòng phụ trên hàng đợi Late Recovery. */
export function formatLateQueueOrderNote(
  checkedInAt?: string | null,
  now: Date = getNow(),
): string {
  return `Xếp theo giờ check-in ${resolveCheckInClock(checkedInAt, now)}`;
}

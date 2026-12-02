import { formatClockTime } from './appointment-timing';
import { getNow } from './server-clock';

/**
 * Ngữ nghĩa Late Recovery (đến muộn): giữ STT nhưng xếp theo giờ check-in thực tế,
 * sau các lịch hẹn đúng giờ. FE chỉ hiển thị — thuật toán xếp hàng do BE quyết định.
 */

/** `HH:mm` từ `checkedInAt` (ISO/giờ trong ngày) hoặc giờ server hiện tại khi thiếu. */
export function resolveCheckInClock(checkedInAt?: string | null, now: Date = getNow()): string {
  if (checkedInAt?.trim()) {
    const value = checkedInAt.trim();
    const direct = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(value);
    if (direct) {
      return `${String(Number(direct[1])).padStart(2, '0')}:${direct[2]}`;
    }
    const parsed = Date.parse(value);
    if (!Number.isNaN(parsed)) return formatClockTime(new Date(parsed));
    const embedded = /[T\s](\d{1,2}):(\d{2})/.exec(value);
    if (embedded) {
      return `${String(Number(embedded[1])).padStart(2, '0')}:${embedded[2]}`;
    }
  }
  return formatClockTime(now);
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

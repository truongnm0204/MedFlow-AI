import type { QueueEntry, QueueStatus } from '../types/reception.types';

/**
 * Lượt còn đang xử lý tại quầy/khung khám.
 * `WAITING` đã gộp cả WAITING/READY từ BE; RESERVED_NOT_ARRIVED là chờ chưa tới quầy.
 * DONE/SKIPPED không thuộc "Hàng đợi hiện tại".
 */
export const ACTIVE_QUEUE_STATUSES: readonly QueueStatus[] = [
  'WAITING',
  'CALLED',
  'IN_PROGRESS',
  'RESERVED_NOT_ARRIVED',
];

const ACTIVE_QUEUE_STATUS_SET = new Set<QueueStatus>(ACTIVE_QUEUE_STATUSES);

export function isActiveQueueStatus(status: QueueStatus): boolean {
  return ACTIVE_QUEUE_STATUS_SET.has(status);
}

/**
 * Quy đổi mốc thời gian của hàng đợi về số để so sánh.
 * Chấp nhận cả `HH:mm[:ss]` lẫn ISO datetime; trả null khi thiếu/không đọc được.
 */
export function toQueueTimeValue(value?: string | null): number | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;

  const match = /(\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(trimmed);

  if (match) {
    const hours = Number(match[1]);
    const minutes = Number(match[2]);
    const seconds = Number(match[3] ?? 0);
    if (
      Number.isFinite(hours) &&
      Number.isFinite(minutes) &&
      Number.isFinite(seconds) &&
      hours <= 23 &&
      minutes <= 59 &&
      seconds <= 59
    ) {
      return (hours * 60 + minutes) * 60 + seconds;
    }
  }

  const timestamp = Date.parse(trimmed);
  return Number.isFinite(timestamp) ? timestamp : null;
}

/** So sánh tăng dần; giá trị thiếu rơi xuống cuối nhưng giữ nguyên thứ tự tương đối. */
export function compareQueueTimeValues(first?: string | null, second?: string | null): number {
  const firstValue = toQueueTimeValue(first);
  const secondValue = toQueueTimeValue(second);

  if (firstValue === null && secondValue === null) return 0;
  if (firstValue === null) return 1;
  if (secondValue === null) return -1;
  return firstValue - secondValue;
}

/** Lọc bỏ lượt đã xong/qua lượt; dùng cho khung "Hàng đợi hiện tại". */
export function filterActiveQueueEntries(entries: readonly QueueEntry[]): QueueEntry[] {
  return entries.filter((entry) => isActiveQueueStatus(entry.status));
}

/** Sắp theo giờ check-in thực tế tăng dần. */
export function sortQueueEntriesByCheckedInAt(entries: readonly QueueEntry[]): QueueEntry[] {
  return [...entries].sort((first, second) =>
    compareQueueTimeValues(first.checkedInAt, second.checkedInAt),
  );
}

export interface ScheduledAtSource {
  scheduledAt?: string | null;
  time?: string | null;
}

/** Sắp lịch hẹn theo giờ hẹn tăng dần (scheduledAt, fallback time). */
export function sortByScheduledAt<T extends ScheduledAtSource>(items: readonly T[]): T[] {
  return [...items].sort((first, second) =>
    compareQueueTimeValues(first.scheduledAt ?? first.time, second.scheduledAt ?? second.time),
  );
}

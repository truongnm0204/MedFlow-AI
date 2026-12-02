import type { ExaminationQueueEntryDto } from '../types/examination-queue.types';

export interface QueueDateSource {
  /** Ngày hàng đợi BE trả trực tiếp trên từng entry. */
  date?: string | null;
  appointmentDate?: string | null;
  queueDate?: string | null;
  scheduledAt?: string | null;
}

export interface QueueLateSource {
  isLate?: boolean;
  lateMinutes?: number | null;
}

/**
 * Chuyển `YYYY-MM-DD...` (ISO date/datetime) sang nhãn `DD/MM/YYYY`.
 * Giá trị chỉ có giờ (`08:30`) hoặc nhãn đã format sẵn trả về `null` để caller fallback.
 */
export function formatQueueDate(value?: string | null): string | null {
  if (!value) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value.trim());
  if (!match) return null;
  return `${match[3]}/${match[2]}/${match[1]}`;
}

/**
 * Ngày của một dòng hàng đợi.
 * Ưu tiên `date` BE trả trực tiếp trên entry; các field cũ chỉ còn để phòng dữ liệu legacy.
 */
export function resolveEntryDateLabel(
  entry: QueueDateSource,
  fallbackDisplay?: string | null,
): string {
  return (
    formatQueueDate(entry.date) ??
    formatQueueDate(entry.appointmentDate) ??
    formatQueueDate(entry.queueDate) ??
    formatQueueDate(entry.scheduledAt) ??
    fallbackDisplay ??
    '—'
  );
}

/** Giờ hẹn `HH:mm` từ ISO datetime; rỗng khi thiếu/không đọc được. */
export function formatScheduledClock(value?: string | null): string {
  if (!value) return '';
  const match = /(?:T|\s)(\d{2}):(\d{2})(?::\d{2})?/.exec(value.trim());
  return match ? `${match[1]}:${match[2]}` : '';
}

/** Ngày hẹn cho danh sách chờ check-in (patient search / dashboard). */
export function resolveAppointmentDateLabel(
  appointment: QueueDateSource,
  fallbackDisplay?: string | null,
): string {
  return (
    formatQueueDate(appointment.appointmentDate) ??
    formatQueueDate(appointment.scheduledAt) ??
    fallbackDisplay ??
    '—'
  );
}

function parseClockMinutes(value?: string | null): number | null {
  if (!value) return null;
  const match = /(?:T|\s|^)(\d{2}):(\d{2})(?::\d{2})?/.exec(value.trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (!Number.isFinite(hours) || !Number.isFinite(minutes)) return null;
  if (hours > 23 || minutes > 59) return null;
  return hours * 60 + minutes;
}

function resolveLateFlagMinutes(source: QueueLateSource): number | null {
  if (typeof source.lateMinutes === 'number' && Number.isFinite(source.lateMinutes)) {
    return Math.max(0, Math.round(source.lateMinutes));
  }
  return null;
}

/** Số phút đến muộn của appointment, chỉ khi BE trả `lateMinutes`. */
export function resolveAppointmentLateMinutes(appointment: QueueLateSource): number | null {
  return resolveLateFlagMinutes(appointment);
}

export function isAppointmentLate(appointment: QueueLateSource): boolean {
  return (
    appointment.isLate === true ||
    (typeof appointment.lateMinutes === 'number' && appointment.lateMinutes > 0)
  );
}

/**
 * Số phút đến muộn của queue entry.
 * Ưu tiên `lateMinutes` từ BE; nếu BE chỉ gắn cờ `LATE`/`isLate` thì tự đối chiếu
 * `scheduledAt` với `checkedInAt` (chỉ khi cả hai là giờ trong ngày).
 */
export function resolveEntryLateMinutes(
  entry: Pick<
    ExaminationQueueEntryDto,
    'arrivalClass' | 'isLate' | 'lateMinutes' | 'scheduledAt' | 'checkedInAt'
  >,
): number | null {
  const flaggedMinutes = resolveLateFlagMinutes(entry);
  if (flaggedMinutes !== null) return flaggedMinutes;

  if (entry.arrivalClass !== 'LATE' && entry.isLate !== true) return null;

  const scheduled = parseClockMinutes(entry.scheduledAt);
  const checkedIn = parseClockMinutes(entry.checkedInAt);
  if (scheduled === null || checkedIn === null) return null;

  const diff = checkedIn - scheduled;
  return diff > 0 ? diff : null;
}

export function isEntryLate(
  entry: Pick<ExaminationQueueEntryDto, 'arrivalClass' | 'isLate' | 'lateMinutes'>,
): boolean {
  return (
    entry.arrivalClass === 'LATE' ||
    entry.isLate === true ||
    (typeof entry.lateMinutes === 'number' && entry.lateMinutes > 0)
  );
}

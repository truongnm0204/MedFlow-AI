import { HOSPITAL_TIME_ZONE } from '@/shared/lib/hospital-date';

/**
 * Tiện ích ngày dạng `yyyy-MM-dd` (date-only, không gắn đồng hồ máy).
 * "Hôm nay" vẫn phải lấy từ `getHospitalTodayIso(now)` với `now` của server clock.
 */

const MS_PER_DAY = 24 * 60 * 60 * 1000;

function parseIsoDate(iso: string): Date {
  const [year, month, day] = iso.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day, 12));
}

export function toIsoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function addDaysIso(iso: string, days: number): string {
  const date = parseIsoDate(iso);
  date.setUTCDate(date.getUTCDate() + days);
  return toIsoDate(date);
}

export function diffIsoDays(fromIso: string, toIso: string): number {
  return Math.round((parseIsoDate(toIso).getTime() - parseIsoDate(fromIso).getTime()) / MS_PER_DAY);
}

/** Thứ Hai là ngày đầu tuần. */
export function startOfWeekIso(iso: string): string {
  const weekday = parseIsoDate(iso).getUTCDay(); // 0 = Chủ nhật
  return addDaysIso(iso, -((weekday + 6) % 7));
}

export function enumerateIsoDates(fromIso: string, toIso: string): string[] {
  const safeFrom = fromIso <= toIso ? fromIso : toIso;
  const safeTo = fromIso <= toIso ? toIso : fromIso;
  const total = Math.min(diffIsoDays(safeFrom, safeTo), 62);
  return Array.from({ length: total + 1 }, (_, index) => addDaysIso(safeFrom, index));
}

const WEEKDAY_FULL = [
  'Chủ nhật',
  'Thứ Hai',
  'Thứ Ba',
  'Thứ Tư',
  'Thứ Năm',
  'Thứ Sáu',
  'Thứ Bảy',
] as const;

function getIsoParts(iso: string): { year: string; month: string; day: string; weekday: number } {
  const date = parseIsoDate(iso);
  const [year, month, day] = iso.split('-');
  return { year, month, day, weekday: date.getUTCDay() };
}

export function formatScheduleFullDate(iso: string): string {
  const { year, month, day, weekday } = getIsoParts(iso);
  return `${WEEKDAY_FULL[weekday]}, ${day}/${month}/${year}`;
}

/** `dd/MM/yyyy` — cùng định dạng `dateDisplay` của BE, dùng cho ngày không có ca. */
export function formatScheduleNumericDate(iso: string): string {
  const { year, month, day } = getIsoParts(iso);
  return `${day}/${month}/${year}`;
}

export function getScheduleDayOfWeek(iso: string): string {
  const { weekday } = getIsoParts(iso);
  return WEEKDAY_FULL[weekday];
}

export function formatScheduleDayMonth(iso: string): string {
  const { month, day } = getIsoParts(iso);
  return `${day}/${month}`;
}

export function formatScheduleWeekRange(fromIso: string, toIso: string): string {
  const fromYear = fromIso.slice(0, 4);
  const toYear = toIso.slice(0, 4);
  if (fromYear === toYear) {
    return `${formatScheduleDayMonth(fromIso)} – ${formatScheduleDayMonth(toIso)}/${toYear}`;
  }
  return `${formatScheduleDayMonth(fromIso)}/${fromYear} – ${formatScheduleDayMonth(toIso)}/${toYear}`;
}

/** `HH:mm` → phút trong ngày; `null` nếu không hợp lệ. */
export function parseTimeToMinutes(time: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(time.trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  return hours * 60 + minutes;
}

/** Giờ hiện tại theo múi giờ bệnh viện, dạng phút trong ngày. */
export function getHospitalMinutes(now: Date): number {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: HOSPITAL_TIME_ZONE,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const hours = Number(parts.find((part) => part.type === 'hour')?.value ?? '0');
  const minutes = Number(parts.find((part) => part.type === 'minute')?.value ?? '0');
  return hours * 60 + minutes;
}

export function isShiftInProgress(
  shift: { startTime: string; endTime: string },
  now: Date,
): boolean {
  const start = parseTimeToMinutes(shift.startTime);
  const end = parseTimeToMinutes(shift.endTime);
  if (start === null || end === null) return false;
  const current = getHospitalMinutes(now);
  return current >= start && current < end;
}

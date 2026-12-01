/**
 * Tiện ích xác định "ngày đã qua" cho lịch trực tuần của bác sĩ.
 *
 * `WeeklyScheduleDay.dayOfWeek` là tên thứ tiếng Việt do BE/mock trả
 * ('Thứ Hai', 'Thứ 2', 'Chủ Nhật', 'CN'…). Tuần nghiệp vụ bắt đầu Thứ Hai
 * (0 = Thứ Hai … 6 = Chủ Nhật) để so sánh đúng thứ tự hiển thị.
 */

const WEEKDAY_INDEX_BY_KEY: Record<string, number> = {
  hai: 0,
  '2': 0,
  ba: 1,
  '3': 1,
  tu: 2,
  '4': 2,
  nam: 3,
  '5': 3,
  sau: 4,
  '6': 4,
  bay: 5,
  '7': 5,
  'chu nhat': 6,
  cn: 6,
};

/** Bỏ dấu tiếng Việt + chuẩn hóa khoảng trắng/ký tự phân cách. */
function normalizeDayOfWeek(dayOfWeek: string): string[] {
  return dayOfWeek
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

/**
 * Parse tên thứ -> index tuần bắt đầu Thứ Hai (0 = Thứ Hai … 6 = Chủ Nhật).
 * Trả `null` khi không nhận dạng được — caller phải coi là "không xác định"
 * và KHÔNG disable ngày đó (an toàn với dữ liệu lạ).
 */
export function parseWeekdayIndex(dayOfWeek: string): number | null {
  const tokens = normalizeDayOfWeek(dayOfWeek ?? '');
  if (tokens.length === 0) return null;

  // 'Thu Hai' | 'Thu 2' | 'Thu Bay' -> bỏ tiền tố 'thu'
  const key = (tokens[0] === 'thu' ? tokens.slice(1) : tokens).join(' ');
  return Object.prototype.hasOwnProperty.call(WEEKDAY_INDEX_BY_KEY, key)
    ? WEEKDAY_INDEX_BY_KEY[key]
    : null;
}

/** Index thứ hiện tại theo tuần bắt đầu Thứ Hai (0 = Thứ Hai … 6 = Chủ Nhật). */
export function getWeekdayIndex(now: Date): number {
  // Date.getDay(): 0 = Chủ Nhật … 6 = Thứ Bảy
  return (now.getDay() + 6) % 7;
}

/**
 * `dayOfWeek` có nằm trước thứ hiện tại trong tuần hiện tại hay không.
 * Không parse được -> `false` (không disable).
 */
export function isPastWeekday(dayOfWeek: string, now: Date): boolean {
  const dayIndex = parseWeekdayIndex(dayOfWeek);
  if (dayIndex === null) return false;
  return dayIndex < getWeekdayIndex(now);
}

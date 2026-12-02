import { HOSPITAL_TIME_ZONE } from '@/shared/lib/hospital-date';

export const DISPATCH_PAGE_SIZE_OPTIONS = [10, 20, 50, 100] as const;

const PRICE_SOURCE_LABELS: Readonly<Record<string, string>> = {
  SERVICE_DEFAULT: 'Giá dịch vụ mặc định',
  DOCTOR_SERVICE: 'Giá riêng bác sĩ – dịch vụ',
};

const ELIGIBILITY_LABELS: Readonly<Record<string, string>> = {
  ELIGIBLE: 'Đủ điều kiện',
  DOCTOR_INACTIVE: 'Bác sĩ đã ngưng hoạt động',
  STAFF_INACTIVE: 'Tài khoản bác sĩ đã ngưng hoạt động',
  DEPARTMENT_INACTIVE: 'Khoa đã ngưng hoạt động',
  ROOM_INACTIVE: 'Phòng khám đã ngưng hoạt động',
  SERVICE_NOT_AUTHORIZED: 'Chưa được phân quyền dịch vụ',
};

const moneyFormatter = new Intl.NumberFormat('vi-VN');

/** `datetime-local` returns `YYYY-MM-DDTHH:mm`; the BE contract expects `yyyy-MM-ddTHH:mm:ss`. */
export function normalizeScheduledAtParam(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return '';
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(trimmed) ? `${trimmed}:00` : trimmed;
}

/** Current hospital-local wall clock in the value format accepted by `<input type="datetime-local">`. */
export function formatHospitalDateTimeInput(date: Date): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: HOSPITAL_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date);

  const read = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? '00';

  // Some ICU builds emit hour "24" at midnight; normalise to "00".
  const hour = read('hour') === '24' ? '00' : read('hour');
  return `${read('year')}-${read('month')}-${read('day')}T${hour}:${read('minute')}`;
}

export function priceSourceLabel(priceSource: string | null | undefined): string {
  const key = priceSource?.trim().toUpperCase() ?? '';
  return PRICE_SOURCE_LABELS[key] ?? key ?? '';
}

export function eligibilityStatusLabel(status: string): string {
  const key = status?.trim().toUpperCase() ?? '';
  return ELIGIBILITY_LABELS[key] ?? key;
}

export function formatDispatchMoney(amount: number): string {
  return `${moneyFormatter.format(amount)} VNĐ`;
}

export function formatCapacityLimit(used: number, limit: number | null): string {
  return limit === null ? `${used} / không giới hạn` : `${used} / ${limit}`;
}

export function formatCapacityRemaining(remaining: number | null): string {
  return remaining === null ? 'Không giới hạn' : `Còn ${remaining}`;
}

export function capacityBadge(capacity: {
  isOverCapacity: boolean;
  isNearCapacity: boolean;
  isDailyFull: boolean;
  isShiftFull: boolean;
}): { label: string; tone: 'emerald' | 'amber' | 'rose' } {
  if (capacity.isOverCapacity) return { label: 'Quá tải', tone: 'rose' };
  if (capacity.isDailyFull || capacity.isShiftFull) return { label: 'Hết công suất', tone: 'rose' };
  if (capacity.isNearCapacity) return { label: 'Gần đầy', tone: 'amber' };
  return { label: 'Còn chỗ', tone: 'emerald' };
}

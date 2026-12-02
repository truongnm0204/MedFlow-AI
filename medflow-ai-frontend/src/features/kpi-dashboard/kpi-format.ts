import type { KpiHourlyPoint } from './types';

/** Đơn vị hiển thị đúng định nghĩa KPI (bệnh nhân/lượt khám/lượt xếp hàng/phút/%/chỗ/VND/...). */
export const KPI_UNITS = {
  patient: 'bệnh nhân',
  visit: 'lượt khám',
  queueTurn: 'lượt xếp hàng',
  minute: 'phút',
  percent: '%',
  slot: 'chỗ',
  vnd: 'VND',
  transaction: 'giao dịch',
  room: 'phòng',
  doctor: 'bác sĩ',
  visitPerDoctor: 'lượt khám/bác sĩ',
  doctorShiftPerHour: 'ca/giờ',
  visitPerHour: 'lượt khám/giờ',
} as const;

export type KpiUnit = (typeof KPI_UNITS)[keyof typeof KPI_UNITS];

const INTEGER_FORMATTER = new Intl.NumberFormat('vi-VN');
const ONE_DECIMAL_FORMATTER = new Intl.NumberFormat('vi-VN', {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});
const PERCENT_FORMATTER = new Intl.NumberFormat('vi-VN', {
  maximumFractionDigits: 1,
});

export function formatCount(value: number): string {
  return INTEGER_FORMATTER.format(value);
}

export function formatOneDecimal(value: number): string {
  return ONE_DECIMAL_FORMATTER.format(value);
}

export function formatPercent(value: number): string {
  return `${PERCENT_FORMATTER.format(value)}%`;
}

/**
 * Không có mẫu (average null) hiển thị "—", TUYỆT ĐỐI không đổi thành 0.
 * Percent trả kèm `%`; các đơn vị khác trả số để component render unit riêng.
 */
export function formatMetricValue(value: number | null, unit: KpiUnit): string {
  if (value === null) return '—';
  if (unit === KPI_UNITS.percent) return formatPercent(value);
  if (unit === KPI_UNITS.minute || unit === KPI_UNITS.visitPerDoctor) {
    return formatOneDecimal(value);
  }
  return formatCount(value);
}

/** yyyy-MM-dd → dd/MM/yyyy, không đổi múi giờ. */
export function formatIsoDate(iso: string): string {
  const [year, month, day] = iso.split('-');
  if (!year || !month || !day) return iso;
  return `${day}/${month}/${year}`;
}

/** Chuỗi local của backend (không offset) → dd/MM/yyyy HH:mm. */
export function formatGeneratedAtLocal(value: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(value);
  if (!match) return value;
  const [, year, month, day, hour, minute] = match;
  return `${day}/${month}/${year} ${hour}:${minute}`;
}

/**
 * Backend cam kết 24 điểm 00–23. Hàm này vẫn chuẩn hóa phòng thủ để chart luôn đủ 24 giờ
 * khi response thiếu điểm 0 hoặc trả sai thứ tự — không bịa giá trị, chỉ điền 0 cho giờ vắng.
 */
export function ensureHourlyPoints(
  points: readonly KpiHourlyPoint[] | null | undefined,
): KpiHourlyPoint[] {
  const byHour = new Map<number, KpiHourlyPoint>();
  for (const point of points ?? []) {
    if (Number.isInteger(point.hour) && point.hour >= 0 && point.hour <= 23) {
      byHour.set(point.hour, point);
    }
  }

  return Array.from({ length: 24 }, (_, hour) => {
    const point = byHour.get(hour);
    return {
      hour,
      label: point?.label || `${String(hour).padStart(2, '0')}:00`,
      count: Math.max(0, point?.count ?? 0),
    };
  });
}

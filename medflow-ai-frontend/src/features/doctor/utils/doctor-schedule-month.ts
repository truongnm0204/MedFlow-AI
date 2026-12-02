import type { DoctorScheduleDayDto, DoctorScheduleShiftDto } from '../types/doctor-schedule.types';
import {
  addDaysIso,
  enumerateIsoDates,
  parseTimeToMinutes,
  startOfWeekIso,
} from './doctor-schedule-date';

export type SchedulePeriod = 'morning' | 'afternoon';

export interface ScheduleDaySummary {
  date: string;
  morningShifts: DoctorScheduleShiftDto[];
  afternoonShifts: DoctorScheduleShiftDto[];
  unclassifiedShifts: DoctorScheduleShiftDto[];
  totalShiftCount: number;
  totalPatientCount: number;
}

const MORNING_END_MINUTES = 12 * 60;

/** Cộng/trừ tháng, giữ ngày nếu tháng đích có ngày đó (31/01 + 1 tháng → 28/02). */
export function addMonthsIso(iso: string, delta: number): string {
  const [year, month, day] = iso.split('-').map(Number);
  const target = new Date(Date.UTC(year, month - 1 + delta, 1));
  const targetYear = target.getUTCFullYear();
  const targetMonth = target.getUTCMonth() + 1;
  const lastDay = new Date(Date.UTC(targetYear, targetMonth, 0)).getUTCDate();
  return `${targetYear}-${String(targetMonth).padStart(2, '0')}-${String(Math.min(day, lastDay)).padStart(2, '0')}`;
}

/** Khoảng ngày của tháng chứa `iso`; luôn ≤ 31 ngày (giới hạn 32 ngày của BE). */
export function getMonthRange(iso: string): { fromDate: string; toDate: string } {
  const [year, month] = iso.split('-').map(Number);
  const firstDay = `${year}-${String(month).padStart(2, '0')}-01`;
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return { fromDate: firstDay, toDate: addDaysIso(firstDay, lastDay - 1) };
}

export function formatMonthLabel(iso: string): string {
  const [year, month] = iso.split('-');
  return `Tháng ${Number(month)}/${year}`;
}

/** Các ngày trên lưới tháng, gồm ngày đệm đầu/cuối tuần (35 hoặc 42 ô). */
export function getMonthGridDates(iso: string): string[] {
  const { fromDate, toDate } = getMonthRange(iso);
  const gridStart = startOfWeekIso(fromDate);
  const gridEnd = addDaysIso(startOfWeekIso(toDate), 6);
  return enumerateIsoDates(gridStart, gridEnd);
}

/**
 * Phân loại ca theo giờ bắt đầu (giờ bệnh viện). `shiftCode` chỉ là fallback khi giờ sai.
 * Trả `null` khi không đủ dữ liệu — panel hiển thị riêng, không tự đoán buổi.
 */
export function classifyShiftPeriod(
  shift: Pick<DoctorScheduleShiftDto, 'startTime' | 'shiftCode'>,
): SchedulePeriod | null {
  const minutes = parseTimeToMinutes(shift.startTime);
  if (minutes !== null) {
    return minutes < MORNING_END_MINUTES ? 'morning' : 'afternoon';
  }

  const code = shift.shiftCode?.trim().toUpperCase() ?? '';
  if (/(^|[-_])(AM|MORNING|SANG)([-_]|$)/.test(code)) return 'morning';
  if (/(^|[-_])(PM|AFTERNOON|CHIEU)([-_]|$)/.test(code)) return 'afternoon';
  return null;
}

export function splitShiftsByPeriod(
  shifts: DoctorScheduleShiftDto[],
): Record<SchedulePeriod | 'unclassified', DoctorScheduleShiftDto[]> {
  const groups: Record<SchedulePeriod | 'unclassified', DoctorScheduleShiftDto[]> = {
    morning: [],
    afternoon: [],
    unclassified: [],
  };
  for (const shift of shifts) {
    const period = classifyShiftPeriod(shift);
    groups[period ?? 'unclassified'].push(shift);
  }
  return groups;
}

function summarizeDay(day: DoctorScheduleDayDto): ScheduleDaySummary {
  const groups = splitShiftsByPeriod(day.shifts);
  return {
    date: day.date,
    morningShifts: groups.morning,
    afternoonShifts: groups.afternoon,
    unclassifiedShifts: groups.unclassified,
    totalShiftCount: day.shifts.length,
    totalPatientCount: day.shifts.reduce((total, shift) => total + shift.bookedCount, 0),
  };
}

/** Tổng hợp ca/BN theo từng ngày; chỉ dùng dữ liệu thật từ `DoctorScheduleShiftDto`. */
export function buildDaySummaries(days: DoctorScheduleDayDto[]): Map<string, ScheduleDaySummary> {
  const summaries = new Map<string, ScheduleDaySummary>();
  for (const day of days) {
    summaries.set(day.date, summarizeDay(day));
  }
  return summaries;
}

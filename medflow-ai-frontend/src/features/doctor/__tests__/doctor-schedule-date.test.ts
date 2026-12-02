import { describe, expect, it } from 'vitest';

import {
  addDaysIso,
  diffIsoDays,
  enumerateIsoDates,
  formatScheduleFullDate,
  formatScheduleWeekRange,
  parseTimeToMinutes,
  startOfWeekIso,
} from '../utils/doctor-schedule-date';

describe('doctor schedule date utils', () => {
  it('adds days across month and leap-day boundaries', () => {
    expect(addDaysIso('2024-02-28', 1)).toBe('2024-02-29');
    expect(addDaysIso('2024-02-29', 1)).toBe('2024-03-01');
    expect(addDaysIso('2024-03-01', -1)).toBe('2024-02-29');
    expect(diffIsoDays('2024-01-01', '2024-01-08')).toBe(7);
  });

  it('starts weeks on Monday', () => {
    expect(startOfWeekIso('2024-01-03')).toBe('2024-01-01');
    expect(startOfWeekIso('2024-01-01')).toBe('2024-01-01');
    expect(startOfWeekIso('2024-01-07')).toBe('2024-01-01');
  });

  it('enumerates inclusive date ranges and caps runaway ranges', () => {
    expect(enumerateIsoDates('2024-01-01', '2024-01-03')).toEqual([
      '2024-01-01',
      '2024-01-02',
      '2024-01-03',
    ]);
    expect(enumerateIsoDates('2024-01-03', '2024-01-01')).toEqual([
      '2024-01-01',
      '2024-01-02',
      '2024-01-03',
    ]);
    expect(enumerateIsoDates('2024-01-01', '2025-01-01')).toHaveLength(63);
  });

  it('formats week ranges and parses shift times', () => {
    expect(formatScheduleWeekRange('2024-01-01', '2024-01-07')).toBe('01/01 – 07/01/2024');
    expect(formatScheduleFullDate('2024-01-01')).toContain('2024');
    expect(parseTimeToMinutes('07:30')).toBe(450);
    expect(parseTimeToMinutes('7:30')).toBe(450);
    expect(parseTimeToMinutes('24:00')).toBeNull();
    expect(parseTimeToMinutes('bad')).toBeNull();
  });
});

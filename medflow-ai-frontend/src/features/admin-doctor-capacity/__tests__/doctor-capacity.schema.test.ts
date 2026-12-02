import { describe, expect, it } from 'vitest';

import { doctorCapacitySchema } from '../schemas/doctor-capacity.schema';

describe('doctorCapacitySchema', () => {
  it('accepts null limits as unlimited', () => {
    expect(
      doctorCapacitySchema.safeParse({ dailyPatientLimit: null, shiftPatientLimit: null }).success,
    ).toBe(true);
    expect(
      doctorCapacitySchema.safeParse({ dailyPatientLimit: 40, shiftPatientLimit: null }).success,
    ).toBe(true);
    expect(
      doctorCapacitySchema.safeParse({ dailyPatientLimit: null, shiftPatientLimit: 20 }).success,
    ).toBe(true);
  });

  it('accepts positive integer daily and shift limits', () => {
    const parsed = doctorCapacitySchema.safeParse({
      dailyPatientLimit: 40,
      shiftPatientLimit: 20,
    });

    expect(parsed.success).toBe(true);
  });

  it('rejects zero, negative, decimal, and NaN limits when entered', () => {
    const cases = [
      { dailyPatientLimit: 0, shiftPatientLimit: 10 },
      { dailyPatientLimit: 40, shiftPatientLimit: -1 },
      { dailyPatientLimit: 40.5, shiftPatientLimit: 20 },
      { dailyPatientLimit: Number.NaN, shiftPatientLimit: 20 },
      { dailyPatientLimit: undefined, shiftPatientLimit: 20 },
    ];

    for (const values of cases) {
      expect(doctorCapacitySchema.safeParse(values).success, JSON.stringify(values)).toBe(false);
    }
  });

  it('rejects a shift limit greater than the daily limit when both are set', () => {
    const parsed = doctorCapacitySchema.safeParse({
      dailyPatientLimit: 10,
      shiftPatientLimit: 11,
    });

    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(parsed.error.issues[0]?.message).toContain('không được vượt quá');
    }
  });
});

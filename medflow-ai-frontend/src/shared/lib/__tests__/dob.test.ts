import { describe, expect, it } from 'vitest';

import {
  formatIsoToVn,
  formatIsoToVnLong,
  isValidDobIso,
  isValidIsoDate,
  maskVnDateInput,
  parseVnToIso,
} from '../dob';

describe('dob helpers (locale-independent dd/MM/yyyy)', () => {
  it('format ISO -> dd/MM/yyyy without swapping day/month', () => {
    expect(formatIsoToVn('2004-04-02')).toBe('02/04/2004');
    expect(formatIsoToVn('1990-12-31')).toBe('31/12/1990');
  });

  it('parse dd/MM/yyyy -> ISO keeps day/month order', () => {
    expect(parseVnToIso('02/04/2004')).toBe('2004-04-02');
    expect(parseVnToIso('31/12/1990')).toBe('1990-12-31');
  });

  it('rejects invalid calendar dates and malformed input', () => {
    expect(parseVnToIso('31/02/2004')).toBeNull();
    expect(parseVnToIso('2004-04-02')).toBeNull();
    expect(parseVnToIso('')).toBeNull();
    expect(isValidIsoDate('2004-02-30')).toBe(false);
    expect(isValidIsoDate('2004-02-02')).toBe(true);
  });

  it('formats the human confirmation line dropping leading zeros', () => {
    expect(formatIsoToVnLong('2004-04-02')).toBe('Ngày 2 tháng 4 năm 2004');
    expect(formatIsoToVnLong('1990-12-31')).toBe('Ngày 31 tháng 12 năm 1990');
    expect(formatIsoToVnLong('bogus')).toBe('');
  });

  it('masks typed digits into dd/MM/yyyy and normalizes pasted ISO dates', () => {
    expect(maskVnDateInput('02042004')).toBe('02/04/2004');
    expect(maskVnDateInput('02/04/2004')).toBe('02/04/2004');
    expect(maskVnDateInput('0204')).toBe('02/04');
    expect(maskVnDateInput('02')).toBe('02');
    expect(maskVnDateInput('1990-05-20')).toBe('20/05/1990');
    expect(maskVnDateInput('2004/04/02')).toBe('02/04/2004');
  });

  it('enforces minimum year 1900 and max date for DOB ISO', () => {
    expect(isValidDobIso('1899-12-31', '2026-12-15')).toBe(false);
    expect(isValidDobIso('1900-01-01', '2026-12-15')).toBe(true);
    expect(isValidDobIso('2026-12-16', '2026-12-15')).toBe(false);
  });
});

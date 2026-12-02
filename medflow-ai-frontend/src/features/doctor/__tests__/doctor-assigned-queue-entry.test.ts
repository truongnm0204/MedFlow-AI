import { describe, expect, it } from 'vitest';

import type { DoctorAssignedQueueEntryDto } from '../types/doctor-assigned-queue.types';
import {
  entryStatusMeta,
  isEntryCheckedIn,
  normalizeIsExaminationFeePaid,
  resolveEntryQueueDate,
  resolveExaminationFeeBadge,
} from '../utils/doctor-assigned-queue-entry';

function makeEntry(overrides: Partial<DoctorAssignedQueueEntryDto>): DoctorAssignedQueueEntryDto {
  return {
    status: 'WAITING',
    visitType: 'SCHEDULED',
    presenceStatus: 'PRESENT',
    checkedInAt: '08:00',
    scheduledAt: '08:00',
    ...overrides,
  } as DoctorAssignedQueueEntryDto;
}

describe('doctor-assigned-queue-entry normalizer (contract A4)', () => {
  it('prefers the entry `date` field over legacy names and the page date', () => {
    const entry = makeEntry({ date: '2026-12-02', queueDate: '2026-12-01' });

    expect(resolveEntryQueueDate(entry, '2026-12-03')).toBe('2026-12-02');
  });

  it('treats RESERVED_NOT_ARRIVED as not checked in regardless of presence fallbacks', () => {
    const entry = makeEntry({
      status: 'RESERVED_NOT_ARRIVED',
      presenceStatus: 'PRESENT',
      checkedInAt: '08:00',
    });

    expect(isEntryCheckedIn(entry)).toBe(false);
    expect(entryStatusMeta(entry)).toEqual({
      label: 'Đã hẹn – chưa đến quầy',
      tone: 'amber',
    });
  });
});

describe('examination fee normalizer (additive BE field)', () => {
  it('keeps real booleans and maps missing/invalid values to null', () => {
    expect(normalizeIsExaminationFeePaid(true)).toBe(true);
    expect(normalizeIsExaminationFeePaid(false)).toBe(false);
    expect(normalizeIsExaminationFeePaid(undefined)).toBeNull();
    expect(normalizeIsExaminationFeePaid('false')).toBeNull();
    expect(normalizeIsExaminationFeePaid(0)).toBeNull();
  });

  it('only badges "Chưa trả phí khám" when the flag is exactly false', () => {
    expect(resolveExaminationFeeBadge(false, 0)).toEqual({
      label: 'Chưa trả phí khám',
      tone: 'amber',
    });
    expect(resolveExaminationFeeBadge(true, 500000)).toBeNull();
    expect(resolveExaminationFeeBadge(undefined, undefined)).toBeNull();
  });

  it('falls back to "Còn nợ phí khám" for unknown flag with a positive unpaid amount', () => {
    expect(resolveExaminationFeeBadge(null, 250000)).toEqual({
      label: 'Còn nợ phí khám',
      tone: 'amber',
    });
    expect(resolveExaminationFeeBadge(undefined, 0)).toBeNull();
    expect(resolveExaminationFeeBadge('unknown', 250000)).toEqual({
      label: 'Còn nợ phí khám',
      tone: 'amber',
    });
  });
});

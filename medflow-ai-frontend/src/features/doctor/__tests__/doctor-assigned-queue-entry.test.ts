import { describe, expect, it } from 'vitest';

import type { DoctorAssignedQueueEntryDto } from '../types/doctor-assigned-queue.types';
import {
  entryStatusMeta,
  isEntryCheckedIn,
  resolveEntryQueueDate,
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
      label: 'Đã giữ STT – chưa đến quầy',
      tone: 'amber',
    });
  });
});

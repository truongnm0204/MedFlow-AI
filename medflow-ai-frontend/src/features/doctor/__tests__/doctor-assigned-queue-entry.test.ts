import { describe, expect, it } from 'vitest';

import type { DoctorAssignedQueueEntryDto } from '../types/doctor-assigned-queue.types';
import {
  entryStatusMeta,
  isEntryCheckedIn,
  MANUAL_CALL_PRESENCE_REQUIRED_MESSAGE,
  normalizeIsExaminationFeePaid,
  normalizePresenceConfirmed,
  resolveEntryQueueDate,
  resolveExaminationFeeBadge,
  resolveManualCallAvailability,
  resolveManualCallErrorMessage,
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

describe('doctor manual call presence gate (additive BE presenceConfirmed)', () => {
  it('normalizes only real booleans and leaves legacy payloads null', () => {
    expect(normalizePresenceConfirmed(true)).toBe(true);
    expect(normalizePresenceConfirmed(false)).toBe(false);
    expect(normalizePresenceConfirmed(undefined)).toBeNull();
    expect(normalizePresenceConfirmed('true')).toBeNull();
    expect(normalizePresenceConfirmed(0)).toBeNull();
  });

  it('blocks calling RETURN_CONSULTATION entries with presenceConfirmed=false', () => {
    const entry = makeEntry({
      queueType: 'RETURN_CONSULTATION',
      presenceConfirmed: false,
      status: 'WAITING',
      isExaminationFeePaid: true,
    });

    expect(resolveManualCallAvailability(entry)).toEqual({
      canCall: false,
      disabledReason: MANUAL_CALL_PRESENCE_REQUIRED_MESSAGE,
    });
  });

  it('blocks AUTO_RETURN entries with presenceConfirmed=false', () => {
    const entry = makeEntry({
      queueType: 'AUTO_RETURN' as never,
      presenceConfirmed: false,
      status: 'WAITING',
      isExaminationFeePaid: true,
    });

    expect(resolveManualCallAvailability(entry).canCall).toBe(false);
  });

  it('allows calling when presenceConfirmed=true or legacy null', () => {
    expect(
      resolveManualCallAvailability(
        makeEntry({
          queueType: 'RETURN_CONSULTATION',
          presenceConfirmed: true,
          status: 'WAITING',
          isExaminationFeePaid: true,
        }),
      ),
    ).toEqual({ canCall: true, disabledReason: null });

    expect(
      resolveManualCallAvailability(
        makeEntry({
          queueType: 'RETURN_CONSULTATION',
          presenceConfirmed: null,
          status: 'WAITING',
          isExaminationFeePaid: true,
        }),
      ),
    ).toEqual({ canCall: true, disabledReason: null });
  });

  it('maps QUEUE_PRESENCE_REQUIRED and presence 409 detail to the call-ready message', () => {
    expect(
      resolveManualCallErrorMessage({
        response: { status: 409, data: { code: 'QUEUE_PRESENCE_REQUIRED' } },
      }),
    ).toBe(MANUAL_CALL_PRESENCE_REQUIRED_MESSAGE);

    expect(
      resolveManualCallErrorMessage({
        message: '[PATIENT_NOT_PRESENT] Bệnh nhân chưa xác nhận có mặt tại phòng khám.',
        response: { status: 409, data: {} },
      }),
    ).toBe(MANUAL_CALL_PRESENCE_REQUIRED_MESSAGE);
  });
});

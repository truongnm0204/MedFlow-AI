import { describe, expect, it } from 'vitest';

import type { ReceptionUpcomingAppointment } from '../types/reception.types';
import type { WorkbenchAppointment } from '../types/workbench.types';
import { resolveAppointmentPrimaryAction } from '../utils/workbench-actions';

function makeRow(overrides: Partial<WorkbenchAppointment> = {}): WorkbenchAppointment {
  const appointment = {
    appointmentId: 12,
    patientCode: 'BN-000091',
    patientName: 'Trần Quốc Bảo',
    status: 'BOOKED',
  } as unknown as ReceptionUpcomingAppointment;
  return {
    appointment,
    scheduledAt: '2026-12-02T09:00:00',
    appointmentDate: '2026-12-02',
    timeLabel: '09:00',
    dateLabel: '02/12/2026',
    lateAfter: '2026-12-02T09:10:00',
    slotEndsAt: '2026-12-02T09:30:00',
    checkInOpensAt: '2026-12-02T08:45:00',
    checkInClosesAt: '2026-12-02T09:30:00',
    checkInWindowClosed: true,
    timing: {
      state: 'expired',
      minutesFromScheduled: 45,
      scheduledStartAt: new Date('2026-12-02T09:00:00'),
      lateAfter: new Date('2026-12-02T09:10:00'),
      slotEndsAt: new Date('2026-12-02T09:30:00'),
      checkInOpensAt: new Date('2026-12-02T08:45:00'),
    },
    isLate: false,
    lateMinutes: null,
    ticketNo: null,
    ...overrides,
  };
}

describe('resolveAppointmentPrimaryAction — expired', () => {
  it('có checkInClosesAt → disabledReason kèm giờ đóng, gợi ý đổi ca/vãng lai', () => {
    const action = resolveAppointmentPrimaryAction(makeRow());
    expect(action.disabledReason).toBe(
      'Đã hết giờ check-in (đóng lúc 09:30) — đổi ca khác hoặc tạo lượt vãng lai.',
    );
  });

  it('thiếu checkInClosesAt → fallback slotEndsAt', () => {
    const action = resolveAppointmentPrimaryAction(makeRow({ checkInClosesAt: null }));
    expect(action.disabledReason).toBe(
      'Đã hết giờ check-in (đóng lúc 09:30) — đổi ca khác hoặc tạo lượt vãng lai.',
    );
  });

  it('thiếu cả hai → giữ câu fallback không giờ', () => {
    const action = resolveAppointmentPrimaryAction(
      makeRow({ checkInClosesAt: null, slotEndsAt: null }),
    );
    expect(action.disabledReason).toBe('Đã quá hạn khung giờ hẹn — chuyển sang khám vãng lai.');
  });
});

import { describe, expect, it } from 'vitest';

import {
  formatPatientLateNotice,
  formatPatientNoShowCheckInLine,
  isPatientAwaitingStatus,
  isPatientNoShowDisplay,
  PATIENT_NO_SHOW_NOTE,
  resolvePatientAppointmentTimeState,
  toAppointmentTimingSource,
} from '../utils/patient-appointment-time-state';

const BE_SOURCE = {
  lateAfter: '2026-10-13T09:15:00',
  slotEndsAt: '2026-10-13T09:30:00',
  scheduledAt: '2026-10-13T09:00:00',
  appointmentDate: '2026-10-13',
  timeRange: '09:00 - 09:30',
};

function localTime(hours: number, minutes: number, seconds = 0): Date {
  return new Date(2026, 9, 13, hours, minutes, seconds);
}

describe('resolvePatientAppointmentTimeState', () => {
  it('giữ before trước lateAfter do BE trả', () => {
    const timing = resolvePatientAppointmentTimeState(BE_SOURCE, localTime(9, 14, 59));

    expect(timing.state).toBe('before');
    expect(timing.lateAfter).toEqual(localTime(9, 15));
    expect(timing.slotEndsAt).toEqual(localTime(9, 30));
    expect(timing.slotEndsAtLabel).toBe('09:30');
    expect(formatPatientLateNotice(timing)).toBeNull();
  });

  it('chuyển late đúng mốc lateAfter và trả câu check-in tới hạn slotEndsAt', () => {
    const timing = resolvePatientAppointmentTimeState(BE_SOURCE, localTime(9, 15));

    expect(timing.state).toBe('late');
    expect(formatPatientLateNotice(timing)).toBe(
      'Vui lòng check-in tại quầy trước 09:30 (giờ kết thúc khung)',
    );
  });

  it('chuyển pastEnd khi chạm slotEndsAt', () => {
    const timing = resolvePatientAppointmentTimeState(BE_SOURCE, localTime(9, 30));

    expect(timing.state).toBe('pastEnd');
    expect(formatPatientLateNotice(timing)).toBeNull();
  });

  it('đọc thẳng lateAfter/slotEndsAt của BE, không fallback từ timeRange + ân hạn', () => {
    const timing = resolvePatientAppointmentTimeState(
      { ...BE_SOURCE, lateAfter: '2026-10-13T10:00:00', slotEndsAt: '2026-10-13T10:30:00' },
      localTime(9, 20),
    );

    expect(timing.state).toBe('before');
    expect(timing.slotEndsAtLabel).toBe('10:30');
  });

  it('chỉ có scheduledAt mà thiếu lateAfter/slotEndsAt thì không suy diễn', () => {
    const timing = resolvePatientAppointmentTimeState(
      {
        scheduledAt: '2026-10-13T10:00:00',
        appointmentDate: '2026-10-13',
        timeRange: '09:00 - 09:30',
      },
      localTime(10, 16),
    );

    expect(timing.state).toBe('before');
    expect(timing.lateAfter).toBeNull();
    expect(timing.slotEndsAt).toBeNull();
    expect(timing.slotEndsAtLabel).toBeNull();
  });

  it('lateAfter null từ BE nhưng có slotEndsAt vẫn bỏ late và chuyển pastEnd đúng hạn', () => {
    const source = { lateAfter: null, slotEndsAt: '2026-10-13T09:30:00' };

    expect(resolvePatientAppointmentTimeState(source, localTime(9, 20)).state).toBe('before');
    expect(resolvePatientAppointmentTimeState(source, localTime(9, 30)).state).toBe('pastEnd');
  });

  it('BE trả null cả hai field (không slot) thì không cảnh báo', () => {
    const timing = resolvePatientAppointmentTimeState(
      { ...BE_SOURCE, lateAfter: null, slotEndsAt: null },
      localTime(9, 20),
    );

    expect(timing).toEqual({
      state: 'before',
      lateAfter: null,
      slotEndsAt: null,
      slotEndsAtLabel: null,
    });
  });

  it('không có dữ liệu thì giữ before và không cảnh báo', () => {
    const timing = resolvePatientAppointmentTimeState({}, localTime(23, 0));

    expect(timing).toEqual({
      state: 'before',
      lateAfter: null,
      slotEndsAt: null,
      slotEndsAtLabel: null,
    });
  });
});

describe('isPatientNoShowDisplay', () => {
  it('NO_SHOW luôn hiển thị vắng mặt; pastEnd chỉ áp dụng cho nhóm chờ đến', () => {
    const pastEnd = resolvePatientAppointmentTimeState(BE_SOURCE, localTime(9, 31));
    const late = resolvePatientAppointmentTimeState(BE_SOURCE, localTime(9, 20));

    expect(isPatientNoShowDisplay('NO_SHOW', late)).toBe(true);
    expect(isPatientNoShowDisplay('CONFIRMED', pastEnd)).toBe(true);
    expect(isPatientNoShowDisplay('CHECKED_IN', pastEnd)).toBe(false);
    expect(isPatientNoShowDisplay('CONFIRMED', late)).toBe(false);
    expect(PATIENT_NO_SHOW_NOTE).toBe('Lịch hẹn đã quá khung giờ tiếp đón');
  });
});

describe('isPatientAwaitingStatus', () => {
  it('chỉ BOOKED/CONFIRMED/PENDING thuộc nhóm chờ đến giờ khám', () => {
    expect(isPatientAwaitingStatus('BOOKED')).toBe(true);
    expect(isPatientAwaitingStatus('CHECKED_IN')).toBe(false);
    expect(isPatientAwaitingStatus('COMPLETED')).toBe(false);
  });
});

describe('toAppointmentTimingSource', () => {
  it('map đủ lateAfter/slotEndsAt/scheduledAt của DTO bệnh nhân', () => {
    expect(
      toAppointmentTimingSource({
        scheduledDate: '2026-10-13',
        scheduledTimeRange: '09:00 - 09:30',
        scheduledAt: '2026-10-13T09:00:00',
        lateAfter: '2026-10-13T09:15:00',
        slotEndsAt: '2026-10-13T09:30:00',
        checkInOpensAt: '2026-10-13T07:00:00',
      }),
    ).toEqual({
      appointmentDate: '2026-10-13',
      timeRange: '09:00 - 09:30',
      scheduledAt: '2026-10-13T09:00:00',
      lateAfter: '2026-10-13T09:15:00',
      slotEndsAt: '2026-10-13T09:30:00',
      checkInOpensAt: '2026-10-13T07:00:00',
    });
  });
});

describe('formatPatientNoShowCheckInLine', () => {
  it('ưu tiên scheduledAt + slotEndsAt của BE', () => {
    expect(
      formatPatientNoShowCheckInLine({
        scheduledTimeRange: '09:00 - 09:30',
        scheduledAt: '2026-10-13T10:00:00',
        slotEndsAt: '2026-10-13T10:30:00',
      }),
    ).toBe('Không check-in trong khung giờ tiếp đón (10:00–10:30)');
  });

  it('fallback scheduledTimeRange khi BE chưa trả mốc ISO', () => {
    expect(formatPatientNoShowCheckInLine({ scheduledTimeRange: '09:00 - 09:30' })).toBe(
      'Không check-in trong khung giờ tiếp đón (09:00–09:30)',
    );
  });
});

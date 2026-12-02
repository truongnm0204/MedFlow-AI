import { describe, expect, it } from 'vitest';

import type { ReceptionAppointmentDetail } from '../types/checkin.types';
import { buildScheduledCheckInFromDetail } from '../utils/appointment-detail';

const DETAIL: ReceptionAppointmentDetail = {
  appointmentId: 77,
  appointmentCode: 'APT-2026-0077',
  patientCode: 'BN-000091',
  patientName: 'Trần Quốc Bảo',
  gender: 'MALE',
  birthYear: 1986,
  identityCard: '****** (Đã xác thực CCCD)',
  phoneNumber: '0912 345 678',
  doctorName: 'BS.CKII Nguyễn Văn Hùng',
  department: 'Khoa Nội',
  roomName: 'Phòng 205',
  scheduledAt: '2026-12-02T09:00:00',
  timeRange: '09:00 - 09:30',
  status: 'CONFIRMED',
  reason: 'Tái khám tăng huyết áp định kỳ',
  appointmentDate: '2026-12-02',
  dateOfBirth: '1986-05-14',
};

describe('buildScheduledCheckInFromDetail', () => {
  it('map reason, ngày hẹn, ngày sinh và giữ nguyên chuỗi CCCD BE trả', () => {
    const scheduled = buildScheduledCheckInFromDetail(DETAIL);

    expect(scheduled).toMatchObject({
      id: '77',
      appointmentId: 77,
      reason: 'Tái khám tăng huyết áp định kỳ',
      appointmentDate: '2026-12-02',
      dateOfBirth: '1986-05-14',
      scheduledAt: '2026-12-02T09:00:00',
      timeRange: '09:00 - 09:30',
      identityCard: '****** (Đã xác thực CCCD)',
      time: '09:00 - 09:30',
    });
    expect(scheduled.date).toContain('02/12/2026');
  });

  it('map lateAfter/slotEndsAt ISO từ DTO; null giữ null, field thiếu giữ undefined', () => {
    const withServerWindow = buildScheduledCheckInFromDetail({
      ...DETAIL,
      lateAfter: '2026-12-02T09:10:00+07:00',
      slotEndsAt: '2026-12-02T09:30:00+07:00',
      checkInOpensAt: '2026-12-02T08:45:00+07:00',
    });
    expect(withServerWindow.lateAfter).toBe('2026-12-02T09:10:00+07:00');
    expect(withServerWindow.slotEndsAt).toBe('2026-12-02T09:30:00+07:00');
    expect(withServerWindow.checkInOpensAt).toBe('2026-12-02T08:45:00+07:00');

    const noSlot = buildScheduledCheckInFromDetail({
      ...DETAIL,
      lateAfter: null,
      slotEndsAt: null,
      checkInOpensAt: null,
    });
    expect(noSlot.lateAfter).toBeNull();
    expect(noSlot.slotEndsAt).toBeNull();
    expect(noSlot.checkInOpensAt).toBeNull();

    const legacy = buildScheduledCheckInFromDetail(DETAIL);
    expect(legacy.lateAfter).toBeUndefined();
    expect(legacy.slotEndsAt).toBeUndefined();
    expect(legacy.checkInOpensAt).toBeUndefined();
  });

  it('reason rỗng/null không prefill; identityCard null thành chuỗi rỗng', () => {
    const scheduled = buildScheduledCheckInFromDetail({
      ...DETAIL,
      reason: null,
      identityCard: null,
      dateOfBirth: null,
    });

    expect(scheduled.reason).toBeNull();
    expect(scheduled.identityCard).toBe('');
    expect(scheduled.dateOfBirth).toBeNull();
  });
});

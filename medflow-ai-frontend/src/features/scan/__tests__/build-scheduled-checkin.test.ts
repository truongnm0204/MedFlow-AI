import { describe, expect, it } from 'vitest';

import type { ReceptionAppointmentDetail } from '@/features/reception/types/checkin.types';

import type { ScanResolveTarget } from '../types/scan.types';
import { buildScheduledCheckInAppointment } from '../utils/build-scheduled-checkin';

const BASE_TARGET: ScanResolveTarget = {
  patientCode: 'BN-000091',
  patientName: 'Trần Quốc Bảo',
  status: 'CONFIRMED',
  statusLabel: 'Đã xác nhận',
  scheduleCode: null,
  visitCode: null,
  scheduledReturnAt: null,
  expectedResultAt: null,
  appointmentId: 77,
  appointmentCode: 'APT-2026-0077',
  scheduledAt: '2026-12-01T02:00:00Z',
  scheduledTimeRange: '09:00 - 09:30',
  serviceName: 'Khám Nội tổng quát',
  roomName: 'Phòng 205',
  presenceState: null,
  assignedDoctorDisplay: null,
  diagnosticOrderId: null,
  orderCode: null,
  servicePointName: null,
  queueTicketNo: null,
};

function buildDetail(
  overrides: Partial<ReceptionAppointmentDetail> = {},
): ReceptionAppointmentDetail {
  return {
    appointmentId: 77,
    appointmentCode: 'APT-2026-0077',
    patientCode: 'BN-000091',
    patientName: 'Trần Quốc Bảo',
    gender: 'MALE',
    birthYear: 1986,
    identityCard: '079******123',
    phoneNumber: '0912 345 678',
    doctorName: 'BS.CKII Nguyễn Văn Hùng',
    department: 'Khoa Nội',
    roomName: 'Phòng 205',
    scheduledAt: '2026-12-01T09:00:00',
    timeRange: '09:00 - 09:30',
    status: 'CONFIRMED',
    ...overrides,
  };
}

describe('buildScheduledCheckInAppointment', () => {
  it('map đủ field từ ReceptionAppointmentDetail + target', () => {
    const scheduled = buildScheduledCheckInAppointment(buildDetail(), BASE_TARGET);

    expect(scheduled).toMatchObject({
      id: '77',
      appointmentId: 77,
      appointmentCode: 'APT-2026-0077',
      patientCode: 'BN-000091',
      patientName: 'Trần Quốc Bảo',
      gender: 'MALE',
      birthYear: 1986,
      phoneNumber: '0912 345 678',
      doctorName: 'BS.CKII Nguyễn Văn Hùng',
      department: 'Khoa Nội',
      roomName: 'Phòng 205',
      time: '09:00 - 09:30',
      status: 'BOOKED',
    });
    // CCCD backend đã che: hiển thị nguyên chuỗi che, không lộ plaintext.
    expect(scheduled.identityCard).toBe('079******123');
    expect(scheduled.date).toContain('01/12/2026');
  });

  it('gender lấy thẳng từ DTO, không parse nhãn', () => {
    const scheduled = buildScheduledCheckInAppointment(
      buildDetail({ gender: 'FEMALE' }),
      BASE_TARGET,
    );

    expect(scheduled.gender).toBe('FEMALE');
  });

  it('birthYear null → 0', () => {
    const scheduled = buildScheduledCheckInAppointment(
      buildDetail({ birthYear: null }),
      BASE_TARGET,
    );

    expect(scheduled.birthYear).toBe(0);
  });

  it('trạng thái CHECKED_IN giữ nguyên, còn lại BOOKED', () => {
    const checkedIn = buildScheduledCheckInAppointment(
      buildDetail({ status: 'CHECKED_IN' }),
      BASE_TARGET,
    );
    expect(checkedIn.status).toBe('CHECKED_IN');

    const cancelled = buildScheduledCheckInAppointment(
      buildDetail({ status: 'CANCELLED' }),
      BASE_TARGET,
    );
    expect(cancelled.status).toBe('BOOKED');
  });

  it('scheduledAt null → fallback ngày từ target', () => {
    const scheduled = buildScheduledCheckInAppointment(buildDetail({ scheduledAt: null }), {
      ...BASE_TARGET,
      scheduledAt: '2026-12-02T09:00:00',
    });

    expect(scheduled.date).toContain('02/12/2026');
  });

  it('DTO thiếu phòng/giờ → fallback target', () => {
    const scheduled = buildScheduledCheckInAppointment(
      buildDetail({ roomName: '', timeRange: '' }),
      BASE_TARGET,
    );

    expect(scheduled.roomName).toBe('Phòng 205');
    expect(scheduled.time).toBe('09:00 - 09:30');
  });
});

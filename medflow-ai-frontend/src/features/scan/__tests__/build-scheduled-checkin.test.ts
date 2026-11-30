import { describe, expect, it } from 'vitest';

import type { AppointmentListItem } from '@/features/appointment/types/appointment-list.types';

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

function buildDetail(overrides: Partial<AppointmentListItem> = {}): AppointmentListItem {
  return {
    id: '77',
    appointmentCode: 'APT-2026-0077',
    patientId: 'p-9',
    patientCode: 'BN-000091',
    patientName: 'Trần Quốc Bảo',
    patientRelationshipLabel: 'Bản thân',
    patientAgeLabel: '40 tuổi',
    patientBirthYearLabel: '1986 (40 tuổi)',
    patientBirthDateLabel: '15/08/1986 (40 tuổi) • Nam',
    patientPhone: '0912 345 678',
    serviceId: 's-1',
    serviceCode: 'DV-NOI-01',
    serviceName: 'Khám Nội tổng quát',
    specialtyId: 'sp-1',
    specialtyName: 'Nội tổng quát',
    departmentName: 'Khoa Nội',
    doctorId: 'd-1',
    doctorCode: 'BS-01',
    doctorName: 'BS.CKII Nguyễn Văn Hùng',
    doctorTitle: 'BS.CKII',
    doctorRoleLabel: 'Bác sĩ điều trị',
    roomCode: 'P.205',
    roomName: 'Phòng 205',
    roomZoneLabel: 'Tầng 2 - Nhà A',
    scheduledDate: '2026-12-01',
    scheduledDateBadge: 'Hôm nay, 01/12/2026',
    scheduledDateFullLabel: 'Thứ Ba, 01/12/2026 (Ca Sáng)',
    scheduledTimeRange: '09:00 - 09:30',
    bookingChannel: 'COUNTER',
    status: 'CONFIRMED',
    statusBannerLabel: 'ĐÃ XÁC NHẬN',
    listedFee: 250000,
    feePolicyNote: 'Khám tự nguyện',
    paymentStatus: 'UNPAID_AT_COUNTER',
    paymentStatusLabel: 'Chờ thanh toán tại quầy',
    bookedAt: '2026-11-20T08:00:00Z',
    ...overrides,
  };
}

describe('buildScheduledCheckInAppointment', () => {
  it('map đủ field từ AppointmentListItem + target', () => {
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
      date: 'Thứ Ba, 01/12/2026 (Ca Sáng)',
      status: 'BOOKED',
    });
    // Backend AppointmentDetailDto không trả nationalId → fallback rỗng để lễ tân đối chiếu.
    expect(scheduled.identityCard).toBe('');
  });

  it('gender Nữ + birthYear lấy từ patientBirthDateLabel', () => {
    const scheduled = buildScheduledCheckInAppointment(
      buildDetail({
        patientBirthYearLabel: undefined,
        patientBirthDateLabel: '02/03/1992 (34 tuổi) • Nữ',
      }),
      BASE_TARGET,
    );

    expect(scheduled.gender).toBe('FEMALE');
    expect(scheduled.birthYear).toBe(1992);
  });

  it('thiếu nhãn ngày sinh → ước tính năm sinh từ tuổi, gender OTHER', () => {
    const scheduled = buildScheduledCheckInAppointment(
      buildDetail({
        patientBirthYearLabel: undefined,
        patientBirthDateLabel: '35 tuổi',
      }),
      BASE_TARGET,
    );

    expect(scheduled.gender).toBe('OTHER');
    expect(scheduled.birthYear).toBe(new Date().getFullYear() - 35);
  });

  it('trạng thái CHECKED_IN giữ nguyên', () => {
    const scheduled = buildScheduledCheckInAppointment(
      buildDetail({ status: 'CHECKED_IN' }),
      BASE_TARGET,
    );

    expect(scheduled.status).toBe('CHECKED_IN');
  });

  it('target thiếu appointmentId → parse từ detail.id và fallback roomName/time', () => {
    const scheduled = buildScheduledCheckInAppointment(
      buildDetail({ roomName: '', scheduledTimeRange: '' }),
      { ...BASE_TARGET, appointmentId: null },
    );

    expect(scheduled.appointmentId).toBe(77);
    expect(scheduled.roomName).toBe('Phòng 205');
    expect(scheduled.time).toBe('09:00 - 09:30');
  });
});

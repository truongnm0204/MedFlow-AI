import { describe, expect, it, vi } from 'vitest';

import { apiClient } from '@/shared/lib/axios';

import { fetchPatientScanResolve, mapPatientScanResolveResponse } from '../api/patient-scan.api';

vi.mock('@/shared/lib/axios', () => ({
  apiClient: { get: vi.fn() },
}));

describe('mapPatientScanResolveResponse — target phẳng 4 loại', () => {
  it('RETURN_SCHEDULE: map đủ field RS, field loại khác = null', () => {
    const mapped = mapPatientScanResolveResponse({
      type: 'RETURN_SCHEDULE',
      code: 'rs-7k2mpq9xtb',
      state: 'ACTIVE',
      stateMessage: null,
      allowedActions: ['view'],
      target: {
        patientCode: 'BN-000077',
        patientName: 'Nguyễn Thị Mai',
        scheduleCode: 'VRS-202611-0001',
        visitCode: 'VIS-202611-1024',
        scheduledReturnAt: '2026-12-02T08:30:00',
        expectedResultAt: '2026-12-02T15:00:00',
        status: 'SCHEDULED',
        statusLabel: 'Đã lập phiếu hẹn',
        hospitalName: 'Bệnh viện MedFlow',
      },
    });

    expect(mapped.type).toBe('RETURN_SCHEDULE');
    expect(mapped.code).toBe('RS-7K2MPQ9XTB');
    expect(mapped.state).toBe('ACTIVE');
    expect(mapped.allowedActions).toEqual(['VIEW']);
    expect(mapped.target).toMatchObject({
      patientCode: 'BN-000077',
      patientName: 'Nguyễn Thị Mai',
      scheduleCode: 'VRS-202611-0001',
      visitCode: 'VIS-202611-1024',
      scheduledReturnAt: '2026-12-02T08:30:00',
      expectedResultAt: '2026-12-02T15:00:00',
      statusLabel: 'Đã lập phiếu hẹn',
      hospitalName: 'Bệnh viện MedFlow',
      appointmentCode: null,
      scheduledAt: null,
      scheduledTimeRange: null,
      orderCode: null,
      serviceName: null,
      servicePointName: null,
      roomName: null,
      departmentName: null,
      doctorName: null,
      queueTicketNo: null,
    });
  });

  it('APPOINTMENT: map lịch hẹn/dịch vụ/bác sĩ, field RS/VS/DO = null', () => {
    const mapped = mapPatientScanResolveResponse({
      type: 'APPOINTMENT',
      code: 'AP-7K2MPQ9XTB',
      state: 'ACTIVE',
      target: {
        patientCode: 'BN-000077',
        patientName: 'Nguyễn Thị Mai',
        appointmentCode: 'APT-77',
        scheduledAt: '2026-12-05T09:00:00',
        scheduledTimeRange: '09:00 - 09:30',
        serviceName: 'Khám nội tổng quát',
        roomName: 'P.201',
        departmentName: 'Khoa Nội',
        doctorName: 'BS. Lê Hoàng Minh',
        hospitalName: 'Bệnh viện MedFlow',
        status: 'SCHEDULED',
        statusLabel: 'Đã đặt lịch',
      },
    });

    expect(mapped.type).toBe('APPOINTMENT');
    expect(mapped.target?.appointmentCode).toBe('APT-77');
    expect(mapped.target).toMatchObject({
      scheduledAt: '2026-12-05T09:00:00',
      scheduledTimeRange: '09:00 - 09:30',
      serviceName: 'Khám nội tổng quát',
      roomName: 'P.201',
      departmentName: 'Khoa Nội',
      doctorName: 'BS. Lê Hoàng Minh',
      scheduleCode: null,
      visitCode: null,
      scheduledReturnAt: null,
      expectedResultAt: null,
      orderCode: null,
      servicePointName: null,
      queueTicketNo: null,
    });
  });

  it('VISIT: map lượt khám/hiện diện/bác sĩ, field khác = null', () => {
    const mapped = mapPatientScanResolveResponse({
      type: 'VISIT',
      code: 'VS-7K2MPQ9XTB',
      state: 'ACTIVE',
      target: {
        patientName: 'Nguyễn Thị Mai',
        visitCode: 'VIS-202611-1024',
        presenceState: 'PRESENT',
        roomName: 'P.201',
        departmentName: 'Khoa Nội',
        doctorName: 'BS. Lê Hoàng Minh',
        hospitalName: 'Bệnh viện MedFlow',
        status: 'IN_PROGRESS',
        statusLabel: 'Đang khám',
      },
    });

    expect(mapped.type).toBe('VISIT');
    expect(mapped.target).toMatchObject({
      visitCode: 'VIS-202611-1024',
      presenceState: 'PRESENT',
      roomName: 'P.201',
      doctorName: 'BS. Lê Hoàng Minh',
      scheduleCode: null,
      appointmentCode: null,
      scheduledAt: null,
      orderCode: null,
      queueTicketNo: null,
    });
  });

  it('DIAGNOSTIC_ORDER: map chỉ định/điểm thực hiện/số thứ tự, field khác = null', () => {
    const mapped = mapPatientScanResolveResponse({
      type: 'DIAGNOSTIC_ORDER',
      code: 'DO-7K2MPQ9XTB',
      state: 'ACTIVE',
      target: {
        patientName: 'Nguyễn Thị Mai',
        visitCode: 'VIS-202611-1024',
        orderCode: 'CLS-501',
        serviceName: 'X-quang ngực thẳng',
        servicePointName: 'Phòng X-quang 1',
        roomName: 'P.105',
        departmentName: 'Khoa Chẩn đoán hình ảnh',
        queueTicketNo: 'A012',
        hospitalName: 'Bệnh viện MedFlow',
        status: 'WAITING',
        statusLabel: 'Chờ thực hiện',
      },
    });

    expect(mapped.type).toBe('DIAGNOSTIC_ORDER');
    expect(mapped.target).toMatchObject({
      orderCode: 'CLS-501',
      serviceName: 'X-quang ngực thẳng',
      servicePointName: 'Phòng X-quang 1',
      roomName: 'P.105',
      departmentName: 'Khoa Chẩn đoán hình ảnh',
      queueTicketNo: 'A012',
      scheduleCode: null,
      appointmentCode: null,
      scheduledAt: null,
    });
  });

  it('shape lệch/null: không sập, type UNKNOWN, target null, actions rỗng', () => {
    expect(mapPatientScanResolveResponse(null)).toEqual({
      type: 'UNKNOWN',
      code: '',
      state: 'UNKNOWN',
      stateMessage: null,
      target: null,
      allowedActions: [],
    });

    const mapped = mapPatientScanResolveResponse({
      type: 'SOMETHING_ELSE',
      code: '  rs-abc  ',
      state: 'BROKEN',
      target: 'not-an-object',
      allowedActions: [null, 'view', ''],
    });

    expect(mapped.type).toBe('UNKNOWN');
    expect(mapped.code).toBe('RS-ABC');
    expect(mapped.state).toBe('UNKNOWN');
    expect(mapped.target).toBeNull();
    expect(mapped.allowedActions).toEqual(['VIEW']);
  });

  it('target null (REVOKED) vẫn map stateMessage', () => {
    const mapped = mapPatientScanResolveResponse({
      type: 'APPOINTMENT',
      code: 'AP-7K2MPQ9XTB',
      state: 'REVOKED',
      stateMessage: 'Mã quét đã bị thu hồi.',
      target: null,
      allowedActions: [],
    });

    expect(mapped.state).toBe('REVOKED');
    expect(mapped.stateMessage).toBe('Mã quét đã bị thu hồi.');
    expect(mapped.target).toBeNull();
  });
});

describe('fetchPatientScanResolve', () => {
  it('gọi đúng endpoint /patient/scan/{code} không kèm /api/v1 và chuẩn hoá response', async () => {
    vi.mocked(apiClient.get).mockResolvedValue({
      data: {
        type: 'VISIT',
        code: 'VS-7K2MPQ9XTB',
        state: 'ACTIVE',
        target: { visitCode: 'VIS-202611-1024' },
        allowedActions: ['VIEW'],
      },
    });

    const result = await fetchPatientScanResolve(' VS-7K2MPQ9XTB ');

    expect(apiClient.get).toHaveBeenCalledWith('/patient/scan/VS-7K2MPQ9XTB', {
      signal: undefined,
    });
    expect(result.type).toBe('VISIT');
    expect(result.target?.visitCode).toBe('VIS-202611-1024');
  });
});

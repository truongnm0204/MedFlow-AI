import { describe, expect, it } from 'vitest';

import { mapScanResolveResponse } from '../api/scan.api';

describe('mapScanResolveResponse — target phẳng 4 loại', () => {
  it('RETURN_SCHEDULE: map đủ field RS, các field AP/VS/DO = null', () => {
    const mapped = mapScanResolveResponse({
      type: 'RETURN_SCHEDULE',
      code: 'rs-7k2mpq9xtb',
      state: 'active',
      stateMessage: null,
      allowedActions: ['arrive', ' view '],
      target: {
        patientCode: 'BN-01',
        patientName: 'Nguyễn Thị Mai',
        status: 'SCHEDULED',
        statusLabel: 'Đã lập phiếu hẹn',
        scheduleCode: 'VRS-202611-0001',
        visitCode: 'VIS-01',
        scheduledReturnAt: '2026-12-03T08:00:00Z',
        expectedResultAt: '2026-12-02T08:00:00Z',
      },
    });

    expect(mapped.type).toBe('RETURN_SCHEDULE');
    expect(mapped.code).toBe('RS-7K2MPQ9XTB');
    expect(mapped.state).toBe('ACTIVE');
    expect(mapped.allowedActions).toEqual(['ARRIVE', 'VIEW']);
    expect(mapped.target).toMatchObject({
      scheduleCode: 'VRS-202611-0001',
      visitCode: 'VIS-01',
      scheduledReturnAt: '2026-12-03T08:00:00Z',
      expectedResultAt: '2026-12-02T08:00:00Z',
      appointmentId: null,
      appointmentCode: null,
      scheduledAt: null,
      scheduledTimeRange: null,
      serviceName: null,
      roomName: null,
      presenceState: null,
      assignedDoctorDisplay: null,
      diagnosticOrderId: null,
      orderCode: null,
      servicePointName: null,
      queueTicketNo: null,
    });
  });

  it('APPOINTMENT: map appointmentId (number hoặc chuỗi số) và field AP, field khác = null', () => {
    const mapped = mapScanResolveResponse({
      type: 'APPOINTMENT',
      code: 'AP-7K2MPQ9XTB',
      state: 'ACTIVE',
      allowedActions: ['CHECKIN', 'VIEW'],
      target: {
        patientCode: 'BN-02',
        patientName: 'Trần Quốc Bảo',
        status: 'CONFIRMED',
        statusLabel: 'Đã xác nhận',
        appointmentId: '77',
        appointmentCode: 'APT-2026-0077',
        scheduledAt: '2026-12-01T02:00:00Z',
        scheduledTimeRange: '09:00 - 09:30',
        serviceName: 'Khám Nội tổng quát',
        roomName: 'Phòng 205',
      },
    });

    expect(mapped.type).toBe('APPOINTMENT');
    expect(mapped.target?.appointmentId).toBe(77);
    expect(mapped.target).toMatchObject({
      appointmentCode: 'APT-2026-0077',
      scheduledAt: '2026-12-01T02:00:00Z',
      scheduledTimeRange: '09:00 - 09:30',
      serviceName: 'Khám Nội tổng quát',
      roomName: 'Phòng 205',
      scheduleCode: null,
      presenceState: null,
      orderCode: null,
    });
  });

  it('VISIT: map visitCode/presenceState/assignedDoctorDisplay/roomName, field khác = null', () => {
    const mapped = mapScanResolveResponse({
      type: 'VISIT',
      code: 'VS-7K2MPQ9XTB',
      state: 'ACTIVE',
      allowedActions: ['VIEW'],
      target: {
        patientCode: 'BN-03',
        patientName: 'Lê Thị Hà',
        status: 'IN_PROGRESS',
        statusLabel: 'Đang khám',
        visitCode: 'VIS-202612-0102',
        presenceState: 'PRESENT',
        assignedDoctorDisplay: 'BS.CKII Nguyễn Văn Hùng',
        roomName: 'Phòng 206',
      },
    });

    expect(mapped.type).toBe('VISIT');
    expect(mapped.target).toMatchObject({
      visitCode: 'VIS-202612-0102',
      presenceState: 'PRESENT',
      assignedDoctorDisplay: 'BS.CKII Nguyễn Văn Hùng',
      roomName: 'Phòng 206',
      scheduleCode: null,
      appointmentId: null,
      orderCode: null,
      queueTicketNo: null,
    });
  });

  it('DIAGNOSTIC_ORDER: map orderCode/servicePointName/queueTicketNo/diagnosticOrderId, field khác = null', () => {
    const mapped = mapScanResolveResponse({
      type: 'DIAGNOSTIC_ORDER',
      code: 'DO-7K2MPQ9XTB',
      state: 'ACTIVE',
      allowedActions: ['VIEW'],
      target: {
        patientCode: 'BN-04',
        patientName: 'Phạm Minh Khoa',
        status: 'IN_PROGRESS',
        statusLabel: 'Đang thực hiện',
        visitCode: 'VIS-202612-0103',
        diagnosticOrderId: 501,
        orderCode: 'CLS-202612-0501',
        serviceName: 'Xét nghiệm công thức máu',
        servicePointName: 'Điểm lấy mẫu 01',
        roomName: 'Phòng lấy mẫu 201',
        queueTicketNo: 'A005',
      },
    });

    expect(mapped.type).toBe('DIAGNOSTIC_ORDER');
    expect(mapped.target?.diagnosticOrderId).toBe(501);
    expect(mapped.target).toMatchObject({
      orderCode: 'CLS-202612-0501',
      serviceName: 'Xét nghiệm công thức máu',
      servicePointName: 'Điểm lấy mẫu 01',
      roomName: 'Phòng lấy mẫu 201',
      queueTicketNo: 'A005',
      scheduleCode: null,
      appointmentId: null,
      presenceState: null,
    });
  });

  it('APPOINTMENT: map lateAfter/slotEndsAt khi BE trả, giữ undefined khi response cũ vắng field', () => {
    const withFields = mapScanResolveResponse({
      type: 'APPOINTMENT',
      code: 'AP-7K2MPQ9XTB',
      state: 'ACTIVE',
      target: {
        appointmentId: 77,
        appointmentCode: 'APT-2026-0077',
        scheduledAt: '2026-12-01T09:00:00',
        scheduledTimeRange: '09:00 - 09:30',
        lateAfter: '2026-12-01T09:15:00',
        slotEndsAt: '2026-12-01T09:30:00',
        checkInOpensAt: '2026-12-01T08:45:00',
      },
      allowedActions: ['CHECKIN'],
    });

    expect(withFields.target?.lateAfter).toBe('2026-12-01T09:15:00');
    expect(withFields.target?.slotEndsAt).toBe('2026-12-01T09:30:00');
    expect(withFields.target?.checkInOpensAt).toBe('2026-12-01T08:45:00');

    const withoutFields = mapScanResolveResponse({
      type: 'APPOINTMENT',
      code: 'AP-7K2MPQ9XTB',
      state: 'ACTIVE',
      target: { appointmentId: 77 },
      allowedActions: ['CHECKIN'],
    });

    expect(withoutFields.target?.lateAfter).toBeUndefined();
    expect(withoutFields.target?.slotEndsAt).toBeUndefined();
    expect(withoutFields.target?.checkInOpensAt).toBeUndefined();
  });

  it('shape lệch/null: không sập, type UNKNOWN, target null', () => {
    const mapped = mapScanResolveResponse({ type: 'LẠ', code: null, state: null, target: null });

    expect(mapped.type).toBe('UNKNOWN');
    expect(mapped.code).toBe('');
    expect(mapped.state).toBe('UNKNOWN');
    expect(mapped.target).toBeNull();
    expect(mapped.allowedActions).toEqual([]);
  });

  it('target numeric fields không hợp lệ → null', () => {
    const mapped = mapScanResolveResponse({
      type: 'APPOINTMENT',
      code: 'AP-7K2MPQ9XTB',
      state: 'ACTIVE',
      target: { appointmentId: 'abc', diagnosticOrderId: Number.NaN },
      allowedActions: [],
    });

    expect(mapped.target?.appointmentId).toBeNull();
    expect(mapped.target?.diagnosticOrderId).toBeNull();
  });
});

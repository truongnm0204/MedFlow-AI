import type {
  VisitReturnScheduleDto,
  VisitReturnScheduleTicketDto,
} from '../types/return-schedule.types';

function hoursFromNow(hours: number): string {
  return new Date(Date.now() + hours * 3_600_000).toISOString();
}

function daysFromNow(days: number): string {
  return new Date(Date.now() + days * 86_400_000).toISOString();
}

function daysAgo(days: number): string {
  return new Date(Date.now() - days * 86_400_000).toISOString();
}

export function buildActiveReturnSchedule(
  overrides?: Partial<VisitReturnScheduleDto>,
): VisitReturnScheduleDto {
  return {
    id: 501,
    scheduleCode: 'VRS-202611-0001',
    hospitalId: 1,
    visitId: 1024,
    visitCode: 'VIS-202611-1024',
    patientId: 77,
    patientCode: 'BN-000077',
    patientName: 'Nguyễn Thị Mai',
    diagnosticOrderId: 2048,
    diagnosticOrderCode: 'DIA-202611-0201',
    expectedResultAt: hoursFromNow(26),
    scheduledReturnAt: hoursFromNow(50),
    status: 'SCHEDULED',
    statusLabel: 'Đã lập phiếu hẹn',
    instructions: 'Mang theo phiếu hẹn và giấy tờ tùy thân khi quay lại.',
    note: null,
    arrivedAt: null,
    noShowAt: null,
    incompleteAt: null,
    rescheduleCount: 0,
    createdAt: daysAgo(0),
    createdByUserId: 304,
    createdByStaffName: 'CN. Lê Hoàng Minh',
    lastStatusChangedAt: null,
    version: 1,
    incompleteDeadline: daysFromNow(9),
    isIncompleteDue: false,
    ...overrides,
  };
}

export function buildRescheduledReturnSchedule(): VisitReturnScheduleDto {
  return buildActiveReturnSchedule({
    id: 502,
    scheduleCode: 'VRS-202611-0002',
    status: 'RESCHEDULED',
    statusLabel: 'Đã đổi lịch hẹn',
    rescheduleCount: 1,
    patientName: 'Trần Văn Hùng',
    patientCode: 'BN-000102',
  });
}

export function buildArrivedReturnSchedule(): VisitReturnScheduleDto {
  return buildActiveReturnSchedule({
    id: 503,
    scheduleCode: 'VRS-202611-0003',
    status: 'ARRIVED',
    statusLabel: 'Đã quay lại',
    arrivedAt: hoursFromNow(49),
    patientName: 'Phạm Thu Hà',
    patientCode: 'BN-000233',
  });
}

export function buildIncompleteReturnSchedule(
  overrides?: Partial<VisitReturnScheduleDto>,
): VisitReturnScheduleDto {
  return buildActiveReturnSchedule({
    id: 504,
    scheduleCode: 'VRS-202611-0004',
    status: 'INCOMPLETE',
    statusLabel: 'Lượt khám chưa hoàn tất',
    scheduledReturnAt: daysAgo(10),
    expectedResultAt: daysAgo(11),
    incompleteAt: daysAgo(3),
    incompleteDeadline: daysAgo(3),
    isIncompleteDue: true,
    patientName: 'Lê Văn Tâm',
    patientCode: 'BN-000315',
    ...overrides,
  });
}

export function buildNoShowDueReturnSchedule(): VisitReturnScheduleDto {
  // Status vẫn SCHEDULED nhưng backend gắn cờ isIncompleteDue (quá hạn 7 ngày, job chưa sweep).
  return buildActiveReturnSchedule({
    id: 505,
    scheduleCode: 'VRS-202611-0005',
    scheduledReturnAt: daysAgo(10),
    expectedResultAt: daysAgo(11),
    incompleteDeadline: daysAgo(3),
    isIncompleteDue: true,
    incompleteAt: null,
    patientName: 'Vũ Thị Lan',
    patientCode: 'BN-000402',
  });
}

export function buildCancelledReturnSchedule(
  overrides?: Partial<VisitReturnScheduleDto>,
): VisitReturnScheduleDto {
  return buildActiveReturnSchedule({
    id: 506,
    scheduleCode: 'VRS-202611-0006',
    status: 'CANCELLED',
    statusLabel: 'Đã hủy',
    cancelledAt: daysAgo(1),
    cancelReason: 'Bệnh nhân đã nhận kết quả trực tiếp, không cần quay lại.',
    patientName: 'Đỗ Văn Bình',
    patientCode: 'BN-000511',
    ...overrides,
  });
}

export function buildReturnScheduleTicket(
  overrides?: Partial<VisitReturnScheduleTicketDto>,
): VisitReturnScheduleTicketDto {
  return {
    ticketTitle: 'PHIẾU HẸN TRẢ KẾT QUẢ CẬN LÂM SÀNG',
    scheduleCode: 'VRS-202611-0001',
    scanCode: 'RS-7K2MPQ9XTB',
    scanUrl: 'http://localhost:5173/s/RS-7K2MPQ9XTB',
    visitCode: 'VIS-202611-1024',
    hospitalName: 'Bệnh viện MedFlow',
    hospitalAddress: '123 Đường Y tế, Quận 1, TP.HCM',
    departmentName: 'Khoa Xét nghiệm & Chẩn đoán hình ảnh',
    patientCode: 'BN-000077',
    patientFullName: 'Nguyễn Thị Mai',
    dateOfBirth: '1990-05-15',
    gender: 'Nữ',
    phone: '0901234567',
    doctorName: 'BS. Nguyễn Minh Đức',
    doctorTitle: 'BS.CK1',
    orderCodes: ['DIA-202611-0201'],
    serviceNames: ['Xét nghiệm công thức máu', 'Siêu âm ổ bụng tổng quát'],
    expectedResultAt: hoursFromNow(26),
    scheduledReturnAt: hoursFromNow(50),
    incompleteDeadline: daysFromNow(9),
    status: 'SCHEDULED',
    statusLabel: 'Đã lập phiếu hẹn',
    instructions: 'Mang theo phiếu hẹn và giấy tờ tùy thân khi quay lại.',
    note: null,
    returnLocation: 'Quầy Tiếp Đón',
    createdByStaffName: 'CN. Lê Hoàng Minh',
    createdAt: daysAgo(0),
    printedAt: new Date().toISOString(),
    copies: 1,
    ...overrides,
  };
}

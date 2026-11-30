// Kiểu dữ liệu phiếu hẹn trả kết quả cận lâm sàng (G5 — #873/#874, Baseline IX.4).
// Ánh xạ verbatim camelCase từ VisitReturnScheduleDtos.cs của backend.

export interface VisitReturnScheduleDto {
  id: number;
  scheduleCode: string;
  hospitalId: number;
  visitId: number;
  visitCode?: string | null;
  patientId?: number | null;
  patientCode?: string | null;
  patientName?: string | null;
  diagnosticOrderId?: number | null;
  diagnosticOrderCode?: string | null;
  expectedResultAt: string;
  scheduledReturnAt: string;
  status: string;
  statusLabel: string;
  instructions?: string | null;
  note?: string | null;
  arrivedAt?: string | null;
  noShowAt?: string | null;
  incompleteAt?: string | null;
  rescheduleCount: number;
  createdAt: string;
  createdByUserId?: number | null;
  createdByStaffName?: string | null;
  lastStatusChangedAt?: string | null;
  version: number;
  incompleteDeadline: string;
  isIncompleteDue: boolean;
}

export interface VisitReturnScheduleListResponseDto {
  items: VisitReturnScheduleDto[];
  total: number;
}

export interface VisitReturnScheduleTicketDto {
  ticketTitle: string;
  scheduleCode: string;
  /** Mã QR thật trên phiếu (`RS-XXXXXXXXXX`) — QR-1; phiếu cũ có thể chưa có. */
  scanCode?: string | null;
  /** URL đầy đủ mã hoá trong QR (`https://<domain>/s/<CODE>`) — QR-1. */
  scanUrl?: string | null;
  visitCode?: string | null;
  hospitalName: string;
  hospitalAddress?: string | null;
  departmentName?: string | null;
  patientCode: string;
  patientFullName: string;
  dateOfBirth?: string | null;
  gender?: string | null;
  phone?: string | null;
  doctorName?: string | null;
  doctorTitle?: string | null;
  orderCodes: string[];
  serviceNames: string[];
  expectedResultAt: string;
  scheduledReturnAt: string;
  incompleteDeadline: string;
  status: string;
  statusLabel: string;
  instructions?: string | null;
  note?: string | null;
  returnLocation: string;
  createdByStaffName?: string | null;
  createdAt: string;
  printedAt: string;
  copies: number;
}

export interface CreateVisitReturnScheduleRequest {
  visitId?: string;
  diagnosticOrderId?: string;
  expectedResultAt: string;
  scheduledReturnAt: string;
  instructions?: string;
  note?: string;
}

export interface RescheduleVisitReturnScheduleRequest {
  scheduledReturnAt: string;
  expectedResultAt?: string;
  reason?: string;
}

export interface ArriveVisitReturnScheduleRequest {
  note?: string;
}

export interface MarkVisitReturnScheduleNoShowRequest {
  reason?: string;
}

export interface PrintVisitReturnScheduleTicketRequest {
  copies?: number;
  reason?: string;
}

export interface GetVisitReturnSchedulesParams {
  visitId?: string;
  status?: string;
  date?: string;
  fromDate?: string;
  toDate?: string;
  limit?: number;
}

export type VisitReturnScheduleStatus =
  'SCHEDULED' | 'RESCHEDULED' | 'ARRIVED' | 'NO_SHOW' | 'INCOMPLETE' | 'CANCELLED' | string;

/** Trạng thái còn có thể đổi lịch / ghi nhận đến / không đến (SCHEDULED, RESCHEDULED — theo VisitReturnScheduleStatuses.Active). */
export const ACTIVE_RETURN_SCHEDULE_STATUSES = ['SCHEDULED', 'RESCHEDULED'] as const;

export function isActiveReturnScheduleStatus(status: string | null | undefined): boolean {
  if (!status) return false;
  const normalized = status.trim().toUpperCase().replace(/[- ]/g, '_');
  return normalized === 'SCHEDULED' || normalized === 'RESCHEDULED';
}

export function normalizeReturnScheduleStatus(status: string | null | undefined): string {
  if (!status) return '';
  return status.trim().toUpperCase().replace(/[- ]/g, '_');
}

/**
 * Phiếu hẹn được coi là Incomplete Visit khi backend đánh dấu INCOMPLETE,
 * đã ghi nhận incompleteAt, hoặc đã quá hạn incompleteDeadline (isIncompleteDue).
 */
export function isIncompleteReturnSchedule(
  schedule: Pick<VisitReturnScheduleDto, 'status' | 'incompleteAt' | 'isIncompleteDue'>,
): boolean {
  return (
    normalizeReturnScheduleStatus(schedule.status) === 'INCOMPLETE' ||
    Boolean(schedule.incompleteAt) ||
    Boolean(schedule.isIncompleteDue)
  );
}

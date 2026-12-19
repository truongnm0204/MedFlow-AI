// Kiểu dữ liệu phiếu hẹn trả kết quả cận lâm sàng (G5 — #873/#874, Baseline IX.4).
// Ánh xạ verbatim camelCase từ VisitReturnScheduleDtos.cs của backend.

import { AxiosError } from 'axios';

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
  /** #1007: thời điểm huỷ phiếu (backend trả khi status CANCELLED). */
  cancelledAt?: string | null;
  /** #1007: lý do huỷ phiếu — audit bắt buộc khi huỷ. */
  cancelReason?: string | null;
  /** ISO nullable — giờ dự kiến được gọi vào bác sĩ (BE giữ chỗ, đọc defensive). */
  estimatedCallAt?: string | null;
  /** ISO nullable — hết hạn giữ chỗ quay lại; đang giữ chỗ khi còn hạn. */
  holdExpiresAt?: string | null;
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
  /** ISO nullable — giờ dự kiến được gọi vào bác sĩ (BE giữ chỗ, đọc defensive). */
  estimatedCallAt?: string | null;
  /** ISO nullable — hết hạn giữ chỗ quay lại; đang giữ chỗ khi còn hạn. */
  holdExpiresAt?: string | null;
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

export interface CancelVisitReturnScheduleRequest {
  /** Lý do huỷ — BẮT BUỘC theo contract #1007 (audit). */
  reason: string;
  note?: string;
}

/** Mã lỗi backend khi phiếu không ở trạng thái cho phép huỷ (409). */
export const INVALID_STATE_ERROR_CODE = 'INVALID_STATE';

/** Thông điệp tiếng Việt cho lỗi 409 [INVALID_STATE] khi huỷ phiếu hẹn. */
export const CANCEL_INVALID_STATE_MESSAGE = 'Phiếu không ở trạng thái cho phép huỷ.';

/**
 * #1007: map lỗi huỷ phiếu — đọc `error.response.data.code` trước.
 * Trả thông điệp INVALID_STATE tiếng Việt khi backend trả 409 [INVALID_STATE];
 * ngược lại trả null để caller rơi về getErrorMessage mặc định.
 */
export function getCancelReturnScheduleErrorMessage(error: unknown): string | null {
  if (error instanceof AxiosError) {
    const data = error.response?.data as { code?: unknown } | undefined;
    if (
      error.response?.status === 409 &&
      data &&
      typeof data === 'object' &&
      data.code === INVALID_STATE_ERROR_CODE
    ) {
      return CANCEL_INVALID_STATE_MESSAGE;
    }
  }
  return null;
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

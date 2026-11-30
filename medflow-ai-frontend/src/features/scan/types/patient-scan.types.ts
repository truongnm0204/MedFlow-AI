import type { ScanResolveState, ScanTargetType } from './scan.types';

// Contract `GET /patient/scan/{code}` (backend PR-5 #908). Bệnh nhân chỉ xem: target tối giản,
// không có id nội bộ hay dữ liệu lâm sàng; `allowedActions` luôn chỉ có VIEW.

/**
 * Shape phẳng chung cho cả 4 loại phiếu; chỉ field tương ứng được populate, còn lại null
 * (backend `PatientScanTargetDto`).
 */
export interface PatientScanTarget {
  /** Mọi loại phiếu. */
  patientCode: string | null;
  patientName: string | null;
  status: string | null;
  statusLabel: string | null;
  /** RETURN_SCHEDULE. */
  scheduleCode: string | null;
  visitCode: string | null;
  scheduledReturnAt: string | null;
  expectedResultAt: string | null;
  /** APPOINTMENT. */
  appointmentCode: string | null;
  scheduledAt: string | null;
  scheduledTimeRange: string | null;
  /** VISIT. */
  presenceState: string | null;
  /** APPOINTMENT / DIAGNOSTIC_ORDER. */
  serviceName: string | null;
  /** DIAGNOSTIC_ORDER. */
  orderCode: string | null;
  servicePointName: string | null;
  queueTicketNo: string | null;
  /** Vị trí hiển thị trên phiếu. */
  roomName: string | null;
  departmentName: string | null;
  hospitalName: string | null;
  doctorName: string | null;
}

export interface PatientScanResolveResponse {
  type: ScanTargetType;
  code: string;
  state: ScanResolveState;
  stateMessage: string | null;
  /** `null` với mã đã thu hồi (REVOKED) — backend không trả dữ liệu đích. */
  target: PatientScanTarget | null;
  allowedActions: string[];
}

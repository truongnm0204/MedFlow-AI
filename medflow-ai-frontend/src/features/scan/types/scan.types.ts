// Kiểu dữ liệu quét mã phiếu (QR contract `GET /scan/resolve` — plan mục 3, backend PR-3 #906).
// Bước 2: backend resolve cả 4 loại RETURN_SCHEDULE / APPOINTMENT / VISIT / DIAGNOSTIC_ORDER.

export type ScanTargetType =
  'RETURN_SCHEDULE' | 'APPOINTMENT' | 'VISIT' | 'DIAGNOSTIC_ORDER' | 'UNKNOWN';

export type ScanResolveState = 'ACTIVE' | 'PROCESSED' | 'EXPIRED' | 'REVOKED' | 'UNKNOWN';

/**
 * Target là MỘT shape phẳng chung cho cả 4 loại phiếu; chỉ field tương ứng được populate,
 * còn lại null (backend `ScanResolveTargetDto`). FE không cần union type.
 */
export interface ScanResolveTarget {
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
  appointmentId: number | null;
  appointmentCode: string | null;
  scheduledAt: string | null;
  scheduledTimeRange: string | null;
  /** `ScanResolveTargetDto.LateAfter` (ISO 8601) khi BE trả; vắng hẳn → FE fallback 15 phút. */
  lateAfter?: string | null;
  /** `ScanResolveTargetDto.SlotEndsAt` (ISO 8601) khi BE trả; vắng hẳn → FE fallback theo timeRange. */
  slotEndsAt?: string | null;
  /** `ScanResolveTargetDto.CheckInOpensAt` (ISO 8601); thiếu → không khoá check-in. */
  checkInOpensAt?: string | null;
  serviceName: string | null;
  roomName: string | null;
  /** VISIT. */
  presenceState: string | null;
  assignedDoctorDisplay: string | null;
  /** DIAGNOSTIC_ORDER. */
  diagnosticOrderId: number | null;
  orderCode: string | null;
  servicePointName: string | null;
  queueTicketNo: string | null;
}

export interface ScanResolveResponse {
  type: ScanTargetType;
  code: string;
  state: ScanResolveState;
  stateMessage: string | null;
  /** `null` với mã đã thu hồi (REVOKED) — backend không trả dữ liệu đích. */
  target: ScanResolveTarget | null;
  allowedActions: string[];
}

export const SCAN_TARGET_TYPE_LABELS: Readonly<Record<ScanTargetType, string>> = {
  RETURN_SCHEDULE: 'Phiếu hẹn trả kết quả cận lâm sàng',
  APPOINTMENT: 'Phiếu hẹn khám',
  VISIT: 'Phiếu lượt khám',
  DIAGNOSTIC_ORDER: 'Phiếu chỉ định cận lâm sàng',
  UNKNOWN: 'Phiếu chưa xác định',
};

export const SCAN_STATE_LABELS: Readonly<Record<ScanResolveState, string>> = {
  ACTIVE: 'Còn hiệu lực',
  PROCESSED: 'Đã xử lý',
  EXPIRED: 'Hết hiệu lực',
  REVOKED: 'Đã thu hồi',
  UNKNOWN: 'Không xác định',
};

/** Trạng thái hiện diện lượt khám (backend `VisitPresenceStates`). */
export const SCAN_PRESENCE_STATE_LABELS: Readonly<Record<string, string>> = {
  PRESENT: 'Đang có mặt tại cơ sở',
  LEFT: 'Đã rời cơ sở',
  DEFERRED: 'Tạm hoãn lượt khám',
};

/** Thông điệp dự phòng khi backend không trả `stateMessage` (mã hết hạn/đã xử lý vẫn là 200). */
export const SCAN_STATE_FALLBACK_MESSAGES: Readonly<Record<ScanResolveState, string>> = {
  ACTIVE: '',
  PROCESSED: 'Phiếu hẹn đã được xử lý hoặc lượt khám đã kết thúc.',
  EXPIRED: 'Phiếu hẹn đã hết hiệu lực. Vui lòng liên hệ quầy tiếp đón để được hỗ trợ.',
  REVOKED: 'Mã quét đã bị thu hồi. Vui lòng in lại phiếu hẹn mới.',
  UNKNOWN: 'Không xác định được trạng thái phiếu hẹn. Vui lòng kiểm tra lại.',
};

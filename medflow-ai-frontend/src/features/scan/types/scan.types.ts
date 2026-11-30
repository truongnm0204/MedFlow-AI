// Kiểu dữ liệu quét mã phiếu (QR-1 — contract `GET /scan/resolve` đã chốt trong plan mục 3).
// Bước 1 chỉ trả `RETURN_SCHEDULE`; các loại AP/VS/DO được khai báo sẵn cho bước 2.

export type ScanTargetType =
  'RETURN_SCHEDULE' | 'APPOINTMENT' | 'VISIT' | 'DIAGNOSTIC_ORDER' | 'UNKNOWN';

export type ScanResolveState = 'ACTIVE' | 'PROCESSED' | 'EXPIRED' | 'REVOKED' | 'UNKNOWN';

export interface ScanReturnScheduleTarget {
  scheduleCode: string;
  visitCode: string | null;
  patientCode: string | null;
  patientName: string | null;
  status: string;
  statusLabel: string;
  scheduledReturnAt: string;
  expectedResultAt: string;
}

export interface ScanResolveResponse {
  type: ScanTargetType;
  code: string;
  state: ScanResolveState;
  stateMessage: string | null;
  /** `null` với mã đã thu hồi (REVOKED) — backend không trả dữ liệu đích. */
  target: ScanReturnScheduleTarget | null;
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

/** Thông điệp dự phòng khi backend không trả `stateMessage` (mã hết hạn/đã xử lý vẫn là 200). */
export const SCAN_STATE_FALLBACK_MESSAGES: Readonly<Record<ScanResolveState, string>> = {
  ACTIVE: '',
  PROCESSED: 'Phiếu hẹn đã được xử lý hoặc lượt khám đã kết thúc.',
  EXPIRED: 'Phiếu hẹn đã hết hiệu lực. Vui lòng liên hệ quầy tiếp đón để được hỗ trợ.',
  REVOKED: 'Mã quét đã bị thu hồi. Vui lòng in lại phiếu hẹn mới.',
  UNKNOWN: 'Không xác định được trạng thái phiếu hẹn. Vui lòng kiểm tra lại.',
};

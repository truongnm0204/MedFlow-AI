import { AxiosError } from 'axios';

import { apiClient } from '@/shared/lib/axios';

/**
 * POST /visits/{idOrCode}/queue-enrollments — xếp lại lượt khám/lấy số nhà thuốc mới
 * cho vé đã đóng (job đóng ngày DEFERRED, hoặc lượt COMPLETED còn thuốc chưa lấy).
 * Dùng chung cho reception (EXAMINATION) và pharmacy (PHARMACY).
 *
 * Response camelCase; đọc defensive vì contract BE còn chờ xác nhận.
 */

export type QueueEnrollmentTarget = 'EXAMINATION' | 'PHARMACY';

export interface QueueEnrollmentRequestDto {
  target: QueueEnrollmentTarget;
  servicePointId?: number | null;
  note?: string;
  /** Khóa idempotency — gọi lại cùng key không sinh vé thứ 2. */
  idempotencyKey?: string;
  /** #1002: bác sĩ thay thế cho lượt khám xếp lại (BE cho phép đổi sang bác sĩ cùng giá). */
  replacementDoctorId?: number | null;
  /** Lý do đổi bác sĩ (BE lưu vết). */
  reassignmentReason?: string | null;
}

export interface QueueEnrollmentResponseDto {
  queueEntryId: number | null;
  ticketNo: string | null;
  queueNumber: number | null;
  queueDate: string | null;
  servicePointId: number | null;
  roomCode: string | null;
  roomName: string | null;
  status: string;
  idempotentReplay: boolean;
}

/** Mã lỗi 409 của endpoint queue-enrollments -> câu tiếng Việt cho nhân viên. */
export const QUEUE_ENROLLMENT_ERROR_LABELS: Record<string, string> = {
  ACTIVE_QUEUE_EXISTS: 'Lượt khám đã có vé hàng đợi còn hiệu lực — không cần xếp lại.',
  VISIT_TERMINAL: 'Lượt khám đã ở trạng thái kết thúc, không thể xếp lại lượt.',
  DOCTOR_PRICE_CHANGE_BLOCKED:
    'Bác sĩ được chọn có giá khám khác với lần khám trước — không thể đổi bác sĩ. Vui lòng chọn bác sĩ cùng giá hoặc giữ nguyên bác sĩ phụ trách.',
  DOCTOR_NOT_ELIGIBLE:
    'Bác sĩ được chọn không còn hoạt động, đã chuyển cơ sở hoặc thiếu thông tin dịch vụ — vui lòng chọn bác sĩ khác.',
  DOCTOR_NOT_AUTHORIZED_FOR_SERVICE:
    'Bác sĩ được chọn chưa được phân quyền dịch vụ khám này — vui lòng chọn bác sĩ khác.',
  NO_ACTIVE_EXAMINATION_SERVICE_POINT:
    'Chưa có phòng khám nào đang hoạt động để cấp số — vui lòng kiểm tra lại điểm dịch vụ.',
  NO_ACTIVE_PHARMACY_SERVICE_POINT:
    'Chưa có quầy nhà thuốc nào đang hoạt động — không lấy được số mới.',
};

function stringOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function numberOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

export async function enrollVisitQueueApi(
  visitIdOrCode: string | number,
  payload: QueueEnrollmentRequestDto,
): Promise<QueueEnrollmentResponseDto> {
  const encoded = encodeURIComponent(String(visitIdOrCode).trim());
  const { data } = await apiClient.post<Record<string, unknown>>(
    `/visits/${encoded}/queue-enrollments`,
    payload,
  );
  const record = (data ?? {}) as Record<string, unknown>;
  return {
    queueEntryId: numberOrNull(record.queueEntryId),
    ticketNo: stringOrNull(record.ticketNo),
    queueNumber: numberOrNull(record.queueNumber),
    queueDate: stringOrNull(record.queueDate),
    servicePointId: numberOrNull(record.servicePointId),
    roomCode: stringOrNull(record.roomCode),
    roomName: stringOrNull(record.roomName),
    status: stringOrNull(record.status) ?? 'WAITING',
    idempotentReplay: record.idempotentReplay === true,
  };
}

/** Mã lỗi nghiệp vụ từ ProblemDetails (`error.response.data.code`); null khi không có. */
export function queueEnrollmentErrorCode(error: unknown): string | null {
  if (!(error instanceof AxiosError)) return null;
  const data = error.response?.data as { code?: unknown; errorCode?: unknown } | undefined;
  if (!data || typeof data !== 'object') return null;
  if (typeof data.code === 'string' && data.code.trim()) return data.code.trim().toUpperCase();
  if (typeof data.errorCode === 'string' && data.errorCode.trim()) {
    return data.errorCode.trim().toUpperCase();
  }
  return null;
}

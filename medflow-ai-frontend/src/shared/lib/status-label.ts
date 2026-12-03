import { PRIORITY_LABELS as CLINICAL_PRIORITY_LABELS } from './priority';

const QUEUE_STATUS_LABELS: Record<string, string> = {
  RESERVED: 'Đã giữ chỗ',
  RESERVED_NOT_ARRIVED: 'Đã hẹn – chưa đến quầy',
  WAITING: 'Chờ tiếp nhận',
  READY: 'Sẵn sàng',
  CALLED: 'Đã gọi vào phòng',
  IN_PROGRESS: 'Đang thực hiện',
  COMPLETED: 'Hoàn tất',
  DONE: 'Hoàn tất',
  SKIPPED: 'Qua lượt',
  CANCELLED: 'Đã hủy',
  DEFERRED: 'Tạm hoãn qua ngày',
  ELIGIBLE: 'Đủ điều kiện',
  NOT_ELIGIBLE: 'Chưa đủ điều kiện',
};

const ORDER_STATUS_LABELS: Record<string, string> = {
  ORDERED: 'Chờ xác nhận',
  CONFIRMED: 'Đã xác nhận',
  IN_PROGRESS: 'Đang thực hiện',
  COMPLETED: 'Đã hoàn tất',
  CANCELLED: 'Đã hủy',
  DRAFT: 'Bản nháp',
  PRELIMINARY: 'Kết quả sơ bộ',
  PERFORMED_AWAITING_RESULT: 'Đã lấy mẫu / Chờ KQ',
  PENDING_VERIFY: 'Chờ duyệt kết quả',
  FINALIZED: 'Đã duyệt',
  VERIFIED: 'Đã thẩm định',
};

const VISIT_STATUS_LABELS: Record<string, string> = {
  BOOKED: 'Đã đặt',
  CHECKED_IN: 'Đã tiếp nhận',
  WAITING: 'Chờ khám',
  READY: 'Sẵn sàng',
  CALLED: 'Đã gọi vào phòng',
  IN_PROGRESS: 'Đang khám',
  IN_CONSULTATION: 'Đang khám',
  AWAITING_RESULTS: 'Chờ kết quả CLS',
  COMPLETED: 'Hoàn tất',
  DONE: 'Hoàn tất',
  FINALIZED: 'Đã khóa hồ sơ',
  CANCELLED: 'Đã hủy',
  NO_SHOW: 'Không đến',
};

const PRIORITY_LABELS: Record<string, string> = {
  ...CLINICAL_PRIORITY_LABELS,
  URGENT: 'Khẩn',
  STAT: 'Cấp cứu',
};

const QUEUE_TYPE_LABELS: Record<string, string> = {
  EXAMINATION: 'Khám lâm sàng',
  RETURN_CONSULTATION: 'Đọc kết quả CLS',
};

const RETURN_SCHEDULE_STATUS_LABELS: Record<string, string> = {
  SCHEDULED: 'Đã lập phiếu hẹn',
  RESCHEDULED: 'Đã đổi lịch hẹn',
  ARRIVED: 'Đã quay lại',
  NO_SHOW: 'Không quay lại',
  INCOMPLETE: 'Lượt khám chưa hoàn tất',
  CANCELLED: 'Đã hủy',
};

const BLOCKED_REASON_LABELS: Record<string, string> = {
  UNPAID_DIAGNOSTIC_FEE: 'Chưa thanh toán phí CLS',
  UNPAID_EXAMINATION_FEE: 'Chưa thanh toán phí khám',
  UNPAID_AT_COUNTER: 'Chưa thanh toán tại quầy',
  UNPAID_CHARGE: 'Chưa thanh toán phí dịch vụ',
  RESCHEDULE_REQUIRED: 'Cần đổi lịch hẹn',
  MEDICINE_PAYMENT_REQUIRED: 'Chưa thanh toán tiền thuốc',
  REVIEW_REQUIRED: 'Chờ bác sĩ xem xét',
  IDENTITY_CARD_REQUIRED: 'Cần xác thực căn cước',
  CLINICAL_HANDOFF_REQUIRED: 'Cần bàn giao lâm sàng',
  QUEUE_ENROLL_REQUIRED: 'Cần xếp lượt chờ',
  RECOVERY_ATTESTATION_REQUIRED: 'Cần xác nhận khôi phục lượt',
};

const SELECTION_STATUS_LABELS: Record<string, string> = {
  ACCEPTED: 'Đã đồng ý',
  UNDECIDED: 'Chưa quyết định',
  DECLINED: 'Đã từ chối',
  REVIEW_REQUIRED: 'Chờ BS xem xét',
  SKIPPED_AFTER_PAID: 'Bỏ qua sau thanh toán',
};

const RESULT_STATUS_LABELS: Record<string, string> = {
  ...ORDER_STATUS_LABELS,
  NONE: 'Chưa có kết quả',
  PENDING: 'Chờ xử lý',
  PENDING_ENTRY: 'Chờ nhập kết quả',
  NOT_STARTED: 'Chưa bắt đầu',
  SIGNED: 'Đã ký kết quả',
};

const PRESCRIPTION_STATUS_LABELS: Record<string, string> = {
  DRAFT: 'Đơn nháp',
  PENDING: 'Chờ phát hành',
  ISSUED: 'Đã phát hành',
  SIGNED: 'Đã ký',
  CONFIRMED: 'Đã xác nhận',
  PREPARING: 'Đang chuẩn bị thuốc',
  READY: 'Sẵn sàng cấp phát',
  DISPENSED: 'Đã cấp phát',
  PARTIALLY_DISPENSED: 'Cấp phát một phần',
  PENDING_DISPENSE: 'Chờ cấp phát',
  COMPLETED: 'Hoàn tất',
  FINALIZED: 'Hoàn tất',
  CANCELLED: 'Đã hủy',
};

const ACTION_OUTCOME_LABELS: Record<string, string> = {
  OPENED: 'Đã mở hồ sơ',
  VIEWED: 'Đã xem hồ sơ',
  ALREADY_IN_PROGRESS: 'Đang khám',
  CREATED: 'Đã tạo',
  UPDATED: 'Đã cập nhật',
  CALLED: 'Đã gọi vào phòng',
  STATUS_UPDATED: 'Đã cập nhật trạng thái',
  BATCH_STATUS_UPDATED: 'Đã cập nhật trạng thái hàng loạt',
  CONFIRMED: 'Đã xác nhận',
  BATCH_CONFIRMED: 'Đã xác nhận hàng loạt',
  PATIENT_RECEIVED: 'Đã tiếp nhận bệnh nhân',
  BATCH_PATIENTS_RECEIVED: 'Đã tiếp nhận bệnh nhân hàng loạt',
  MISSED_TURN: 'Đã bỏ lượt',
  RESTORED_TURN: 'Đã khôi phục lượt',
  CANCELLED: 'Đã hủy',
  CLINICAL_EXAMINATION_RECORDED: 'Đã lưu khám lâm sàng',
  DIAGNOSIS_RECORDED: 'Đã lưu chẩn đoán',
  DIAGNOSTIC_ORDER_CREATED: 'Đã tạo chỉ định CLS',
  DIAGNOSTIC_RESULTS_REVIEWED: 'Đã duyệt kết quả CLS',
  VISIT_COMPLETED: 'Đã hoàn tất lượt khám',
  PRESCRIPTION_CREATED: 'Đã tạo đơn thuốc',
  PRESCRIPTION_UPDATED: 'Đã cập nhật đơn thuốc',
  DIAGNOSTIC_RESULT_ENTERED: 'Đã lưu kết quả',
  RESULT_SAVED: 'Đã lưu kết quả',
  RESULT_FINALIZED: 'Đã duyệt kết quả',
  DIAGNOSTIC_RESULT_AMENDED: 'Đã điều chỉnh kết quả',
};

const STATUS_CODE_PATTERN = /^[A-Z0-9_]+$/;

function labelFrom(map: Record<string, string>, value: string | null | undefined): string {
  if (!value) return 'Không xác định';
  const normalized = value.trim().toUpperCase().replace(/[- ]/g, '_');
  return map[normalized] ?? 'Không xác định';
}

export function queueStatusLabel(value: string | null | undefined): string {
  return labelFrom(QUEUE_STATUS_LABELS, value);
}

/**
 * Như `queueStatusLabel` nhưng mã không nằm trong map trả null để nơi gọi ẩn mã lạ
 * thay vì hiện câu "Không xác định".
 */
export function queueStatusLabelOrNull(value: string | null | undefined): string | null {
  if (!value) return null;
  const normalized = value.trim().toUpperCase().replace(/[- ]/g, '_');
  return QUEUE_STATUS_LABELS[normalized] ?? null;
}

export function orderStatusLabel(value: string | null | undefined): string {
  return labelFrom(ORDER_STATUS_LABELS, value);
}

export function visitStatusLabel(value: string | null | undefined): string {
  return labelFrom(VISIT_STATUS_LABELS, value);
}

export function priorityLabel(value: string | null | undefined): string {
  return labelFrom(PRIORITY_LABELS, value);
}

export function queueTypeLabel(value: string | null | undefined): string {
  return labelFrom(QUEUE_TYPE_LABELS, value);
}

export function returnScheduleStatusLabel(value: string | null | undefined): string {
  return labelFrom(RETURN_SCHEDULE_STATUS_LABELS, value);
}

/**
 * `blockedReason`/`holdReason` may be either a machine code (UNPAID_*_FEE, *_REQUIRED)
 * or free-text entered by staff. Codes are mapped to Vietnamese labels; free text is
 * returned verbatim so operator notes are never replaced with a generic label.
 */
export function blockedReasonLabel(value: string | null | undefined): string {
  if (!value) return 'Không xác định';
  const trimmed = value.trim();
  if (!trimmed) return 'Không xác định';
  const normalized = trimmed.toUpperCase();
  if (!STATUS_CODE_PATTERN.test(normalized)) return trimmed;
  return BLOCKED_REASON_LABELS[normalized] ?? 'Bị tạm chặn';
}

export function selectionStatusLabel(value: string | null | undefined): string {
  return labelFrom(SELECTION_STATUS_LABELS, value);
}

export function resultStatusLabel(value: string | null | undefined): string {
  return labelFrom(RESULT_STATUS_LABELS, value);
}

export function prescriptionStatusLabel(value: string | null | undefined): string {
  return labelFrom(PRESCRIPTION_STATUS_LABELS, value);
}

/**
 * `actionOutcome` is a machine code returned by mutation endpoints. Queue status transitions
 * arrive as `STATUS_<TARGET>` (e.g. `STATUS_READY`); those are rendered as the translated target
 * status. Unmapped codes fall back to a generic Vietnamese sentence, never the raw code.
 */
export function actionOutcomeLabel(value: string | null | undefined): string {
  if (!value) return 'Đã xử lý';
  const normalized = value.trim().toUpperCase().replace(/[- ]/g, '_');
  const direct = ACTION_OUTCOME_LABELS[normalized];
  if (direct) return direct;
  if (normalized.startsWith('STATUS_')) {
    const target = normalized.slice('STATUS_'.length);
    const targetLabel =
      QUEUE_STATUS_LABELS[target] ?? VISIT_STATUS_LABELS[target] ?? RESULT_STATUS_LABELS[target];
    if (targetLabel) return `Đã chuyển sang: ${targetLabel}`;
  }
  return 'Đã xử lý';
}

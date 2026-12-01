const QUEUE_STATUS_LABELS: Record<string, string> = {
  RESERVED: 'Đã giữ chỗ',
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
  NORMAL: 'Bình thường',
  URGENT: 'Khẩn',
  STAT: 'Cấp cứu',
  ELDERLY: 'Người cao tuổi',
  PREGNANT: 'Phụ nữ mang thai',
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

function labelFrom(map: Record<string, string>, value: string | null | undefined): string {
  if (!value) return 'Không xác định';
  const normalized = value.trim().toUpperCase().replace(/[- ]/g, '_');
  return map[normalized] ?? 'Không xác định';
}

export function queueStatusLabel(value: string | null | undefined): string {
  return labelFrom(QUEUE_STATUS_LABELS, value);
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

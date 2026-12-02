export type ScheduleBadgeTone = 'sky' | 'emerald' | 'amber' | 'rose' | 'slate';

const SHIFT_STATUS_TONES: Record<string, ScheduleBadgeTone> = {
  OPEN: 'emerald',
  CLOSED: 'slate',
  FULL: 'amber',
};

/** Ca đã kín chỗ vẫn hiển thị; tone theo mã trạng thái BE, nhãn dùng `statusLabel` BE trả. */
export function resolveShiftStatusMeta(
  status: string,
  statusLabel: string,
): {
  label: string;
  tone: ScheduleBadgeTone;
} {
  return {
    label: statusLabel || status || 'Không xác định',
    tone: SHIFT_STATUS_TONES[status?.trim().toUpperCase()] ?? 'slate',
  };
}

const APPOINTMENT_STATUS_META: Record<string, { label: string; tone: ScheduleBadgeTone }> = {
  BOOKED: { label: 'Đã đặt', tone: 'slate' },
  CONFIRMED: { label: 'Đã xác nhận', tone: 'sky' },
  CHECKED_IN: { label: 'Đã tiếp nhận', tone: 'emerald' },
  COMPLETED: { label: 'Hoàn tất', tone: 'emerald' },
  NO_SHOW: { label: 'Không đến', tone: 'rose' },
  CANCELLED: { label: 'Đã hủy', tone: 'rose' },
};

const VISIT_STATUS_META: Record<string, { label: string; tone: ScheduleBadgeTone }> = {
  BOOKED: { label: 'Đã đặt', tone: 'slate' },
  CHECKED_IN: { label: 'Đã tiếp nhận', tone: 'emerald' },
  WAITING: { label: 'Chờ khám', tone: 'amber' },
  READY: { label: 'Sẵn sàng', tone: 'sky' },
  CALLED: { label: 'Đã gọi vào', tone: 'sky' },
  IN_PROGRESS: { label: 'Đang khám', tone: 'sky' },
  IN_CONSULTATION: { label: 'Đang khám', tone: 'sky' },
  AWAITING_RESULTS: { label: 'Chờ kết quả CLS', tone: 'amber' },
  COMPLETED: { label: 'Hoàn tất', tone: 'emerald' },
  FINALIZED: { label: 'Đã khóa hồ sơ', tone: 'emerald' },
  NO_SHOW: { label: 'Không đến', tone: 'rose' },
  CANCELLED: { label: 'Đã hủy', tone: 'rose' },
};

function resolveStatusMeta(
  map: Record<string, { label: string; tone: ScheduleBadgeTone }>,
  value: string | null | undefined,
): { label: string; tone: ScheduleBadgeTone } {
  if (!value) return { label: '—', tone: 'slate' };
  return map[value.trim().toUpperCase()] ?? { label: value, tone: 'slate' };
}

export function resolveAppointmentStatusMeta(status: string | null | undefined) {
  return resolveStatusMeta(APPOINTMENT_STATUS_META, status);
}

export function resolveVisitStatusMeta(status: string | null | undefined) {
  return resolveStatusMeta(VISIT_STATUS_META, status);
}

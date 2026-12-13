/** Kiểu dữ liệu màn rà soát lượt khám chưa hoàn tất (#1006, read-only). */

export interface VisitReviewQueueTicketDto {
  queueEntryId: number | null;
  ticketNo: string | null;
  queueNumber: number | null;
  queueType: string | null;
  status: string | null;
  queueDate: string | null;
  servicePointName: string | null;
  roomCode: string | null;
  roomName: string | null;
}

export interface PendingVisitReviewItemDto {
  visitId: number | null;
  visitCode: string | null;
  patientId: number | null;
  patientCode: string | null;
  patientName: string | null;
  status: string | null;
  statusLabel: string | null;
  presenceState: string | null;
  checkedInAt: string | null;
  lastActivityAt: string | null;
  daysPending: number | null;
  assignedDoctorName: string | null;
  examinationRoomName: string | null;
  queueTicket: VisitReviewQueueTicketDto | null;
}

export interface PendingVisitReviewResponseDto {
  items: PendingVisitReviewItemDto[];
  total: number;
  page: number;
  pageSize: number;
  thresholdDays: number | null;
  generatedAt: string | null;
}

export interface PendingVisitReviewParams {
  page: number;
  pageSize: number;
  status?: string;
}

/**
 * Trạng thái visit chưa kết thúc — bộ lọc `status` của GET /visits/review/pending.
 * Allowlist CHÍNH XÁC của BE (`VisitReviewService.UnfinishedStatuses`); giá trị khác → 400.
 */
export const PENDING_VISIT_STATUS_FILTERS: ReadonlyArray<{ value: string; label: string }> = [
  { value: 'CHECKED_IN', label: 'Đã tiếp nhận' },
  { value: 'WAITING', label: 'Đang chờ khám' },
  { value: 'CALLED', label: 'Đã gọi' },
  { value: 'IN_PROGRESS', label: 'Đang khám' },
  { value: 'IN_CONSULTATION', label: 'Đang khám (kết luận)' },
  { value: 'AWAITING_DIAGNOSTIC', label: 'Chờ thực hiện CLS' },
  { value: 'AWAITING_RESULTS', label: 'Chờ kết quả CLS' },
  { value: 'RETURN_CONSULTATION', label: 'Khám kết luận' },
];

/** Fallback map tiếng Việt khi BE không trả `statusLabel` (field lạ giữ nguyên mã gốc). */
export const PENDING_VISIT_STATUS_LABELS: Record<string, string> = Object.fromEntries(
  PENDING_VISIT_STATUS_FILTERS.map((filter) => [filter.value, filter.label]),
);

export function pendingVisitStatusLabel(item: {
  status: string | null;
  statusLabel: string | null;
}): string {
  if (item.statusLabel && item.statusLabel.trim()) return item.statusLabel.trim();
  if (!item.status || !item.status.trim()) return '—';
  const code = item.status.trim();
  return PENDING_VISIT_STATUS_LABELS[code] ?? code;
}

export function presenceStateLabel(state: string | null | undefined): string {
  if (!state || !state.trim()) return '—';
  const normalized = state.trim();
  const labels: Record<string, string> = {
    PRESENT: 'Có mặt',
    NOT_ARRIVED: 'Chưa đến',
    LEFT: 'Đã rời đi',
  };
  return labels[normalized] ?? normalized;
}

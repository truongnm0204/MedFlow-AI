import { blockedReasonLabel } from '@/shared/lib/status-label';

import type { DiagnosticQueueEntryItemDto } from '../types/diagnostic.types';

export type MyRoomQueueActionId = 'ready' | 'call' | 'start' | 'complete' | 'missed-turn';

export type MyRoomQueueTab = 'ready' | 'waiting' | 'history';

export const MY_ROOM_QUEUE_DEFAULT_PAGE_SIZE = 20;

/** Giá trị lựa chọn "Tất cả phòng của tôi" — request không gửi `servicePointId`. */
export const MY_ROOM_QUEUE_ALL_POINTS = 'ALL';

export const MY_ROOM_QUEUE_POINT_STORAGE_KEY = 'medflow:diagnostic:my-room-queue:point';

/** Đọc lựa chọn đã nhớ; localStorage lỗi/private mode không được làm vỡ màn hình. */
export function readMyRoomQueuePointPreference(): string | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    return localStorage.getItem(MY_ROOM_QUEUE_POINT_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function writeMyRoomQueuePointPreference(value: string): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(MY_ROOM_QUEUE_POINT_STORAGE_KEY, value);
  } catch {
    // Bỏ qua: quota/private mode chỉ làm mất tính nhớ lựa chọn, không chặn thao tác.
  }
}

/**
 * Điểm phục vụ của chính dòng hàng đợi. Mọi thao tác phải dùng giá trị này thay vì
 * điểm đang chọn ở header (nhất là khi header đang là "Tất cả phòng").
 */
export function resolveQueueEntryServicePointId(entry: DiagnosticQueueEntryItemDto): string | null {
  if (entry.servicePointId != null) return String(entry.servicePointId);
  const formatted = entry.formattedServicePointId?.trim();
  return formatted ? formatted : null;
}

export interface MyRoomQueueTabQueryConfig {
  label: string;
  queueStatus: string;
  activeOnly: boolean;
}

/**
 * Mỗi tab tải đúng một QueueStatus để tránh kéo cả bảng hàng đợi. Backend hiện nhận một
 * status/request; lịch sử dùng COMPLETED (CANCELLED/SKIPPED sẽ bổ sung khi BE hỗ trợ list).
 */
export const MY_ROOM_QUEUE_TAB_QUERY: Record<MyRoomQueueTab, MyRoomQueueTabQueryConfig> = {
  ready: { label: 'Sẵn sàng', queueStatus: 'READY', activeOnly: true },
  waiting: { label: 'Chờ tiếp nhận', queueStatus: 'WAITING', activeOnly: true },
  history: { label: 'Lịch sử', queueStatus: 'COMPLETED', activeOnly: false },
};

export interface MyRoomQueueActionView {
  id: MyRoomQueueActionId;
  label: string;
  enabled: boolean;
  reason: string | null;
  /** Lượt CALLED/IN_PROGRESS đang chiếm điểm phục vụ, nếu thao tác bị khoá vì điểm bận. */
  blockingEntryKey: string | null;
  blockingEntryLabel: string | null;
}

export const POINT_REQUIRED_REASON = 'Chọn điểm phục vụ để thao tác';

export const MY_ROOM_QUEUE_ACTION_LABELS: Record<MyRoomQueueActionId, string> = {
  ready: 'Xác nhận có mặt',
  call: 'Gọi bệnh nhân',
  start: 'Bắt đầu',
  complete: 'Hoàn tất',
  'missed-turn': 'Qua lượt',
};

export const MY_ROOM_QUEUE_ACTION_SUCCESS: Record<MyRoomQueueActionId, string> = {
  ready: 'Đã xác nhận bệnh nhân có mặt tại điểm phục vụ.',
  call: 'Đã gọi bệnh nhân vào phòng thực hiện.',
  start: 'Đã bắt đầu thực hiện kỹ thuật cận lâm sàng.',
  complete: 'Đã hoàn tất lượt thực hiện cận lâm sàng.',
  'missed-turn': 'Đã đánh dấu bệnh nhân qua lượt.',
};

const ACTION_DTO_ID: Record<MyRoomQueueActionId, string> = {
  ready: 'receive',
  call: 'call',
  start: 'start',
  complete: 'complete',
  'missed-turn': 'missed-turn',
};

const ACTION_FALLBACK_REASON: Record<MyRoomQueueActionId, string> = {
  ready: 'Chưa đủ điều kiện xác nhận có mặt.',
  call: 'Chưa đủ điều kiện gọi bệnh nhân.',
  start: 'Chưa đủ điều kiện bắt đầu thực hiện kỹ thuật.',
  complete: 'Chỉ hoàn tất khi đang thực hiện kỹ thuật.',
  'missed-turn': 'Chỉ đánh dấu qua lượt khi bệnh nhân đang chờ hoặc đã được gọi.',
};

function dtoDisabledReason(
  entry: DiagnosticQueueEntryItemDto,
  actionId: MyRoomQueueActionId,
): string | null {
  const action = entry.allowedActions?.find((item) => item.id === ACTION_DTO_ID[actionId]);
  if (!action || action.enabled) return null;
  return action.disabledReason?.trim() || null;
}

/**
 * Nút khoá luôn kèm lý do lấy từ DTO (`allowedActions`/`ineligibleReason`/`disabledReason`).
 * Khi chưa chọn điểm phục vụ, mọi thao tác điều phối đều khoá theo yêu cầu nghiệp vụ.
 */
export function buildMyRoomQueueActions(
  entry: DiagnosticQueueEntryItemDto,
  selectedPointId: string | null,
  pointBusyEntry?: DiagnosticQueueEntryItemDto | null,
): MyRoomQueueActionView[] {
  const blockingEntry =
    pointBusyEntry &&
    pointBusyEntry.formattedQueueEntryId !== entry.formattedQueueEntryId &&
    (pointBusyEntry.status === 'CALLED' || pointBusyEntry.status === 'IN_PROGRESS')
      ? pointBusyEntry
      : null;
  const busyReason = blockingEntry
    ? `Điểm đang phục vụ: ${blockingEntry.ticketNo} • ${blockingEntry.patientName}`
    : null;
  const blockingEntryLabel = blockingEntry
    ? `${blockingEntry.ticketNo} • ${blockingEntry.patientName}`
    : null;
  const paymentBlocked =
    entry.isPaymentSettled === false || entry.blockedReason === 'UNPAID_DIAGNOSTIC_FEE';
  const paymentReason = paymentBlocked
    ? entry.blockedReason
      ? blockedReasonLabel(entry.blockedReason)
      : 'Chưa hoàn tất thanh toán phí cận lâm sàng trước khi thao tác.'
    : null;
  const entryFallbackReason =
    entry.ineligibleReason?.trim() || entry.disabledReason?.trim() || null;

  const resolve = (
    id: MyRoomQueueActionId,
    baseEnabled: boolean,
    blockedReason: string | null,
    busyBlocked = false,
  ): MyRoomQueueActionView => {
    const dtoReason = dtoDisabledReason(entry, id);
    const reason = busyBlocked
      ? busyReason
      : (blockedReason ?? dtoReason ?? entryFallbackReason ?? ACTION_FALLBACK_REASON[id]);
    const enabled = Boolean(selectedPointId) && baseEnabled;
    return {
      id,
      label: MY_ROOM_QUEUE_ACTION_LABELS[id],
      enabled,
      reason: enabled ? null : selectedPointId ? reason : POINT_REQUIRED_REASON,
      blockingEntryKey:
        !enabled && busyBlocked ? (blockingEntry?.formattedQueueEntryId ?? null) : null,
      blockingEntryLabel: !enabled && busyBlocked ? blockingEntryLabel : null,
    };
  };

  return [
    resolve('ready', entry.canReceive, null),
    resolve(
      'call',
      entry.canCall && !paymentBlocked && !blockingEntry,
      paymentReason,
      Boolean(blockingEntry),
    ),
    resolve(
      'start',
      entry.canStart && !paymentBlocked && !blockingEntry,
      paymentReason,
      Boolean(blockingEntry),
    ),
    resolve('complete', entry.canComplete && !paymentBlocked, paymentReason),
    resolve('missed-turn', entry.canSkip, null),
  ];
}

/**
 * Một nút chính theo trạng thái: Gọi → Xác nhận có mặt (nếu cần) → Bắt đầu → Hoàn tất.
 * Không tự suy diễn trạng thái mới; chỉ chọn trong các thao tác DTO đã cho phép.
 */
export function pickPrimaryMyRoomQueueAction(
  entry: DiagnosticQueueEntryItemDto,
  actions: MyRoomQueueActionView[],
): MyRoomQueueActionView | null {
  const byId = (id: MyRoomQueueActionId) => actions.find((action) => action.id === id) ?? null;

  if (entry.status === 'IN_PROGRESS') return byId('complete');
  if (entry.status === 'CALLED') return byId('start');
  if (entry.presenceStatus !== 'PRESENT' && entry.canReceive) return byId('ready');
  if (entry.status === 'READY') return byId('call');
  if (entry.status === 'WAITING' || entry.status === 'RESERVED') return byId('ready');

  return actions.find((action) => action.enabled) ?? byId('complete');
}

export function formatQueueTime(iso?: string | null): string {
  if (!iso) return 'Chưa có';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return 'Chưa có';
  return parsed.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
}

export function queuePaymentLabel(entry: DiagnosticQueueEntryItemDto): string {
  if (entry.isPaymentSettled === true) return 'Đã thanh toán';
  if (entry.isPaymentSettled === false) return 'Chưa thanh toán';

  const normalized = entry.paymentStatus?.trim().toUpperCase();
  if (normalized && ['PAID', 'SETTLED', 'COMPLETED', 'SUCCESS'].includes(normalized)) {
    return 'Đã thanh toán';
  }
  if (normalized && ['UNPAID', 'PENDING', 'NOT_PAID', 'FAILED'].includes(normalized)) {
    return 'Chưa thanh toán';
  }
  return 'Chưa có thông tin thanh toán';
}

export type QueueBadgeTone = 'sky' | 'emerald' | 'amber' | 'rose' | 'slate';

export function queueStatusTone(status: string): QueueBadgeTone {
  switch (status) {
    case 'READY':
    case 'CALLED':
      return 'sky';
    case 'IN_PROGRESS':
      return 'emerald';
    case 'WAITING':
    case 'RESERVED':
      return 'amber';
    case 'SKIPPED':
    case 'CANCELLED':
      return 'rose';
    default:
      return 'slate';
  }
}

export interface MyRoomQueuePagination {
  total: number;
  page: number;
  pageSize: number;
}

interface MyRoomQueuePaginationSource {
  total?: number | null;
  page?: number | null;
  pageSize?: number | null;
  entries?: readonly unknown[] | null;
  items?: readonly unknown[] | null;
}

function positiveInt(value: unknown): number | null {
  const parsed = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(parsed) || parsed < 1) return null;
  return Math.trunc(parsed);
}

function nonNegativeInt(value: unknown): number | null {
  const parsed = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  return Math.trunc(parsed);
}

/**
 * Chuẩn hóa metadata phân trang BE. Response thiếu `total` (BE cũ) -> coi như một trang
 * duy nhất: `total` = số dòng đang có và `page` = 1 để không hiển thị số trang sai.
 */
export function normalizeMyRoomQueuePagination(
  source: MyRoomQueuePaginationSource,
  fallback: { page: number; pageSize: number },
): MyRoomQueuePagination {
  const entries = source.entries ?? source.items ?? [];
  const fallbackPage = positiveInt(fallback.page) ?? 1;
  const fallbackPageSize = positiveInt(fallback.pageSize) ?? MY_ROOM_QUEUE_DEFAULT_PAGE_SIZE;
  const total = nonNegativeInt(source.total);

  if (total === null) {
    return { total: entries.length, page: 1, pageSize: fallbackPageSize };
  }

  return {
    total,
    page: positiveInt(source.page) ?? fallbackPage,
    pageSize: positiveInt(source.pageSize) ?? fallbackPageSize,
  };
}

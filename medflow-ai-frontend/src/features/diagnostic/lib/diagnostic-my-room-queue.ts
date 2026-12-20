import { blockedReasonLabel } from '@/shared/lib/status-label';

import type { DiagnosticQueueEntryItemDto } from '../types/diagnostic.types';

import { orderConfirmationGateReason } from './diagnostic-queue-action-gating';

export type MyRoomQueueActionId = 'ready' | 'call' | 'start' | 'complete' | 'missed-turn';

export type MyRoomQueueTab = 'serving' | 'ready' | 'waiting' | 'history';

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
  /**
   * Các QueueStatus thuộc tab. Backend chỉ nhận một status/request nên tab có nhiều
   * status (Đang phục vụ = CALLED + IN_PROGRESS) phải gọi song song rồi gộp client-side.
   */
  queueStatuses: readonly string[];
  activeOnly: boolean;
  /** true = lấy đủ entries active trong một lần tải, không phân trang server. */
  fetchAll?: boolean;
}

/**
 * Tab "Đang phục vụ" gom CALLED + IN_PROGRESS + COMPLETED chưa nhập kết quả — cả quy
 * trình phục vụ một lượt trên cùng màn hình: Gọi → Bắt đầu → Hoàn tất → Nhập KQ + PDF.
 * Backend chỉ nhận một status/request nên tab này gọi song song 3 request rồi gộp;
 * COMPLETED đã nhập KQ (DRAFT trở lên) lọc client-side. Lịch sử dùng COMPLETED
 * (CANCELLED/SKIPPED sẽ bổ sung khi BE hỗ trợ list).
 */
export const MY_ROOM_QUEUE_TAB_QUERY: Record<MyRoomQueueTab, MyRoomQueueTabQueryConfig> = {
  serving: {
    label: 'Đang phục vụ',
    queueStatuses: ['CALLED', 'IN_PROGRESS', 'COMPLETED'],
    activeOnly: true,
    fetchAll: true,
  },
  ready: { label: 'Sẵn sàng', queueStatuses: ['READY'], activeOnly: true },
  waiting: { label: 'Chờ tiếp nhận', queueStatuses: ['WAITING'], activeOnly: true },
  history: { label: 'Lịch sử', queueStatuses: ['COMPLETED'], activeOnly: false },
};

export const MY_ROOM_QUEUE_TAB_ORDER: readonly MyRoomQueueTab[] = [
  'serving',
  'ready',
  'waiting',
  'history',
];

export function isMyRoomQueueServingStatus(status: string): boolean {
  return status === 'CALLED' || status === 'IN_PROGRESS';
}

/** Kết quả chưa từng được nhập — BE dùng NONE/PENDING/'' hoặc PERFORMED_AWAITING_RESULT. */
const RESULT_STATUS_NOT_ENTERED: Record<string, true> = {
  '': true,
  NONE: true,
  PENDING: true,
  PERFORMED_AWAITING_RESULT: true,
};

/**
 * Lượt COMPLETED còn nằm trong quy trình phục vụ = chưa có kết quả hoặc kết quả mới ở
 * trạng thái chờ nhập. Khi KTV đã nhập KQ (DRAFT/PRELIMINARY/PENDING_VERIFY) hoặc đã
 * duyệt (FINALIZED/VERIFIED), lượt ra khỏi tab Đang phục vụ.
 */
export function isMyRoomQueueEntryAwaitingResult(
  entry: Pick<DiagnosticQueueEntryItemDto, 'resultStatus' | 'isResultFinalized' | 'hasResult'>,
): boolean {
  if (entry.isResultFinalized) return false;
  const normalized = entry.resultStatus?.trim().toUpperCase() ?? '';
  if (RESULT_STATUS_NOT_ENTERED[normalized]) return true;
  if (entry.hasResult === false && normalized === '') return true;
  return false;
}

/**
 * Một lượt thuộc tab Đang phục vụ: đang gọi/đang thực hiện, hoặc đã hoàn tất kỹ thuật
 * nhưng chưa nhập kết quả.
 */
export function isMyRoomQueueServingEntry(
  entry: Pick<
    DiagnosticQueueEntryItemDto,
    'status' | 'resultStatus' | 'isResultFinalized' | 'hasResult'
  >,
): boolean {
  if (isMyRoomQueueServingStatus(entry.status)) return true;
  return entry.status === 'COMPLETED' && isMyRoomQueueEntryAwaitingResult(entry);
}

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

  // Phiếu chưa xác nhận: khoá mọi thao tác thực hiện kỹ thuật kèm lý do giống nút Gọi.
  // BE có phiên bản chỉ gate canCall/canStart mà bỏ sót canSkip → nút Qua lượt bật nhưng
  // server từ chối khi bấm (nuốt lỗi im lặng) — client gate lại cho nhất quán.
  const confirmationReason = orderConfirmationGateReason(entry);
  return [
    resolve('ready', entry.canReceive, null),
    resolve(
      'call',
      entry.canCall && !paymentBlocked && !blockingEntry,
      paymentReason ?? confirmationReason,
      Boolean(blockingEntry),
    ),
    resolve(
      'start',
      entry.canStart && !paymentBlocked && !blockingEntry,
      paymentReason ?? confirmationReason,
      Boolean(blockingEntry),
    ),
    resolve(
      'complete',
      entry.canComplete && !paymentBlocked && !confirmationReason,
      paymentReason ?? confirmationReason,
    ),
    resolve('missed-turn', entry.canSkip && !confirmationReason, confirmationReason),
  ];
}

/**
 * Một nút chính theo trạng thái: Gọi → Xác nhận có mặt (nếu cần) → Bắt đầu → Hoàn tất.
 * Không tự suy diễn trạng thái mới; chỉ chọn trong các thao tác DTO đã cho phép.
 * COMPLETED không có thao tác điều phối — bước tiếp theo là Nhập KQ + PDF (điều hướng
 * riêng, xem `myRoomQueueResultEntryTarget`).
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

/**
 * Đích điều hướng mở panel Nhập KQ + PDF (workbench) cho lượt COMPLETED chưa nhập
 * kết quả. Trả null khi lượt không còn chờ nhập KQ hoặc thiếu mã phiếu để định danh ca.
 */
export function myRoomQueueResultEntryTarget(
  entry: Pick<
    DiagnosticQueueEntryItemDto,
    'status' | 'resultStatus' | 'isResultFinalized' | 'hasResult' | 'orderCode'
  >,
): string | null {
  if (!isMyRoomQueueServingEntry(entry) || entry.status !== 'COMPLETED') return null;
  const orderCode = entry.orderCode?.trim();
  if (!orderCode) return null;
  return `/diagnostic/workbench?order=${encodeURIComponent(orderCode)}`;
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

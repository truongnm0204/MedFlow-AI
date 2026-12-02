import { blockedReasonLabel } from '@/shared/lib/status-label';

import type { DiagnosticQueueEntryItemDto } from '../types/diagnostic.types';

export type MyRoomQueueActionId = 'ready' | 'call' | 'start' | 'complete';

export interface MyRoomQueueActionView {
  id: MyRoomQueueActionId;
  label: string;
  enabled: boolean;
  reason: string | null;
}

export const POINT_REQUIRED_REASON = 'Chọn điểm phục vụ để thao tác';

export const MY_ROOM_QUEUE_ACTION_LABELS: Record<MyRoomQueueActionId, string> = {
  ready: 'Xác nhận có mặt',
  call: 'Gọi bệnh nhân',
  start: 'Bắt đầu',
  complete: 'Hoàn tất',
};

export const MY_ROOM_QUEUE_ACTION_SUCCESS: Record<MyRoomQueueActionId, string> = {
  ready: 'Đã xác nhận bệnh nhân có mặt tại điểm phục vụ.',
  call: 'Đã gọi bệnh nhân vào phòng thực hiện.',
  start: 'Đã bắt đầu thực hiện kỹ thuật cận lâm sàng.',
  complete: 'Đã hoàn tất lượt thực hiện cận lâm sàng.',
};

const ACTION_DTO_ID: Record<MyRoomQueueActionId, string> = {
  ready: 'receive',
  call: 'call',
  start: 'start',
  complete: 'complete',
};

const ACTION_FALLBACK_REASON: Record<MyRoomQueueActionId, string> = {
  ready: 'Chưa đủ điều kiện xác nhận có mặt.',
  call: 'Chưa đủ điều kiện gọi bệnh nhân.',
  start: 'Chưa đủ điều kiện bắt đầu thực hiện kỹ thuật.',
  complete: 'Chỉ hoàn tất khi đang thực hiện kỹ thuật.',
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
): MyRoomQueueActionView[] {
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
  ): MyRoomQueueActionView => {
    const dtoReason = dtoDisabledReason(entry, id);
    const reason = blockedReason ?? dtoReason ?? entryFallbackReason ?? ACTION_FALLBACK_REASON[id];
    const enabled = Boolean(selectedPointId) && baseEnabled;
    return {
      id,
      label: MY_ROOM_QUEUE_ACTION_LABELS[id],
      enabled,
      reason: enabled ? null : selectedPointId ? reason : POINT_REQUIRED_REASON,
    };
  };

  return [
    resolve('ready', entry.canReceive, null),
    resolve('call', entry.canCall && !paymentBlocked, paymentReason),
    resolve('start', entry.canStart && !paymentBlocked, paymentReason),
    resolve('complete', entry.canComplete && !paymentBlocked, paymentReason),
  ];
}

/**
 * Một nút chính theo trạng thái: Gọi → Xác nhận có mặt (nếu cần) → Bắt đầu → Hoàn tất.
 * Không tự suy diễn trạng thái mới; chỉ chọn trong 4 thao tác DTO đã cho phép.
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

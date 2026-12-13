import type { ConsultationDiagnosticOrderDto } from '../types/consultation-workspace.types';

// BE `OrderNonShadowingStatuses`/`QueueNonShadowingStatuses`: chỉ định bỏ dở, hoãn, huỷ hoặc
// vé CLS đã đóng không còn là CLS đang hoạt động (#998, #1000, #1018).
const INACTIVE_ORDER_STATUSES = ['CANCELLED', 'DEFERRED', 'SKIPPED_AFTER_PAID'];
const INACTIVE_QUEUE_STATUSES = ['CANCELLED', 'DEFERRED'];

function normalizeCode(value: string | null | undefined): string {
  return (value ?? '').trim().toUpperCase();
}

/** Chỉ định còn hiệu lực hôm nay: không huỷ/hoãn/bỏ sau thanh toán và vé không bị đóng. */
export function isActiveDiagnosticOrder(order: ConsultationDiagnosticOrderDto): boolean {
  return (
    !INACTIVE_ORDER_STATUSES.includes(normalizeCode(order.status)) &&
    !INACTIVE_QUEUE_STATUSES.includes(normalizeCode(order.queueStatus)) &&
    normalizeCode(order.selectionStatus) !== 'SKIPPED_AFTER_PAID' &&
    !order.isExpiredForReview
  );
}

export function activeDiagnosticOrders(
  orders: readonly ConsultationDiagnosticOrderDto[] | null | undefined,
): ConsultationDiagnosticOrderDto[] {
  return (orders ?? []).filter(isActiveDiagnosticOrder);
}

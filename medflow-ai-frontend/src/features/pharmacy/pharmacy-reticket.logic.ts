import type { DispenseQueueItem } from './types/dispense-workbench.types';

/**
 * Gating nút "Lấy số thuốc mới" (#1008) — enable/disable theo field BE trả,
 * không tự suy diễn trạng thái visit.
 *
 * Contract (ADR 0061 + PM): visit COMPLETED PHẢI lấy lại được vé thuốc khi đơn đã
 * trả tiền, chưa phát, vé cũ đã đóng — KHÔNG chặn COMPLETED ở client.
 * CANCELLED/NO_SHOW bị BE chặn 409 (VISIT_TERMINAL), FE không tự lọc.
 *
 * Quy tắc theo thứ tự ưu tiên:
 * 1. `needsNewTicket === true` (BE khẳng định cần vé mới) -> enabled.
 * 2. `queueStatus`/`isClosed` cho thấy vé đã đóng VÀ đơn chưa phát xong
 *    (status khác DISPENSED) -> enabled. Nếu BE trả needsNewTicket === false
 *    tường minh thì tôn trọng BE (disabled).
 * 3. Còn lại -> disabled.
 */
export function canRequestNewPharmacyTicket(item: DispenseQueueItem): boolean {
  if (item.needsNewTicket === true) return true;
  if (item.needsNewTicket === false) return false;

  const alreadyDispensed = item.status.trim().toUpperCase() === 'DISPENSED';
  if (alreadyDispensed) return false;

  const closedByFlag = item.isClosed === true;
  const closedByStatus =
    item.queueStatus != null &&
    ['DEFERRED', 'CANCELLED', 'COMPLETED'].includes(item.queueStatus.trim().toUpperCase());
  return closedByFlag || closedByStatus;
}

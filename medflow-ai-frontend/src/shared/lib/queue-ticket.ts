/**
 * Trạng thái hiệu lực của vé hàng đợi (khám / CLS / nhà thuốc).
 *
 * Contract machine-state (BE dự kiến, đọc defensive vì có thể chưa deploy):
 * - `isClosed: boolean` — true khi vé đã đóng (job đóng ngày / hủy / hoàn tất).
 * - `queueDate: string` — ngày của vé (yyyy-MM-dd).
 * - `isToday: boolean` — vé thuộc hôm nay không.
 * - `closedReason: string` — DAY_CLOSE / CANCELLED / COMPLETED.
 *
 * Khi `isClosed` undefined (payload cũ) fallback theo `queueStatus`/`status`/`presenceStatus`:
 * DEFERRED/CANCELLED coi như đã đóng; COMPLETED cũng là vé đã kết thúc.
 */

export interface QueueTicketMachineState {
  isClosed?: boolean | null;
  isToday?: boolean | null;
  queueDate?: string | null;
  closedReason?: string | null;
  queueStatus?: string | null;
  status?: string | null;
  presenceStatus?: string | null;
}

/** Trạng thái hàng đợi = vé không còn hiệu lực cho dù ngày nào. */
export const CLOSED_QUEUE_STATUSES: Record<string, true> = {
  DEFERRED: true,
  CANCELLED: true,
  COMPLETED: true,
};

/** Trạng thái hiện diện = bệnh nhân/vé không còn hoạt động trong ngày. */
const CLOSED_PRESENCE_STATUSES: Record<string, true> = {
  LEFT: true,
  DEFERRED: true,
};

function normalizeCode(value: string | null | undefined): string {
  return value?.trim().toUpperCase().replace(/[- ]/g, '_') ?? '';
}

/** true khi vé đã đóng: field BE trả, hoặc fallback queueStatus/presenceStatus. */
export function isQueueTicketClosed(ticket: QueueTicketMachineState): boolean {
  if (typeof ticket.isClosed === 'boolean') return ticket.isClosed;
  if (CLOSED_QUEUE_STATUSES[normalizeCode(ticket.queueStatus)]) return true;
  if (CLOSED_QUEUE_STATUSES[normalizeCode(ticket.status)]) return true;
  if (CLOSED_PRESENCE_STATUSES[normalizeCode(ticket.presenceStatus)]) return true;
  return false;
}

/**
 * RULE: chỉ hiển thị số/phòng khi `isClosed===false && isToday===true`.
 * Vé đóng hoặc qua ngày -> ẩn, UI hiển thị nhãn bước thay vì chờ số đã đóng.
 * Không có `isToday`/`queueDate` thì không suy diễn quá hạn (giữ hành vi hiện tại).
 */
export function isQueueTicketLive(ticket: QueueTicketMachineState): boolean {
  if (isQueueTicketClosed(ticket)) return false;
  if (typeof ticket.isToday === 'boolean') return ticket.isToday;
  const queueDate = ticket.queueDate?.trim().slice(0, 10);
  if (!queueDate) return true;
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return queueDate === `${now.getFullYear()}-${month}-${day}`;
}

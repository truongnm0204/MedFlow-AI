/**
 * Nhãn số thứ tự chỉ định CLS. BE trả `ticketNo = null` khi chỉ định chưa có lượt trong hàng đợi;
 * FE chỉ fallback sang `queueNumber`, tuyệt đối không suy số từ orderId/sequenceNo.
 */
export function diagnosticOrderTicketLabel(
  ticketNo?: string | null,
  queueNumber?: number | null,
): string {
  const ticket = ticketNo?.trim();
  if (ticket) return ticket;
  if (queueNumber != null && Number.isFinite(queueNumber)) return `STT ${queueNumber}`;
  return '—';
}

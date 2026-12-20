/**
 * Nhãn số thứ tự chỉ định CLS. BE trả `ticketNo = null` khi chỉ định chưa được cấp số trong
 * hàng đợi CLS — khi đó hiển thị trạng thái "Chưa cấp số" thay vì số trần. `queueNumber` cùng
 * nguồn queue với `ticketNo` (null khi ticketNo null) nên không fallback ra số trần gây hiểu
 * nhầm; tuyệt đối không suy số từ orderId/sequenceNo.
 */
export function diagnosticOrderTicketLabel(ticketNo?: string | null): string {
  const ticket = ticketNo?.trim();
  if (ticket) return ticket;
  return 'Chưa cấp số';
}

import type { DiagnosticQueueEntryItemDto } from '../types/diagnostic.types';

export const ORDER_NOT_CONFIRMED_REASON = 'Phiếu chỉ định cận lâm sàng chưa được xác nhận.';

/**
 * Gate client cho các thao tác thực hiện kỹ thuật (call/start/complete/skip…):
 * phiếu chưa xác nhận (ORDERED, CANCELLED) thì khoá kèm lý do — nhất quán với nút
 * Gọi bệnh nhân (BE dùng ngưỡng CONFIRMED/IN_PROGRESS cho `canCall`/`canStart`).
 *
 * Tại sao cần gate client dù server đã trả `canSkip`: một số phiên bản BE chỉ gắn gate
 * xác nhận vào `canCall`/`canStart` mà bỏ sót `canSkip` (và allowedActions['missed-turn']),
 * khiến nút Qua lượt bật trên phiếu ORDERED; server từ chối khi bấm → lỗi bị nuốt nếu UI
 * không khoá trước. Trả `null` khi không có lý do khoá (đã xác nhận, hoặc thiếu dữ liệu
 * orderStatus — tôn trọng cờ server).
 */
export function orderConfirmationGateReason(
  entry: Pick<DiagnosticQueueEntryItemDto, 'orderStatus' | 'ineligibleReason'>,
): string | null {
  const normalized = entry.orderStatus?.trim().toUpperCase() ?? '';
  if (!normalized) return null;
  if (normalized === 'CONFIRMED' || normalized === 'IN_PROGRESS' || normalized === 'COMPLETED') {
    return null;
  }
  return entry.ineligibleReason?.trim() || ORDER_NOT_CONFIRMED_REASON;
}

export type PaymentExceptionStatus = 'OPEN' | 'RESOLVED' | (string & {});

export type PaymentExceptionStatusFilter = 'OPEN' | 'RESOLVED' | 'ALL';

export interface PaymentExceptionDto {
  id: number;
  exceptionCode: string;
  category: string;
  status: PaymentExceptionStatus;
  amount: number;
  currency: string;
  reason: string;
  hospitalId: number | null;
  visitId: number | null;
  visitCode: string | null;
  visitChargeId: number | null;
  paymentId: number | null;
  paymentCode: string | null;
  paymentGatewayEventId: number | null;
  gatewayExternalId: string | null;
  gatewayOutcome: string | null;
  openedAt: string;
  openedByUserId: number | null;
  openedByStaffName: string | null;
  resolvedAt: string | null;
  resolvedByUserId: number | null;
  resolvedByStaffName: string | null;
  resolutionMethod: string | null;
  refundAmount: number | null;
  refundReceiptCode: string | null;
  refundedAt: string | null;
  resolutionNote: string | null;
}

export interface PaymentExceptionListResponseDto {
  page: number;
  pageSize: number;
  totalItems: number;
  items: PaymentExceptionDto[];
}

export interface PaymentExceptionListParams {
  status: PaymentExceptionStatusFilter;
  visitId?: number | null;
  page?: number;
  pageSize?: number;
}

/** POST /admin/payment-exceptions — chuyển khoản phí chưa thanh toán sang quy trình ngoại lệ (#876). */
export interface CreatePaymentExceptionRequest {
  visitIdOrCode?: string | null;
  visitChargeId?: number | null;
  reason?: string | null;
}

/** POST /admin/payment-exceptions/{idOrCode}/resolve — bắt buộc đủ hình thức, số tiền và mã chứng từ. */
export interface ResolvePaymentExceptionRequest {
  method?: string | null;
  refundAmount?: number | null;
  receiptCode?: string | null;
  note?: string | null;
}

export const PAYMENT_EXCEPTION_STATUS_LABEL: Record<string, string> = {
  OPEN: 'Đang mở',
  RESOLVED: 'Đã xử lý',
};

export const PAYMENT_EXCEPTION_CATEGORY_LABEL: Record<string, string> = {
  PAYMENT_MISMATCH: 'Lệch thanh toán',
  GATEWAY_ERROR: 'Lỗi cổng thanh toán',
  REFUND_PENDING: 'Chờ hoàn tiền',
  OVERPAYMENT: 'Thanh toán thừa',
  UNPAID_CHARGE: 'Khoản phí chưa thanh toán',
  OTHER: 'Khác',
};

export const REFUND_METHOD_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: 'CASH', label: 'Tiền mặt' },
  { value: 'BANK_TRANSFER', label: 'Chuyển khoản ngân hàng' },
  { value: 'CARD', label: 'Thẻ ngân hàng' },
  { value: 'OTHER', label: 'Hình thức khác' },
];

export function paymentExceptionStatusLabel(status: string | null | undefined): string {
  if (!status) return 'Chưa xác định';
  return PAYMENT_EXCEPTION_STATUS_LABEL[status] ?? status;
}

export function paymentExceptionCategoryLabel(category: string | null | undefined): string {
  if (!category) return 'Chưa phân loại';
  return PAYMENT_EXCEPTION_CATEGORY_LABEL[category] ?? category;
}

export function refundMethodLabel(method: string | null | undefined): string {
  if (!method) return '—';
  return REFUND_METHOD_OPTIONS.find((option) => option.value === method)?.label ?? method;
}

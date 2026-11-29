import { apiClient } from '@/shared/lib/axios';

import type {
  CreatePaymentExceptionRequest,
  PaymentExceptionDto,
  PaymentExceptionListParams,
  PaymentExceptionListResponseDto,
  ResolvePaymentExceptionRequest,
} from '../types/payment-exception.types';

function toFiniteNumber(value: unknown, fallback: number): number {
  const parsed = typeof value === 'string' ? Number(value) : value;
  return typeof parsed === 'number' && Number.isFinite(parsed) ? parsed : fallback;
}

function toNullableNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const parsed = typeof value === 'string' ? Number(value) : value;
  return typeof parsed === 'number' && Number.isFinite(parsed) ? parsed : null;
}

function toNullableString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/** Chuẩn hóa số tiền/ID phòng trường hợp backend trả decimal dạng chuỗi. */
export function mapPaymentException(raw: PaymentExceptionDto): PaymentExceptionDto {
  return {
    ...raw,
    id: toFiniteNumber(raw.id, 0),
    amount: toFiniteNumber(raw.amount, 0),
    hospitalId: toNullableNumber(raw.hospitalId),
    visitId: toNullableNumber(raw.visitId),
    visitChargeId: toNullableNumber(raw.visitChargeId),
    paymentId: toNullableNumber(raw.paymentId),
    paymentGatewayEventId: toNullableNumber(raw.paymentGatewayEventId),
    openedByUserId: toNullableNumber(raw.openedByUserId),
    resolvedByUserId: toNullableNumber(raw.resolvedByUserId),
    refundAmount: toNullableNumber(raw.refundAmount),
    visitCode: toNullableString(raw.visitCode),
    paymentCode: toNullableString(raw.paymentCode),
    gatewayExternalId: toNullableString(raw.gatewayExternalId),
    gatewayOutcome: toNullableString(raw.gatewayOutcome),
    openedByStaffName: toNullableString(raw.openedByStaffName),
    resolvedByStaffName: toNullableString(raw.resolvedByStaffName),
    resolutionMethod: toNullableString(raw.resolutionMethod),
    refundReceiptCode: toNullableString(raw.refundReceiptCode),
    resolvedAt: toNullableString(raw.resolvedAt),
    refundedAt: toNullableString(raw.refundedAt),
    resolutionNote: toNullableString(raw.resolutionNote),
  };
}

export function mapPaymentExceptionList(
  raw: PaymentExceptionListResponseDto,
): PaymentExceptionListResponseDto {
  return {
    page: toFiniteNumber(raw.page, 1),
    pageSize: toFiniteNumber(raw.pageSize, 20),
    totalItems: toFiniteNumber(raw.totalItems, 0),
    items: Array.isArray(raw.items) ? raw.items.map(mapPaymentException) : [],
  };
}

/** GET /admin/payment-exceptions?status=OPEN|RESOLVED|ALL&visitId=&page=&pageSize= */
export async function fetchPaymentExceptions(
  params: PaymentExceptionListParams,
): Promise<PaymentExceptionListResponseDto> {
  const query: Record<string, string | number> = { status: params.status };
  if (typeof params.visitId === 'number' && params.visitId > 0) query.visitId = params.visitId;
  if (typeof params.page === 'number') query.page = params.page;
  if (typeof params.pageSize === 'number') query.pageSize = params.pageSize;

  const { data } = await apiClient.get<PaymentExceptionListResponseDto>(
    '/admin/payment-exceptions',
    { params: query },
  );
  return mapPaymentExceptionList(data);
}

/** GET /admin/payment-exceptions/{idOrCode} */
export async function fetchPaymentException(idOrCode: string): Promise<PaymentExceptionDto> {
  const { data } = await apiClient.get<PaymentExceptionDto>(
    `/admin/payment-exceptions/${encodeURIComponent(idOrCode.trim())}`,
  );
  return mapPaymentException(data);
}

/** POST /admin/payment-exceptions — 201 Created. */
export async function createPaymentException(
  body: CreatePaymentExceptionRequest,
): Promise<PaymentExceptionDto> {
  const { data } = await apiClient.post<PaymentExceptionDto>('/admin/payment-exceptions', body);
  return mapPaymentException(data);
}

/** POST /admin/payment-exceptions/{idOrCode}/resolve (backend cũng nhận PUT). */
export async function resolvePaymentException(
  idOrCode: string,
  body: ResolvePaymentExceptionRequest,
): Promise<PaymentExceptionDto> {
  const { data } = await apiClient.post<PaymentExceptionDto>(
    `/admin/payment-exceptions/${encodeURIComponent(idOrCode.trim())}/resolve`,
    body,
  );
  return mapPaymentException(data);
}

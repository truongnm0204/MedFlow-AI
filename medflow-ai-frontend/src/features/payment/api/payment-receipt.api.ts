import { apiClient } from '@/shared/lib/axios';

import type { PaymentReceiptDto, PaymentReceiptLineDto } from '../types/payment-receipt.types';

function toFiniteNumber(value: unknown, fallback: number): number {
  const parsed = typeof value === 'string' ? Number(value) : value;
  return typeof parsed === 'number' && Number.isFinite(parsed) ? parsed : fallback;
}

function toNullableNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const parsed = typeof value === 'string' ? Number(value) : value;
  return typeof parsed === 'number' && Number.isFinite(parsed) ? parsed : null;
}

function mapLine(raw: PaymentReceiptLineDto): PaymentReceiptLineDto {
  return {
    ...raw,
    visitChargeId: toNullableNumber(raw.visitChargeId),
    amount: toFiniteNumber(raw.amount, 0),
  };
}

export function mapPaymentReceipt(raw: PaymentReceiptDto): PaymentReceiptDto {
  return {
    ...raw,
    paymentId: toFiniteNumber(raw.paymentId, 0),
    hospitalId: toNullableNumber(raw.hospitalId),
    totalAmount: toFiniteNumber(raw.totalAmount, 0),
    lines: Array.isArray(raw.lines) ? raw.lines.map(mapLine) : [],
  };
}

function receiptPath(visitCode: string, paymentIdOrCode: string): string {
  return `/visits/${encodeURIComponent(visitCode.trim())}/payments/${encodeURIComponent(
    paymentIdOrCode.trim(),
  )}/receipt`;
}

/** GET /visits/{idOrCode}/payments/{paymentIdOrCode}/receipt */
export async function fetchPaymentReceipt(
  visitCode: string,
  paymentIdOrCode: string,
): Promise<PaymentReceiptDto> {
  const { data } = await apiClient.get<PaymentReceiptDto>(receiptPath(visitCode, paymentIdOrCode));
  return mapPaymentReceipt(data);
}

/** POST /visits/{idOrCode}/payments/{paymentIdOrCode}/receipt/print — ghi nhận audit in biên nhận. */
export async function printPaymentReceipt(
  visitCode: string,
  paymentIdOrCode: string,
): Promise<PaymentReceiptDto> {
  const { data } = await apiClient.post<PaymentReceiptDto>(
    `${receiptPath(visitCode, paymentIdOrCode)}/print`,
  );
  return mapPaymentReceipt(data);
}

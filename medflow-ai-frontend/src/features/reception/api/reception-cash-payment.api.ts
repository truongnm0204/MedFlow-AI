import { apiClient } from '@/shared/lib/axios';
import type {
  CollectCashPaymentRequest,
  CollectCashPaymentResponse,
  DeclineDiagnosticOrderRequest,
  DeclineDiagnosticOrderResponse,
  GenerateQrPaymentRequest,
  GenerateQrPaymentResponse,
  VisitChargesResponse,
} from '@/features/payment/types/payment.types';

export async function fetchReceptionVisitChargesApi(
  visitIdOrCode: string,
): Promise<VisitChargesResponse> {
  const { data } = await apiClient.get<VisitChargesResponse>(
    `/reception/visits/${encodeURIComponent(visitIdOrCode.trim())}/charges`,
  );
  return data;
}

export async function collectReceptionCashPaymentApi(
  visitIdOrCode: string,
  payload: CollectCashPaymentRequest,
): Promise<CollectCashPaymentResponse> {
  const { data } = await apiClient.post<CollectCashPaymentResponse>(
    `/reception/visits/${encodeURIComponent(visitIdOrCode.trim())}/payments/cash`,
    payload,
  );
  return data;
}

/** POST /reception/visits/{idOrCode}/payments/qr — cùng endpoint VietQR đang dùng cho bệnh nhân/bác sĩ. */
export async function generateReceptionQrPaymentApi(
  visitIdOrCode: string,
  payload: GenerateQrPaymentRequest,
): Promise<GenerateQrPaymentResponse> {
  const { data } = await apiClient.post<GenerateQrPaymentResponse>(
    `/reception/visits/${encodeURIComponent(visitIdOrCode.trim())}/payments/qr`,
    payload,
  );
  return data;
}

export async function declineReceptionDiagnosticOrderApi(
  visitIdOrCode: string,
  orderIdOrCode: number | string,
  payload: DeclineDiagnosticOrderRequest,
): Promise<DeclineDiagnosticOrderResponse> {
  const { data } = await apiClient.post<DeclineDiagnosticOrderResponse>(
    `/reception/visits/${encodeURIComponent(visitIdOrCode.trim())}/diagnostic-orders/${encodeURIComponent(String(orderIdOrCode))}/decline`,
    payload,
  );
  return data;
}

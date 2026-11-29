import { apiClient } from '@/shared/lib/axios';

import type {
  DeclineDiagnosticOrderByReceptionRequest,
  DeclineDiagnosticOrderByReceptionResponse,
} from '../types/diagnostic-decline.types';

/**
 * Tiếp đón ghi nhận bệnh nhân từ chối chỉ định CLS (thay mặt bệnh nhân, không hủy chỉ định).
 * `POST /reception/visits/{idOrCode}/diagnostic-orders/{orderIdOrCode}/decline`
 */
export async function declineDiagnosticOrderByReceptionApi(
  visitIdOrCode: string,
  orderIdOrCode: number | string,
  payload: DeclineDiagnosticOrderByReceptionRequest,
): Promise<DeclineDiagnosticOrderByReceptionResponse> {
  const visit = encodeURIComponent(visitIdOrCode.trim());
  const order = encodeURIComponent(String(orderIdOrCode).trim());
  const { data } = await apiClient.post<DeclineDiagnosticOrderByReceptionResponse>(
    `/reception/visits/${visit}/diagnostic-orders/${order}/decline`,
    payload,
  );
  return data;
}

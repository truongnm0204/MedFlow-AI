import { apiClient } from '@/shared/lib/axios';

import type { DiagnosticRequestSlipDto } from '../types/diagnostic-request-slip.types';

/**
 * GET /api/v1/visits/{idOrCode}/diagnostic-request-slip — phiếu chỉ định CLS bác sĩ in cho BN.
 * Canonical path; BE cũng có alias /doctor/... và /reception/... nhưng FE dùng /visits/...
 */
export async function fetchDiagnosticRequestSlipApi(
  visitIdOrCode: string,
): Promise<DiagnosticRequestSlipDto> {
  const encoded = encodeURIComponent(visitIdOrCode.trim());
  const { data } = await apiClient.get<DiagnosticRequestSlipDto>(
    `/visits/${encoded}/diagnostic-request-slip`,
  );
  return data;
}

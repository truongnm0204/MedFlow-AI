import { apiClient } from '@/shared/lib/axios';

import type { DiagnosticOrderAssignmentSlipDto } from '../types/diagnostic-assignment.types';

export type DiagnosticAssignmentScope = 'visit' | 'patient';

/**
 * Lấy phiếu phân công / phiếu chỉ định CLS theo lượt khám (#871).
 *
 * - `visit`: alias dùng chung cho bác sĩ / tiếp đón / nhân viên cận lâm sàng
 *   (`GET /visits/{idOrCode}/diagnostic-order-assignments`).
 * - `patient`: alias cho cổng bệnh nhân
 *   (`GET /patients/visits/{idOrCode}/diagnostic-order-assignments`).
 */
export async function fetchDiagnosticOrderAssignmentsApi(
  visitIdOrCode: string,
  scope: DiagnosticAssignmentScope = 'visit',
): Promise<DiagnosticOrderAssignmentSlipDto> {
  const encoded = encodeURIComponent(visitIdOrCode.trim());
  const basePath = scope === 'patient' ? '/patients/visits' : '/visits';
  const { data } = await apiClient.get<DiagnosticOrderAssignmentSlipDto>(
    `${basePath}/${encoded}/diagnostic-order-assignments`,
  );
  return data;
}

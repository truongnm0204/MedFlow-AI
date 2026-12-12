import { apiClient } from '@/shared/lib/axios';

import type {
  AdminKpiDashboardResponse,
  DoctorKpiDashboardResponse,
  KpiDashboardQuery,
  KpiRange,
  ReceptionKpiDashboardResponse,
} from './types';

/**
 * Client KPI khớp contract backend thật (`KpiDashboardController`).
 * Base URL của `apiClient` đã là `/api/v1` nên path ở đây bắt đầu bằng `/doctor/...`.
 */
export const KPI_DASHBOARD_ENDPOINTS = {
  doctor: '/doctor/kpi-dashboard',
  reception: '/reception/kpi-dashboard',
  admin: '/admin/kpi-dashboard',
} as const;

export type KpiDashboardEndpoint =
  (typeof KPI_DASHBOARD_ENDPOINTS)[keyof typeof KPI_DASHBOARD_ENDPOINTS];

/** Bỏ param rỗng để backend áp default DAY / hôm nay theo giờ server. */
export function buildKpiQueryParams(query: KpiDashboardQuery): Record<string, string> {
  const params: Record<string, string> = {};
  if (query.period) params.period = query.period;
  if (query.date) params.date = query.date;
  if (typeof query.departmentId === 'number' && query.departmentId > 0) {
    params.departmentId = String(query.departmentId);
  }
  return params;
}

function assertKpiResponse<T extends { range?: KpiRange; stats?: unknown }>(
  data: T | null | undefined,
): T {
  if (!data || typeof data !== 'object' || !data.range || !data.stats) {
    throw new Error('Phản hồi KPI từ máy chủ không đúng định dạng.');
  }
  return data;
}

async function fetchKpiDashboard<T extends { range?: KpiRange; stats?: unknown }>(
  endpoint: KpiDashboardEndpoint,
  query: KpiDashboardQuery,
): Promise<T> {
  const { data } = await apiClient.get<T>(endpoint, {
    params: buildKpiQueryParams(query),
  });
  return assertKpiResponse(data);
}

export async function fetchDoctorKpiDashboard(
  query: KpiDashboardQuery = {},
): Promise<DoctorKpiDashboardResponse> {
  const data = await fetchKpiDashboard<DoctorKpiDashboardResponse>(
    KPI_DASHBOARD_ENDPOINTS.doctor,
    query,
  );
  return data;
}

export async function fetchReceptionKpiDashboard(
  query: KpiDashboardQuery = {},
): Promise<ReceptionKpiDashboardResponse> {
  const data = await fetchKpiDashboard<ReceptionKpiDashboardResponse>(
    KPI_DASHBOARD_ENDPOINTS.reception,
    query,
  );
  return data;
}

export async function fetchAdminKpiDashboard(
  query: KpiDashboardQuery = {},
): Promise<AdminKpiDashboardResponse> {
  const data = await fetchKpiDashboard<AdminKpiDashboardResponse>(
    KPI_DASHBOARD_ENDPOINTS.admin,
    query,
  );
  return data;
}

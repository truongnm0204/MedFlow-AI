import { useQuery } from '@tanstack/react-query';

import {
  fetchAdminKpiDashboard,
  fetchDoctorKpiDashboard,
  fetchReceptionKpiDashboard,
} from '../api';
import type { KpiQueryParams } from '../types';

export const kpiDashboardQueryKeys = {
  doctor: (params: KpiQueryParams) =>
    ['kpi-dashboard', 'doctor', params.period, params.date] as const,
  reception: (params: KpiQueryParams) =>
    ['kpi-dashboard', 'reception', params.period, params.date] as const,
  admin: (params: KpiQueryParams) =>
    ['kpi-dashboard', 'admin', params.period, params.date, params.departmentId ?? 'all'] as const,
};

const SHARED_QUERY_OPTIONS = {
  retry: false,
  staleTime: 30_000,
} as const;

export function useDoctorKpiDashboard(params: KpiQueryParams) {
  return useQuery({
    queryKey: kpiDashboardQueryKeys.doctor(params),
    queryFn: () => fetchDoctorKpiDashboard(params),
    ...SHARED_QUERY_OPTIONS,
  });
}

export function useReceptionKpiDashboard(params: KpiQueryParams) {
  return useQuery({
    queryKey: kpiDashboardQueryKeys.reception(params),
    queryFn: () => fetchReceptionKpiDashboard(params),
    ...SHARED_QUERY_OPTIONS,
  });
}

export function useAdminKpiDashboard(params: KpiQueryParams) {
  return useQuery({
    queryKey: kpiDashboardQueryKeys.admin(params),
    queryFn: () => fetchAdminKpiDashboard(params),
    ...SHARED_QUERY_OPTIONS,
  });
}

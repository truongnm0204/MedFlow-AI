import { keepPreviousData, useQuery } from '@tanstack/react-query';

import {
  fetchDoctorDispatch,
  fetchServiceDoctorDispatch,
  type DoctorDispatchQuery,
  type ServiceDoctorDispatchQuery,
} from '../api/doctor-dispatch.api';

export const DOCTOR_DISPATCH_QUERY_ROOT = ['reception', 'doctor-dispatch'] as const;

export function useDoctorDispatch(query: DoctorDispatchQuery | null) {
  return useQuery({
    queryKey: [...DOCTOR_DISPATCH_QUERY_ROOT, 'doctor', query],
    queryFn: () => fetchDoctorDispatch(query!),
    enabled: Boolean(
      query?.doctorIdOrCode.trim() &&
      (query.serviceId?.trim() || query.serviceCode?.trim()) &&
      query.scheduledAt.trim(),
    ),
    staleTime: 10_000,
  });
}

export function useServiceDoctorDispatch(query: ServiceDoctorDispatchQuery | null) {
  return useQuery({
    queryKey: [...DOCTOR_DISPATCH_QUERY_ROOT, 'service', query],
    queryFn: () => fetchServiceDoctorDispatch(query!),
    enabled: Boolean(query?.serviceIdOrCode.trim() && query.scheduledAt.trim()),
    placeholderData: keepPreviousData,
    staleTime: 10_000,
  });
}

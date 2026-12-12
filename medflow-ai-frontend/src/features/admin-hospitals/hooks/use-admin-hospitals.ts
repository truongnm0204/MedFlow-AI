import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import {
  checkHospitalDependenciesApi,
  createAdminHospitalApi,
  deactivateAdminHospitalApi,
  fetchAdminHospitalByIdApi,
  fetchAdminHospitalsApi,
  reactivateAdminHospitalApi,
  updateAdminHospitalApi,
} from '../api/hospital-admin.api';
import type {
  CreateHospitalPayload,
  GetAdminHospitalsParams,
  UpdateHospitalPayload,
} from '../types/hospital.types';

export const SYSTEM_ADMIN_HOSPITALS_QUERY_KEY = ['system-admin', 'hospitals'] as const;

function invalidateHospitalCaches(queryClient: ReturnType<typeof useQueryClient>) {
  void queryClient.invalidateQueries({ queryKey: SYSTEM_ADMIN_HOSPITALS_QUERY_KEY });
  void queryClient.invalidateQueries({ queryKey: ['admin', 'hospitals'] });
  void queryClient.invalidateQueries({ queryKey: ['hospitals'] });
}

export function useAdminHospitals(params: GetAdminHospitalsParams = {}) {
  return useQuery({
    queryKey: [...SYSTEM_ADMIN_HOSPITALS_QUERY_KEY, params] as const,
    queryFn: () => fetchAdminHospitalsApi(params),
    retry: false,
  });
}

export function useAdminHospitalDetail(id?: string) {
  return useQuery({
    queryKey: [...SYSTEM_ADMIN_HOSPITALS_QUERY_KEY, 'detail', id] as const,
    queryFn: () => fetchAdminHospitalByIdApi(id!),
    enabled: Boolean(id),
    retry: false,
  });
}

export function useHospitalDependenciesQuery(hospitalId?: number) {
  return useQuery({
    queryKey: [...SYSTEM_ADMIN_HOSPITALS_QUERY_KEY, 'dependencies', hospitalId] as const,
    queryFn: () => checkHospitalDependenciesApi(hospitalId!),
    enabled: typeof hospitalId === 'number' && hospitalId > 0,
    retry: false,
  });
}

export function useCreateAdminHospitalMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: CreateHospitalPayload) => createAdminHospitalApi(payload),
    onSuccess: () => invalidateHospitalCaches(queryClient),
  });
}

export function useUpdateAdminHospitalMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, payload }: { id: number | string; payload: UpdateHospitalPayload }) =>
      updateAdminHospitalApi(id, payload),
    onSuccess: () => invalidateHospitalCaches(queryClient),
  });
}

export function useDeactivateAdminHospitalMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: number | string) => deactivateAdminHospitalApi(id),
    onSuccess: () => invalidateHospitalCaches(queryClient),
  });
}

export function useReactivateAdminHospitalMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: number | string) => reactivateAdminHospitalApi(id),
    onSuccess: () => invalidateHospitalCaches(queryClient),
  });
}

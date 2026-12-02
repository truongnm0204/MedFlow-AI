import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import {
  deleteDoctorCapacityApi,
  fetchDoctorCapacityApi,
  fetchDoctorCapacityListApi,
  updateDoctorCapacityApi,
} from '../api/capacity.api';
import type { DoctorCapacityFormValues } from '../schemas/doctor-capacity.schema';
import type { DoctorCapacityConfig } from '../types/capacity.types';

export const doctorCapacityListQueryKey = ['admin', 'doctor-capacities'] as const;
export const doctorCapacityQueryKey = (doctorId: string) =>
  ['admin', 'doctor-capacity', doctorId] as const;

export function useDoctorCapacityList() {
  return useQuery({
    queryKey: doctorCapacityListQueryKey,
    queryFn: fetchDoctorCapacityListApi,
    retry: false,
  });
}

export function useDoctorCapacity(doctorId: string) {
  return useQuery({
    queryKey: doctorCapacityQueryKey(doctorId),
    queryFn: () => fetchDoctorCapacityApi(doctorId),
    enabled: Boolean(doctorId),
    retry: false,
  });
}

export function useUpdateDoctorCapacityMutation(doctorId: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (values: DoctorCapacityFormValues): Promise<DoctorCapacityConfig> =>
      updateDoctorCapacityApi(doctorId, values),
    onSuccess: (saved) => {
      queryClient.setQueryData(doctorCapacityQueryKey(doctorId), saved);
      void queryClient.invalidateQueries({ queryKey: doctorCapacityListQueryKey });
    },
  });
}

export function useDeleteDoctorCapacityMutation(doctorId: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (): Promise<DoctorCapacityConfig> => deleteDoctorCapacityApi(doctorId),
    onSuccess: (saved) => {
      queryClient.setQueryData(doctorCapacityQueryKey(doctorId), saved);
      void queryClient.invalidateQueries({ queryKey: doctorCapacityListQueryKey });
    },
  });
}

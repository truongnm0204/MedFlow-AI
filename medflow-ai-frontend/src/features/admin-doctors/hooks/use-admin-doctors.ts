import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import {
  createAdminDoctorApi,
  deactivateAdminDoctorApi,
  fetchAdminDoctorsApi,
  fetchDoctorDepartmentsApi,
  fetchDoctorRoomsApi,
  fetchDoctorSpecialtiesApi,
  fetchDoctorStaffOptionsApi,
  reactivateAdminDoctorApi,
  updateAdminDoctorApi,
} from '../api/doctor-admin.api';
import type { Doctor } from '../types/doctor.types';

export const adminDoctorsQueryKey = ['admin', 'doctors'] as const;

export function useAdminDoctors() {
  return useQuery({
    queryKey: adminDoctorsQueryKey,
    queryFn: fetchAdminDoctorsApi,
  });
}

export function useDoctorDepartments() {
  return useQuery({
    queryKey: ['admin', 'doctors', 'departments'] as const,
    queryFn: fetchDoctorDepartmentsApi,
  });
}

export function useDoctorRooms() {
  return useQuery({
    queryKey: ['admin', 'doctors', 'rooms'] as const,
    queryFn: fetchDoctorRoomsApi,
  });
}

export function useDoctorSpecialties() {
  return useQuery({
    queryKey: ['admin', 'doctors', 'specialties'] as const,
    queryFn: fetchDoctorSpecialtiesApi,
  });
}

export function useDoctorStaffOptions() {
  return useQuery({
    queryKey: ['admin', 'doctors', 'staff-options'] as const,
    queryFn: fetchDoctorStaffOptionsApi,
  });
}

export function useCreateAdminDoctorMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: createAdminDoctorApi,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: adminDoctorsQueryKey });
    },
  });
}

export function useUpdateAdminDoctorMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ idOrCode, doctor }: { idOrCode: string; doctor: Doctor }) =>
      updateAdminDoctorApi(idOrCode, doctor),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: adminDoctorsQueryKey });
    },
  });
}

export function useDeactivateAdminDoctorMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ idOrCode, reason }: { idOrCode: string; reason?: string }) =>
      deactivateAdminDoctorApi(idOrCode, reason),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: adminDoctorsQueryKey });
    },
  });
}

export function useReactivateAdminDoctorMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: reactivateAdminDoctorApi,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: adminDoctorsQueryKey });
    },
  });
}

import { useQuery } from '@tanstack/react-query';

import {
  fetchDoctorProfile,
  fetchDoctorSchedule,
  fetchShiftPatients,
} from '../api/doctor-schedule.api';
import type {
  DoctorProfileQueryParams,
  DoctorScheduleQueryParams,
  ShiftPatientsQueryParams,
} from '../types/doctor-schedule.types';

export function useDoctorSchedule(params: DoctorScheduleQueryParams) {
  return useQuery({
    queryKey: ['doctor', 'me', 'schedule', params],
    queryFn: () => fetchDoctorSchedule(params),
    staleTime: 60_000,
  });
}

/** Bệnh nhân của một ca; chỉ gọi khi ca được mở rộng (`enabled`). */
export function useShiftPatients(
  shiftId: number | null | undefined,
  params: ShiftPatientsQueryParams = {},
) {
  return useQuery({
    queryKey: ['doctor', 'me', 'schedule', shiftId, 'patients', params],
    queryFn: () => fetchShiftPatients(shiftId as number, params),
    enabled: typeof shiftId === 'number' && shiftId > 0,
    staleTime: 30_000,
  });
}

export function useDoctorProfile(params: DoctorProfileQueryParams = {}) {
  return useQuery({
    queryKey: ['doctor', 'me', 'profile', params],
    queryFn: () => fetchDoctorProfile(params),
    staleTime: 5 * 60_000,
  });
}

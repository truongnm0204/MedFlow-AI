import { useQuery } from '@tanstack/react-query';

import { fetchDoctorProfile, fetchDoctorSchedule } from '../api/doctor-schedule.api';
import type { DoctorScheduleQueryParams } from '../types/doctor-schedule.types';

/**
 * PROVISIONAL: gọi `GET /doctor/me/schedule`. Page tự fallback mock khi endpoint chưa có.
 */
export function useDoctorSchedule(params: DoctorScheduleQueryParams) {
  return useQuery({
    queryKey: ['doctor', 'me', 'schedule', params],
    queryFn: () => fetchDoctorSchedule(params),
    staleTime: 60_000,
    // PROVISIONAL: endpoint chưa ship → 404 không phải lỗi tạm thời, tránh retry chậm UI.
    retry: false,
  });
}

/**
 * PROVISIONAL: gọi `GET /doctor/me/profile`. Page tự fallback hồ sơ mẫu khi endpoint chưa có.
 */
export function useDoctorProfile() {
  return useQuery({
    queryKey: ['doctor', 'me', 'profile'],
    queryFn: fetchDoctorProfile,
    staleTime: 5 * 60_000,
    retry: false,
  });
}

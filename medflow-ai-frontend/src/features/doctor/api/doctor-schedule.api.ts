import { apiClient } from '@/shared/lib/axios';

import type {
  DoctorProfileDto,
  DoctorScheduleQueryParams,
  DoctorScheduleResponseDto,
} from '../types/doctor-schedule.types';

/**
 * PROVISIONAL — BE CHƯA ship endpoint.
 *
 * Đây là nơi duy nhất khai báo contract tạm cho F-B4:
 * - `GET /doctor/me/schedule?fromDate=yyyy-MM-dd&toDate=yyyy-MM-dd`
 * - `GET /doctor/me/profile`
 *
 * Khi BE chốt contract: cập nhật path/DTO tại đây + `types/doctor-schedule.types.ts`,
 * sau đó bỏ fallback mock ở 2 page `doctor-schedule-page` / `doctor-profile-page`.
 */
export async function fetchDoctorSchedule(
  params: DoctorScheduleQueryParams,
): Promise<DoctorScheduleResponseDto> {
  const { data } = await apiClient.get<DoctorScheduleResponseDto>('/doctor/me/schedule', {
    params,
  });
  return data;
}

export async function fetchDoctorProfile(): Promise<DoctorProfileDto> {
  const { data } = await apiClient.get<DoctorProfileDto>('/doctor/me/profile');
  return data;
}

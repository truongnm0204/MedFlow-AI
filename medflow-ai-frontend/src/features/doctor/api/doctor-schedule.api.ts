import { apiClient } from '@/shared/lib/axios';

import type {
  DoctorProfileDto,
  DoctorProfileQueryParams,
  DoctorScheduleQueryParams,
  DoctorScheduleResponseDto,
  ShiftPatientListResponseDto,
  ShiftPatientsQueryParams,
} from '../types/doctor-schedule.types';

function doctorIdParam(doctorId: number | undefined): Record<string, number> {
  return doctorId !== undefined ? { doctorId } : {};
}

/** GET /api/v1/doctor/me/schedule — lịch ca của bác sĩ trong khoảng ngày (giờ bệnh viện). */
export async function fetchDoctorSchedule(
  params: DoctorScheduleQueryParams,
): Promise<DoctorScheduleResponseDto> {
  const { fromDate, toDate, doctorId } = params;
  const { data } = await apiClient.get<DoctorScheduleResponseDto>('/doctor/me/schedule', {
    params: { fromDate, toDate, ...doctorIdParam(doctorId) },
  });
  return data;
}

/** GET /api/v1/doctor/me/schedule/{shiftId}/patients — bệnh nhân đăng ký một ca. */
export async function fetchShiftPatients(
  shiftId: number,
  params: ShiftPatientsQueryParams = {},
): Promise<ShiftPatientListResponseDto> {
  const { data } = await apiClient.get<ShiftPatientListResponseDto>(
    `/doctor/me/schedule/${shiftId}/patients`,
    { params: doctorIdParam(params.doctorId) },
  );
  return data;
}

/** GET /api/v1/doctor/me/profile — hồ sơ chuyên môn của bác sĩ. */
export async function fetchDoctorProfile(
  params: DoctorProfileQueryParams = {},
): Promise<DoctorProfileDto> {
  const { data } = await apiClient.get<DoctorProfileDto>('/doctor/me/profile', {
    params: doctorIdParam(params.doctorId),
  });
  return data;
}

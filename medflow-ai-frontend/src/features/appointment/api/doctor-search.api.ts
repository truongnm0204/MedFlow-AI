import { apiClient } from '@/shared/lib/axios';

import type { DoctorFilterParams, DoctorSearchResponse } from '../types/doctor-search.types';

export async function fetchDoctorsApi(
  params: DoctorFilterParams = {},
): Promise<DoctorSearchResponse> {
  const hospitalId = params.hospitalId?.trim();
  const requestParams: Record<string, string | number | boolean | undefined> = {
    keyword: params.keyword?.trim() || undefined,
    specialty: params.specialty ?? 'ALL',
    degree: params.degree ?? 'ALL',
    hasScheduleToday: params.hasScheduleToday ?? false,
    hasScheduleThisWeek: params.hasScheduleThisWeek ?? false,
    page: params.page ?? 1,
    pageSize: params.pageSize ?? 6,
  };

  if (hospitalId) {
    requestParams.hospitalId = hospitalId;
  }

  const { data } = await apiClient.get<DoctorSearchResponse>('/doctors', {
    params: requestParams,
  });
  return data;
}

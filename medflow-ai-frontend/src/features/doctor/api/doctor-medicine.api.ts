import { apiClient } from '@/shared/lib/axios';

import type {
  DoctorMedicinePageDto,
  SearchDoctorMedicinesParams,
} from '../types/doctor-medicine.types';

/**
 * Tìm thuốc trong danh mục đang hoạt động (`GET /doctor/medicines`).
 * Một tham số `q` duy nhất, BE tìm trên tên thuốc + hoạt chất + mã thuốc.
 */
export async function searchDoctorMedicines(
  params: SearchDoctorMedicinesParams,
): Promise<DoctorMedicinePageDto> {
  const { data } = await apiClient.get<DoctorMedicinePageDto>('/doctor/medicines', {
    params: {
      q: params.q?.trim() || undefined,
      page: params.page ?? 1,
      pageSize: params.pageSize ?? 20,
    },
  });
  return data;
}

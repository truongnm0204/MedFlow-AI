import { apiClient } from '@/shared/lib/axios';

import { fetchDoctorsApi } from '@/features/appointment/api/doctor-search.api';

import type {
  HomeSpecialty,
  PatientHomeSummary,
  QuickSlotItem,
  QuickSlotSearchRequest,
} from '../types/home.types';

/**
 * Lấy dữ liệu tổng quan màn hình khởi đầu của Patient (`GET /patients/me/home`).
 */
export async function fetchPatientHomeSummary(): Promise<PatientHomeSummary> {
  const { data } = await apiClient.get<PatientHomeSummary>('/patients/me/home');
  return data;
}

/**
 * Lấy danh sách chuyên khoa distinct từ danh bạ bác sĩ (`GET /doctors`) cho hero quick-booking.
 * Không có endpoint `/specialties`; suy ra từ `specialtyId`/`specialty` của từng bác sĩ.
 */
export async function fetchHomeSpecialties(): Promise<HomeSpecialty[]> {
  const response = await fetchDoctorsApi({ page: 1, pageSize: 100 });
  const map = new Map<string, string>();
  for (const doctor of response.items) {
    const id = doctor.specialtyId?.trim();
    if (id && !map.has(id)) {
      map.set(id, doctor.specialty?.trim() || id);
    }
  }
  return Array.from(map.entries())
    .map(([id, name]) => ({ id, name }))
    .sort((a, b) => a.name.localeCompare(b.name, 'vi'));
}

/**
 * Tra cứu nhanh khung giờ khám khả dụng theo chuyên khoa và ngày khám.
 */
export async function searchQuickSlots(req: QuickSlotSearchRequest): Promise<QuickSlotItem[]> {
  const { data } = await apiClient.post<QuickSlotItem[]>('/appointments/quick-slots', req);
  return data;
}

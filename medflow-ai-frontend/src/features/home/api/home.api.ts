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
  // GET /doctors giới hạn PageSize tối đa 50 (DoctorCatalogService) — lặp qua các trang
  // cho tới khi hết totalPages để gộp đủ distinct chuyên khoa.
  const PAGE_SIZE = 50;
  const map = new Map<string, string>();
  let page = 1;
  let totalPages = 1;
  do {
    const response = await fetchDoctorsApi({ page, pageSize: PAGE_SIZE });
    totalPages = response.totalPages || 1;
    for (const doctor of response.items) {
      const id = doctor.specialtyId?.trim();
      if (id && !map.has(id)) {
        map.set(id, doctor.specialty?.trim() || id);
      }
    }
    page += 1;
  } while (page <= totalPages);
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

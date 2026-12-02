import axios from 'axios';
import { z } from 'zod';

import { apiClient } from '@/shared/lib/axios';
import { getErrorMessage } from '@/shared/lib/get-error-message';

import type { DoctorCapacityConfig } from '../types/capacity.types';

/**
 * PROVISIONAL: thay theo contract BE.
 * Endpoint dự kiến: GET/PUT /admin/doctors/{id}/capacity
 * Payload: { doctorId, dailyPatientLimit, shiftPatientLimit }
 */
export function doctorCapacityEndpoint(doctorId: string): string {
  return `/admin/doctors/${encodeURIComponent(doctorId)}/capacity`;
}

const capacityDtoSchema = z.object({
  doctorId: z.union([z.string(), z.number()]).nullish(),
  dailyPatientLimit: z.coerce.number().int().positive(),
  shiftPatientLimit: z.coerce.number().int().positive(),
});

/** Chấp nhận cả DTO trực tiếp và DTO bọc trong `{ data: ... }`. */
const capacityResponseSchema = z.union([capacityDtoSchema, z.object({ data: capacityDtoSchema })]);

function mapCapacityDto(payload: unknown, fallbackDoctorId: string): DoctorCapacityConfig {
  const parsed = capacityResponseSchema.safeParse(payload);
  if (!parsed.success) {
    throw new Error('Dữ liệu cấu hình công suất từ máy chủ không hợp lệ.');
  }

  const dto = 'data' in parsed.data ? parsed.data.data : parsed.data;
  const rawDoctorId = dto.doctorId;
  const doctorId =
    typeof rawDoctorId === 'string' && rawDoctorId.trim()
      ? rawDoctorId.trim()
      : typeof rawDoctorId === 'number'
        ? String(rawDoctorId)
        : fallbackDoctorId;

  return {
    doctorId,
    dailyPatientLimit: dto.dailyPatientLimit,
    shiftPatientLimit: dto.shiftPatientLimit,
  };
}

/**
 * GET /admin/doctors/{id}/capacity.
 * Trả `null` khi BE trả 404 (chưa có cấu hình hoặc endpoint tạm thời chưa ship).
 */
export async function fetchDoctorCapacityApi(
  doctorId: string,
): Promise<DoctorCapacityConfig | null> {
  try {
    const { data } = await apiClient.get<unknown>(doctorCapacityEndpoint(doctorId));
    if (data === null || data === undefined) return null;
    return mapCapacityDto(data, doctorId);
  } catch (error) {
    if (axios.isAxiosError(error) && error.response?.status === 404) return null;
    throw new Error(getErrorMessage(error, 'Không thể tải cấu hình công suất bác sĩ.'));
  }
}

/** PUT /admin/doctors/{id}/capacity. */
export async function updateDoctorCapacityApi(
  doctorId: string,
  values: { dailyPatientLimit: number; shiftPatientLimit: number },
): Promise<DoctorCapacityConfig> {
  const payload = {
    doctorId,
    dailyPatientLimit: values.dailyPatientLimit,
    shiftPatientLimit: values.shiftPatientLimit,
  };

  try {
    const { data } = await apiClient.put<unknown>(doctorCapacityEndpoint(doctorId), payload);
    return mapCapacityDto(data ?? payload, doctorId);
  } catch (error) {
    throw new Error(getErrorMessage(error, 'Không thể lưu cấu hình công suất bác sĩ.'));
  }
}

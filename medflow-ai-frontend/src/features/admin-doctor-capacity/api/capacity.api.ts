import { z } from 'zod';

import { apiClient } from '@/shared/lib/axios';
import { getErrorMessage } from '@/shared/lib/get-error-message';

import type { DoctorCapacityConfig, DoctorCapacityListItem } from '../types/capacity.types';

/**
 * Contract thật (BE B2):
 * - GET  /api/v1/admin/doctors/{doctorId}/capacity
 * - PUT  /api/v1/admin/doctors/{doctorId}/capacity { dailyPatientLimit, shiftPatientLimit }
 * - GET  /api/v1/admin/doctor-capacities -> { items: [...] }
 * Giới hạn `null` = không giới hạn.
 */
export function doctorCapacityEndpoint(doctorId: string): string {
  return `/admin/doctors/${encodeURIComponent(doctorId)}/capacity`;
}

const optionalLimitSchema = z.number().int().positive().nullable();

const capacityDtoSchema = z.object({
  doctorId: z.union([z.string(), z.number()]),
  doctorCode: z.string().nullish(),
  doctorName: z.string().nullish(),
  dailyPatientLimit: optionalLimitSchema,
  shiftPatientLimit: optionalLimitSchema,
  todayDailyUsed: z.number().int().nonnegative().nullish(),
  todayShiftUsed: z.number().int().nonnegative().nullish(),
  todayShiftCode: z.string().nullish(),
  version: z.number().int().nullish(),
  effectiveFrom: z.string().nullish(),
});

const capacityListResponseSchema = z.object({
  items: z.array(capacityDtoSchema),
});

type CapacityDto = z.infer<typeof capacityDtoSchema>;

function mapCapacityDto(dto: CapacityDto): DoctorCapacityConfig {
  return {
    doctorId: typeof dto.doctorId === 'number' ? String(dto.doctorId) : dto.doctorId.trim(),
    doctorCode: dto.doctorCode ?? null,
    doctorName: dto.doctorName ?? null,
    dailyPatientLimit: dto.dailyPatientLimit,
    shiftPatientLimit: dto.shiftPatientLimit,
    todayDailyUsed: dto.todayDailyUsed ?? null,
    todayShiftUsed: dto.todayShiftUsed ?? null,
    todayShiftCode: dto.todayShiftCode ?? null,
    version: dto.version ?? null,
    effectiveFrom: dto.effectiveFrom ?? null,
  };
}

function parseCapacity(payload: unknown): DoctorCapacityConfig {
  const parsed = capacityDtoSchema.safeParse(payload);
  if (!parsed.success) {
    throw new Error('Dữ liệu cấu hình công suất từ máy chủ không hợp lệ.');
  }
  return mapCapacityDto(parsed.data);
}

/** GET /admin/doctors/{doctorId}/capacity. */
export async function fetchDoctorCapacityApi(doctorId: string): Promise<DoctorCapacityConfig> {
  let payload: unknown;
  try {
    const { data } = await apiClient.get<unknown>(doctorCapacityEndpoint(doctorId));
    payload = data;
  } catch (error) {
    throw new Error(getErrorMessage(error, 'Không thể tải cấu hình công suất bác sĩ.'));
  }
  return parseCapacity(payload);
}

/** GET /admin/doctor-capacities. */
export async function fetchDoctorCapacityListApi(): Promise<DoctorCapacityListItem[]> {
  let payload: unknown;
  try {
    const { data } = await apiClient.get<unknown>('/admin/doctor-capacities');
    payload = data;
  } catch (error) {
    throw new Error(getErrorMessage(error, 'Không thể tải danh sách cấu hình công suất.'));
  }

  const parsed = capacityListResponseSchema.safeParse(payload);
  if (!parsed.success) {
    throw new Error('Dữ liệu danh sách cấu hình công suất từ máy chủ không hợp lệ.');
  }
  return parsed.data.items.map(mapCapacityDto);
}

/** PUT /admin/doctors/{doctorId}/capacity. */
export async function updateDoctorCapacityApi(
  doctorId: string,
  values: { dailyPatientLimit: number | null; shiftPatientLimit: number | null },
): Promise<DoctorCapacityConfig> {
  const payload = {
    dailyPatientLimit: values.dailyPatientLimit,
    shiftPatientLimit: values.shiftPatientLimit,
  };

  let response: unknown;
  try {
    const { data } = await apiClient.put<unknown>(doctorCapacityEndpoint(doctorId), payload);
    response = data;
  } catch (error) {
    throw new Error(getErrorMessage(error, 'Không thể lưu cấu hình công suất bác sĩ.'));
  }
  return parseCapacity(response);
}

/** DELETE /admin/doctors/{doctorId}/capacity — bỏ cấu hình, trở về mặc định không giới hạn. */
export async function deleteDoctorCapacityApi(doctorId: string): Promise<DoctorCapacityConfig> {
  let response: unknown;
  try {
    const { data } = await apiClient.delete<unknown>(doctorCapacityEndpoint(doctorId));
    response = data;
  } catch (error) {
    throw new Error(getErrorMessage(error, 'Không thể xoá cấu hình công suất bác sĩ.'));
  }
  return parseCapacity(response);
}

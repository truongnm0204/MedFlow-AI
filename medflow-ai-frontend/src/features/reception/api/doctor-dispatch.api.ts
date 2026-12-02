import { apiClient } from '@/shared/lib/axios';

import type {
  DoctorDispatchResponse,
  ServiceDoctorDispatchResponse,
} from '../types/doctor-dispatch.types';
import { normalizeScheduledAtParam } from '../utils/doctor-dispatch';

export interface DoctorDispatchQuery {
  doctorIdOrCode: string;
  serviceId?: string;
  serviceCode?: string;
  scheduledAt: string;
  includeSuggestions?: boolean;
}

export interface ServiceDoctorDispatchQuery {
  serviceIdOrCode: string;
  scheduledAt: string;
  page?: number;
  pageSize?: number;
}

function serviceParam(service: string): Record<string, string> {
  const trimmed = service.trim();
  if (!trimmed) return {};
  return /^\d+$/.test(trimmed) ? { serviceId: trimmed } : { serviceCode: trimmed };
}

/**
 * GET /api/v1/reception/dispatch/doctors/{doctorIdOrCode}
 * Registered doctor with daily/shift capacity; alternatives only when capacity is low.
 */
export async function fetchDoctorDispatch(
  query: DoctorDispatchQuery,
): Promise<DoctorDispatchResponse> {
  const doctor = query.doctorIdOrCode.trim();
  const { data } = await apiClient.get<DoctorDispatchResponse>(
    `/reception/dispatch/doctors/${encodeURIComponent(doctor)}`,
    {
      params: {
        ...serviceParam(query.serviceId?.trim() || query.serviceCode?.trim() || ''),
        scheduledAt: normalizeScheduledAtParam(query.scheduledAt),
        includeSuggestions: query.includeSuggestions ?? true,
      },
    },
  );
  return data;
}

/**
 * GET /api/v1/reception/dispatch/services/{serviceIdOrCode}/doctors
 * Eligible doctors ordered by current load, paged by the server. pageSize max 100.
 */
export async function fetchServiceDoctorDispatch(
  query: ServiceDoctorDispatchQuery,
): Promise<ServiceDoctorDispatchResponse> {
  const service = query.serviceIdOrCode.trim();
  const { data } = await apiClient.get<ServiceDoctorDispatchResponse>(
    `/reception/dispatch/services/${encodeURIComponent(service)}/doctors`,
    {
      params: {
        scheduledAt: normalizeScheduledAtParam(query.scheduledAt),
        page: query.page ?? 1,
        pageSize: Math.min(query.pageSize ?? 20, 100),
      },
    },
  );
  return data;
}

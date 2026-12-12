import { apiClient } from '@/shared/lib/axios';

import type {
  ExaminationService,
  ServiceSearchParams,
  ServiceSearchResponse,
} from '../types/service-search.types';

export async function searchExaminationServicesApi(
  params: ServiceSearchParams = {},
): Promise<ServiceSearchResponse> {
  const hospitalId = params.hospitalId?.trim();
  const requestParams: Record<string, string | number | undefined> = {
    query: params.query?.trim() || undefined,
    category: params.category ?? 'all',
    department: params.department ?? 'all',
    priceDurationRange: params.priceDurationRange ?? 'all',
    page: params.page ?? 1,
    pageSize: params.pageSize ?? 6,
  };

  if (hospitalId) {
    requestParams.hospitalId = hospitalId;
  }

  const { data } = await apiClient.get<ServiceSearchResponse>('/examination-services', {
    params: requestParams,
  });
  return data;
}

export async function getExaminationServiceDetailApi(
  serviceId: string,
): Promise<ExaminationService | null> {
  const normalized = serviceId.trim();
  if (!normalized) return null;

  const { data } = await apiClient.get<ExaminationService>(
    `/examination-services/${encodeURIComponent(normalized)}`,
  );
  return data;
}

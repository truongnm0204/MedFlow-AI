import { apiClient } from '@/shared/lib/axios';

import type {
  IntegrationConfigListResponseDto,
  IntegrationConnectionTestResultDto,
  IntegrationProviderItemDto,
  IntegrationProviderKey,
  UpdateIntegrationConfigPayload,
} from '../types/integration-config.types';

function toProviderSlug(providerKey: IntegrationProviderKey): string {
  return providerKey.toLowerCase().replaceAll('_', '-');
}

export async function fetchIntegrationConfigs(
  hospitalId?: number | null,
): Promise<IntegrationConfigListResponseDto> {
  const params: Record<string, number> = {};
  if (typeof hospitalId === 'number' && hospitalId > 0) {
    params.hospitalId = hospitalId;
  }

  const { data } = await apiClient.get<IntegrationConfigListResponseDto>('/admin/integrations', {
    params,
  });
  return data;
}

export async function updateIntegrationConfig(
  providerKey: IntegrationProviderKey,
  payload: UpdateIntegrationConfigPayload,
): Promise<IntegrationProviderItemDto> {
  const slug = toProviderSlug(providerKey);
  const { data } = await apiClient.put<IntegrationProviderItemDto>(
    `/admin/integrations/${slug}`,
    payload,
  );
  return data;
}

export async function testIntegrationConnection(
  providerKey: IntegrationProviderKey,
  hospitalId?: number | null,
): Promise<IntegrationConnectionTestResultDto> {
  const slug = toProviderSlug(providerKey);
  const params: Record<string, number> = {};
  if (typeof hospitalId === 'number' && hospitalId > 0) {
    params.hospitalId = hospitalId;
  }

  const { data } = await apiClient.post<IntegrationConnectionTestResultDto>(
    `/admin/integrations/${slug}/test`,
    undefined,
    { params },
  );
  return data;
}

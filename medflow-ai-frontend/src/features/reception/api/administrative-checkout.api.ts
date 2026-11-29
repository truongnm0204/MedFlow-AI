import { apiClient } from '@/shared/lib/axios';

import type {
  AdministrativeCheckoutRequest,
  AdministrativeCheckoutStatusDto,
} from '../types/administrative-checkout.types';

function toFiniteNumber(value: unknown, fallback: number): number {
  const parsed = typeof value === 'string' ? Number(value) : value;
  return typeof parsed === 'number' && Number.isFinite(parsed) ? parsed : fallback;
}

function toNullableNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const parsed = typeof value === 'string' ? Number(value) : value;
  return typeof parsed === 'number' && Number.isFinite(parsed) ? parsed : null;
}

export function mapAdministrativeCheckoutStatus(
  raw: AdministrativeCheckoutStatusDto,
): AdministrativeCheckoutStatusDto {
  return {
    ...raw,
    visitId: toFiniteNumber(raw.visitId, 0),
    checkedOutByUserId: toNullableNumber(raw.checkedOutByUserId),
    totalUnpaidChargeAmount: toFiniteNumber(raw.totalUnpaidChargeAmount, 0),
    exceptionCoveredAmount: toFiniteNumber(raw.exceptionCoveredAmount, 0),
    netOutstandingDebt: toFiniteNumber(raw.netOutstandingDebt, 0),
    blockingReasons: Array.isArray(raw.blockingReasons) ? raw.blockingReasons : [],
    openExceptionIds: Array.isArray(raw.openExceptionIds)
      ? raw.openExceptionIds
          .map((id) => toNullableNumber(id))
          .filter((id): id is number => id !== null)
      : [],
  };
}

/** GET /reception/visits/{idOrCode}/check-out (alias /visits/{idOrCode}/check-out). */
export async function fetchAdministrativeCheckoutStatus(
  visitCode: string,
): Promise<AdministrativeCheckoutStatusDto> {
  const { data } = await apiClient.get<AdministrativeCheckoutStatusDto>(
    `/reception/visits/${encodeURIComponent(visitCode.trim())}/check-out`,
  );
  return mapAdministrativeCheckoutStatus(data);
}

/** POST /reception/visits/{idOrCode}/check-out — không chặn kết thúc lâm sàng. */
export async function submitAdministrativeCheckout(
  visitCode: string,
  body: AdministrativeCheckoutRequest,
): Promise<AdministrativeCheckoutStatusDto> {
  const { data } = await apiClient.post<AdministrativeCheckoutStatusDto>(
    `/reception/visits/${encodeURIComponent(visitCode.trim())}/check-out`,
    body,
  );
  return mapAdministrativeCheckoutStatus(data);
}

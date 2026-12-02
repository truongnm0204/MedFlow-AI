import axios from 'axios';

import { apiClient } from '@/shared/lib/axios';
import type { ServicePriceRange, ServicePriceSource } from '@/shared/types/service-price.types';

import type {
  DoctorServicePriceHistoryEntry,
  DoctorServicePriceItem,
  UpdateDoctorServicePricePayload,
} from '../types/doctor-service-price.types';

interface ProblemDetailsBody {
  detail?: string;
  title?: string;
  message?: string;
}

/** PROVISIONAL: thay theo contract BE khi endpoint giá khám theo bác sĩ được ship. */
interface DoctorServicePriceApiItemDto {
  serviceId?: number | string;
  id?: number | string;
  serviceCode?: string | null;
  code?: string | null;
  serviceName?: string | null;
  name?: string | null;
  departmentName?: string | null;
  department?: string | null;
  priceRange?: {
    minPrice?: number | null;
    maxPrice?: number | null;
    priceMin?: number | null;
    priceMax?: number | null;
  } | null;
  minPrice?: number | null;
  maxPrice?: number | null;
  doctorPrice?: number | null;
  defaultPrice?: number | null;
  serviceDefaultPrice?: number | null;
  priceSource?: string | null;
  priceHistory?: unknown;
  history?: unknown;
}

function extractDoctorServicePriceError(error: unknown, fallbackMessage: string): Error {
  if (axios.isAxiosError(error)) {
    const body = error.response?.data as ProblemDetailsBody | undefined;
    const msg = body?.detail || body?.message || body?.title;
    if (msg && msg.trim().length > 0) return new Error(msg.trim());
  }
  if (error instanceof Error) return error;
  return new Error(fallbackMessage);
}

function pickNumber(...values: unknown[]): number | null {
  for (const value of values) {
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string' && value.trim()) {
      const parsed = Number(value);
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return null;
}

function pickText(...values: unknown[]): string | null {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return null;
}

function pickPriceSource(value: unknown): ServicePriceSource | null {
  return value === 'SERVICE_DEFAULT' || value === 'DOCTOR_SERVICE' ? value : null;
}

function mapPriceRange(dto: DoctorServicePriceApiItemDto): ServicePriceRange | null {
  const minPrice = dto.priceRange?.minPrice ?? dto.priceRange?.priceMin ?? dto.minPrice;
  const maxPrice = dto.priceRange?.maxPrice ?? dto.priceRange?.priceMax ?? dto.maxPrice;
  if (
    typeof minPrice !== 'number' ||
    typeof maxPrice !== 'number' ||
    !Number.isFinite(minPrice) ||
    !Number.isFinite(maxPrice)
  ) {
    return null;
  }
  return { minPrice, maxPrice };
}

function mapHistory(raw: unknown): DoctorServicePriceHistoryEntry[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((entry): DoctorServicePriceHistoryEntry | null => {
      if (typeof entry !== 'object' || entry === null) return null;
      const item = entry as {
        id?: unknown;
        price?: unknown;
        priceAmount?: unknown;
        effectiveFrom?: unknown;
        validFrom?: unknown;
        effectiveTo?: unknown;
        validTo?: unknown;
        decisionNumber?: unknown;
        note?: unknown;
        appliedBy?: unknown;
      };
      const price = pickNumber(item.price, item.priceAmount);
      if (price === null) return null;
      return {
        id: typeof item.id === 'number' || typeof item.id === 'string' ? item.id : undefined,
        price,
        effectiveFrom: pickText(item.effectiveFrom, item.validFrom),
        effectiveTo: pickText(item.effectiveTo, item.validTo),
        decisionNumber: pickText(item.decisionNumber),
        note: pickText(item.note),
        appliedBy: pickText(item.appliedBy),
      };
    })
    .filter((entry): entry is DoctorServicePriceHistoryEntry => entry !== null);
}

export function mapDoctorServicePriceDto(
  dto: DoctorServicePriceApiItemDto,
): DoctorServicePriceItem {
  const serviceId = dto.serviceId ?? dto.id ?? '';
  const priceSource = pickPriceSource(dto.priceSource);
  return {
    serviceId: String(serviceId),
    serviceCode: pickText(dto.serviceCode, dto.code, serviceId) ?? String(serviceId),
    serviceName: pickText(dto.serviceName, dto.name) ?? 'Chưa cập nhật tên dịch vụ',
    departmentName: pickText(dto.departmentName, dto.department) ?? 'Chưa phân khoa',
    priceRange: mapPriceRange(dto),
    doctorPrice: pickNumber(dto.doctorPrice),
    defaultPrice: pickNumber(dto.defaultPrice, dto.serviceDefaultPrice),
    priceSource,
    priceHistory: mapHistory(dto.priceHistory ?? dto.history),
  };
}

function unwrapDoctorServicePricePayload(data: unknown): unknown {
  if (typeof data !== 'object' || data === null) return data;
  if ('data' in data) return data.data;
  if ('items' in data) return data.items;
  return data;
}

/**
 * PROVISIONAL: thay theo contract BE khi endpoint chính thức được ship.
 * GET /api/v1/admin/doctors/{idOrCode}/service-prices
 */
export async function fetchDoctorServicePricesApi(
  doctorIdOrCode: string,
): Promise<DoctorServicePriceItem[]> {
  const target = doctorIdOrCode.trim();
  try {
    const { data } = await apiClient.get<unknown>(
      `/admin/doctors/${encodeURIComponent(target)}/service-prices`,
    );
    const payload = unwrapDoctorServicePricePayload(data);
    if (!Array.isArray(payload)) return [];
    return payload
      .filter(
        (item): item is DoctorServicePriceApiItemDto => typeof item === 'object' && item !== null,
      )
      .map(mapDoctorServicePriceDto);
  } catch (error) {
    throw extractDoctorServicePriceError(error, 'Không thể tải giá khám của bác sĩ.');
  }
}

/**
 * PROVISIONAL: thay theo contract BE khi endpoint chính thức được ship.
 * PUT /api/v1/admin/doctors/{idOrCode}/service-prices
 */
export async function updateDoctorServicePriceApi(
  doctorIdOrCode: string,
  payload: UpdateDoctorServicePricePayload,
): Promise<DoctorServicePriceItem | null> {
  const target = doctorIdOrCode.trim();
  try {
    const { data } = await apiClient.put<unknown>(
      `/admin/doctors/${encodeURIComponent(target)}/service-prices`,
      { serviceId: payload.serviceId, price: payload.price },
    );
    if (typeof data !== 'object' || data === null) return null;
    const unwrapped = unwrapDoctorServicePricePayload(data);
    if (typeof unwrapped !== 'object' || unwrapped === null) return null;
    return mapDoctorServicePriceDto(unwrapped as DoctorServicePriceApiItemDto);
  } catch (error) {
    throw extractDoctorServicePriceError(error, 'Không thể cập nhật giá khám của bác sĩ.');
  }
}

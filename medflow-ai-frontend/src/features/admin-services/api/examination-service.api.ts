import axios from 'axios';

import { apiClient } from '@/shared/lib/axios';
import { fetchAllPages } from '@/shared/lib/fetch-all-pages';

import type { ExaminationServiceFormValues } from '../schemas/examination-service.schema';
import type {
  ExaminationPriceRange,
  ExaminationPriceRangeHistoryEntry,
  ExaminationService,
  PriceHistoryEntry,
  ServiceCategory,
  SetExaminationPriceRangePayload,
  UpdateServicePricePayload,
} from '../types/examination-service.types';

export interface ServicePriceHistoryApiEntryDto {
  id?: number;
  date?: string | null;
  validFrom?: string | null;
  validTo?: string | null;
  price?: number | null;
  priceAmount?: number | null;
  decisionNumber?: string | null;
  note?: string | null;
  appliedBy?: string | null;
  isActive?: boolean;
  status?: string | null;
}

export interface ExaminationServiceApiItemDto {
  id: number | string;
  serviceCode?: string;
  code?: string;
  name: string;
  description?: string | null;
  serviceType?: string | null;
  category?: string | null;
  hospitalId?: number | null;
  facility?: string | null;
  departmentId?: number | null;
  departmentCode?: string | null;
  departmentName?: string | null;
  department?: string | null;
  price?: number | null;
  currentPriceAmount?: number | null;
  hasEffectivePrice?: boolean | null;
  priceFormatted?: string | null;
  allowsOnlineBooking?: boolean;
  onlineBooking?: boolean;
  isActive?: boolean;
  status?: string | null;
  hasActiveBookings?: boolean | null;
  activeBookingsCount?: number | null;
  validFrom?: string | null;
  validTo?: string | null;
  effectiveDate?: string | null;
  decisionNumber?: string | null;
  appliedBy?: string | null;
  note?: string | null;
  priceRange?: { minPrice: number; maxPrice: number } | null;
  priceHistory?: ServicePriceHistoryApiEntryDto[];
}

interface ExaminationServiceAdminListResponseDto {
  data?: ExaminationServiceApiItemDto[];
  total?: number;
  page?: number;
  pageSize?: number;
  totalPages?: number;
}

export interface ServicePriceDetailResponseDto {
  serviceId: number;
  serviceCode: string;
  name: string;
  serviceType: string;
  category: string;
  hospitalId?: number | null;
  facility: string;
  departmentId?: number | null;
  departmentName?: string | null;
  isActive: boolean;
  status: string;
  price: number;
  currentPriceAmount?: number | null;
  hasEffectivePrice: boolean;
  priceFormatted: string;
  validFrom?: string | null;
  validTo?: string | null;
  effectiveDate?: string | null;
  decisionNumber?: string | null;
  appliedBy?: string | null;
  note?: string | null;
  priceRange?: { minPrice: number; maxPrice: number } | null;
  priceHistory?: ServicePriceHistoryApiEntryDto[];
}

interface ProblemDetailsBody {
  detail?: string;
  title?: string;
  message?: string;
}

function extractServiceApiError(error: unknown, fallbackMessage: string): Error {
  if (axios.isAxiosError(error)) {
    const body = error.response?.data as ProblemDetailsBody | undefined;
    const msg = body?.detail || body?.message || body?.title;
    if (msg && msg.trim().length > 0) return new Error(msg.trim());
  }
  if (error instanceof Error) return error;
  return new Error(fallbackMessage);
}

/** Lỗi cấu hình khung giá: 400 ngoài khung/không hợp lệ, 409 chồng lấn hiệu lực. */
function extractPriceConfigApiError(error: unknown, fallbackMessage: string): Error {
  if (axios.isAxiosError(error)) {
    const body = error.response?.data as ProblemDetailsBody | undefined;
    const msg = body?.detail || body?.message || body?.title;
    if (msg && msg.trim().length > 0) return new Error(msg.trim());
    const status = error.response?.status;
    if (status === 400) return new Error('Dữ liệu khung giá không hợp lệ.');
    if (status === 409) {
      return new Error('Khoảng hiệu lực của khung giá bị chồng lấn. Vui lòng chọn khoảng khác.');
    }
    if (status === 404) return new Error('Không tìm thấy dịch vụ khám.');
  }
  if (error instanceof Error) return error;
  return new Error(fallbackMessage);
}

function normalizeServiceCategory(
  rawCategory?: string | null,
  rawType?: string | null,
): ServiceCategory {
  if (
    rawCategory === 'Khám Lâm sàng' ||
    rawCategory === 'Hội chẩn Lâm sàng' ||
    rawCategory === 'Cận lâm sàng kỹ thuật'
  ) {
    return rawCategory;
  }
  const upper = (rawType ?? rawCategory ?? '').toUpperCase();
  if (upper === 'CONSULTATION') return 'Hội chẩn Lâm sàng';
  if (upper === 'DIAGNOSTIC') return 'Cận lâm sàng kỹ thuật';
  return 'Khám Lâm sàng';
}

function mapPriceHistoryEntryDto(entry: ServicePriceHistoryApiEntryDto): PriceHistoryEntry {
  const dateText =
    entry.date || (entry.validFrom ? entry.validFrom.slice(0, 10) : null) || 'Chưa cập nhật';

  return {
    id: entry.id,
    date: dateText,
    validFrom: entry.validFrom ?? null,
    validTo: entry.validTo ? entry.validTo.slice(0, 10) : null,
    price: entry.price ?? entry.priceAmount ?? 0,
    decisionNumber: entry.decisionNumber || 'Chưa cập nhật',
    note: entry.note || 'Biểu phí dịch vụ tại cơ sở',
    appliedBy: entry.appliedBy || 'Chưa cập nhật',
    isActive: entry.isActive,
    status: entry.status ?? undefined,
  };
}

function pickNullableNumber(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (typeof raw === 'string' && raw.trim()) {
    const parsed = Number(raw);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function pickNullableText(raw: unknown): string | null {
  return typeof raw === 'string' && raw.trim() ? raw.trim() : null;
}

function mapPriceRangeHistoryEntry(raw: unknown): ExaminationPriceRangeHistoryEntry | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const entry = raw as Record<string, unknown>;
  const id = pickNullableNumber(entry.id);
  const minPrice = pickNullableNumber(entry.minPrice);
  const maxPrice = pickNullableNumber(entry.maxPrice);
  const effectiveFrom = pickNullableText(entry.effectiveFrom);
  if (id === null || minPrice === null || maxPrice === null || !effectiveFrom) return null;

  return {
    id,
    minPrice,
    maxPrice,
    effectiveFrom,
    effectiveTo: pickNullableText(entry.effectiveTo),
    status: pickNullableText(entry.status) ?? 'EXPIRED',
    reason: pickNullableText(entry.reason),
    createdAt: pickNullableText(entry.createdAt),
  };
}

/** Map đúng contract `GET/POST/PUT /admin/examination-services/{idOrCode}/price-range`. */
export function mapExaminationPriceRangeDto(dto: unknown): ExaminationPriceRange {
  if (typeof dto !== 'object' || dto === null) {
    throw new Error('Máy chủ không trả về khung giá dịch vụ khám.');
  }
  const raw = dto as Record<string, unknown>;
  const serviceId = raw.serviceId ?? raw.id;
  if (typeof serviceId !== 'number' && typeof serviceId !== 'string') {
    throw new Error('Máy chủ không trả về mã dịch vụ của khung giá.');
  }

  return {
    serviceId,
    serviceCode: pickNullableText(raw.serviceCode) ?? String(serviceId),
    serviceName: pickNullableText(raw.serviceName) ?? 'Chưa cập nhật tên dịch vụ',
    minPrice: pickNullableNumber(raw.minPrice),
    maxPrice: pickNullableNumber(raw.maxPrice),
    effectiveFrom: pickNullableText(raw.effectiveFrom),
    effectiveTo: pickNullableText(raw.effectiveTo),
    hasActiveRange: raw.hasActiveRange === true,
    reason: pickNullableText(raw.reason),
    history: Array.isArray(raw.history)
      ? raw.history
          .map(mapPriceRangeHistoryEntry)
          .filter((entry): entry is ExaminationPriceRangeHistoryEntry => entry !== null)
      : [],
  };
}

export function mapExaminationServiceDto(dto: ExaminationServiceApiItemDto): ExaminationService {
  const code = dto.serviceCode || dto.code || String(dto.id);
  const statusUpper = (dto.status ?? '').toUpperCase();
  const isSuspended =
    statusUpper === 'SUSPENDED' || statusUpper === 'INACTIVE' || dto.isActive === false;
  const resolvedPrice = dto.currentPriceAmount ?? dto.price ?? 0;
  const effectiveDate =
    dto.effectiveDate || (dto.validFrom ? dto.validFrom.slice(0, 10) : undefined);

  return {
    id: String(dto.id),
    code,
    name: dto.name,
    description: dto.description ?? '',
    category: normalizeServiceCategory(dto.category, dto.serviceType),
    hospitalId: dto.hospitalId ?? null,
    facility: dto.facility ?? undefined,
    departmentId: dto.departmentId ?? null,
    department: dto.departmentName || dto.department || 'Chưa phân khoa',
    price: resolvedPrice,
    hasEffectivePrice: dto.hasEffectivePrice ?? (dto.price != null && dto.price >= 0),
    onlineBooking: dto.allowsOnlineBooking ?? dto.onlineBooking ?? false,
    status: isSuspended ? 'SUSPENDED' : 'ACTIVE',
    effectiveDate: effectiveDate ?? undefined,
    validTo: dto.validTo ? dto.validTo.slice(0, 10) : undefined,
    decisionNumber: dto.decisionNumber ?? undefined,
    appliedBy: dto.appliedBy ?? undefined,
    priceNote: dto.note ?? undefined,
    priceRange:
      dto.priceRange &&
      typeof dto.priceRange.minPrice === 'number' &&
      typeof dto.priceRange.maxPrice === 'number'
        ? { minPrice: dto.priceRange.minPrice, maxPrice: dto.priceRange.maxPrice }
        : null,
    priceHistory: dto.priceHistory ? dto.priceHistory.map(mapPriceHistoryEntryDto) : undefined,
    hasActiveBookings: dto.hasActiveBookings ?? (dto.activeBookingsCount ?? 0) > 0,
    activeBookingsCount: dto.activeBookingsCount ?? 0,
  };
}

/**
 * Lấy danh sách dịch vụ khám từ backend API `GET /api/v1/admin/examination-services`.
 */
export async function fetchExaminationServicesApi(): Promise<ExaminationService[]> {
  try {
    const raw = await fetchAllPages(async (page, pageSize) => {
      const { data } = await apiClient.get<
        ExaminationServiceAdminListResponseDto | ExaminationServiceApiItemDto[]
      >('/admin/examination-services', { params: { page, pageSize } });

      if (Array.isArray(data)) {
        return { items: data, totalPages: 1 };
      }
      return { items: data.data ?? [], totalPages: data.totalPages };
    });
    return raw.map(mapExaminationServiceDto);
  } catch (error) {
    throw extractServiceApiError(error, 'Không thể tải danh mục dịch vụ khám.');
  }
}

/**
 * Lấy danh sách biểu phí hiện hành & lịch sử giá theo cơ sở (`GET /api/v1/admin/service-prices`).
 */
export async function fetchAdminServicePricesApi(): Promise<ExaminationService[]> {
  try {
    const raw = await fetchAllPages(async (page, pageSize) => {
      const { data } = await apiClient.get<
        ExaminationServiceAdminListResponseDto | ExaminationServiceApiItemDto[]
      >('/admin/service-prices', { params: { page, pageSize } });

      if (Array.isArray(data)) {
        return { items: data, totalPages: 1 };
      }
      return { items: data.data ?? [], totalPages: data.totalPages };
    });
    return raw.map(mapExaminationServiceDto);
  } catch (error) {
    throw extractServiceApiError(error, 'Không thể tải bảng giá dịch vụ của cơ sở y tế.');
  }
}

/**
 * Lấy lịch sử thay đổi giá chi tiết của một dịch vụ (`GET /api/v1/admin/examination-services/{idOrCode}/prices`).
 */
export async function fetchServicePriceHistoryApi(idOrCode: string): Promise<PriceHistoryEntry[]> {
  try {
    const { data } = await apiClient.get<ServicePriceDetailResponseDto>(
      `/admin/examination-services/${encodeURIComponent(idOrCode)}/prices`,
    );
    return (data.priceHistory ?? []).map(mapPriceHistoryEntryDto);
  } catch (error) {
    throw extractServiceApiError(error, 'Không thể tải lịch sử biểu phí dịch vụ.');
  }
}

export interface AdminServiceDepartmentOption {
  id: number;
  code: string;
  name: string;
  isActive: boolean;
}

export async function fetchServiceDepartmentsApi(): Promise<AdminServiceDepartmentOption[]> {
  try {
    const { data } = await apiClient.get<
      | {
          data?: Array<{
            id: number;
            code?: string;
            name: string;
            isActive?: boolean;
            status?: string;
          }>;
        }
      | Array<{ id: number; code?: string; name: string; isActive?: boolean; status?: string }>
    >('/admin/departments', { params: { page: 1, pageSize: 100 } });
    const raw = Array.isArray(data) ? data : (data?.data ?? []);
    return raw.map((d) => ({
      id: d.id,
      code: d.code ?? '',
      name: d.name,
      isActive: d.isActive ?? d.status === 'ACTIVE',
    }));
  } catch (error) {
    throw extractServiceApiError(error, 'Không thể tải danh mục khoa phòng.');
  }
}

export async function createExaminationServiceApi(
  values: ExaminationServiceFormValues,
  departmentId?: number | null,
): Promise<ExaminationService> {
  try {
    const { data } = await apiClient.post<ExaminationServiceApiItemDto>(
      '/admin/examination-services',
      {
        serviceCode: values.code,
        code: values.code,
        name: values.name,
        category: values.category,
        departmentId: departmentId ?? undefined,
        department: values.department,
        description: values.description ?? '',
        allowsOnlineBooking: values.onlineBooking,
        onlineBooking: values.onlineBooking,
        status: values.status,
        isActive: values.status === 'ACTIVE',
      },
    );
    return mapExaminationServiceDto(data);
  } catch (error) {
    throw extractServiceApiError(error, 'Không thể tạo mới dịch vụ khám.');
  }
}

export async function updateExaminationServiceApi(
  serviceId: string,
  values: Partial<ExaminationServiceFormValues> & { price?: number },
  departmentId?: number | null,
): Promise<ExaminationService> {
  const numericId = serviceId.replace(/\D/g, '') || serviceId;
  try {
    const { data } = await apiClient.put<ExaminationServiceApiItemDto>(
      `/admin/examination-services/${encodeURIComponent(numericId)}`,
      {
        code: values.code,
        serviceCode: values.code,
        name: values.name,
        category: values.category,
        departmentId: departmentId ?? undefined,
        department: values.department,
        description: values.description,
        price: values.price,
        allowsOnlineBooking: values.onlineBooking,
        onlineBooking: values.onlineBooking,
        status: values.status,
        isActive: values.status ? values.status === 'ACTIVE' : undefined,
      },
    );
    return mapExaminationServiceDto(data);
  } catch (error) {
    throw extractServiceApiError(error, 'Không thể cập nhật thông tin dịch vụ khám.');
  }
}

export async function deactivateExaminationServiceApi(
  idOrCode: string,
  reason?: string,
): Promise<void> {
  try {
    await apiClient.patch(
      `/admin/examination-services/${encodeURIComponent(idOrCode)}/deactivate`,
      { reason: reason ?? 'Tạm ngừng dịch vụ từ cổng quản trị' },
    );
  } catch (error) {
    throw extractServiceApiError(error, 'Không thể tạm ngừng dịch vụ khám.');
  }
}

export async function reactivateExaminationServiceApi(idOrCode: string): Promise<void> {
  try {
    await apiClient.patch(
      `/admin/examination-services/${encodeURIComponent(idOrCode)}/reactivate`,
      {},
    );
  } catch (error) {
    throw extractServiceApiError(error, 'Không thể kích hoạt lại dịch vụ khám.');
  }
}

/**
 * Cập nhật đơn giá dịch vụ theo chính sách bệnh viện (UC52 / #208).
 * Gọi API thật `PUT /api/v1/admin/examination-services/{idOrCode}/prices`.
 */
export async function updateServicePriceApi(
  idOrCode: string,
  payload: UpdateServicePricePayload,
): Promise<ExaminationService> {
  const trimmedTarget = idOrCode.trim();
  try {
    const { data } = await apiClient.put<ExaminationServiceApiItemDto>(
      `/admin/examination-services/${encodeURIComponent(trimmedTarget)}/prices`,
      {
        priceAmount: payload.price,
        price: payload.price,
        validFrom: payload.effectiveDate,
        effectiveDate: payload.effectiveDate,
        validTo: payload.validTo?.trim() ? payload.validTo.trim() : null,
        decisionNumber: payload.decisionNumber,
        appliedBy: payload.appliedBy,
        note: payload.note,
      },
    );
    return mapExaminationServiceDto(data);
  } catch (error) {
    throw extractServiceApiError(error, 'Có lỗi xảy ra khi cập nhật giá dịch vụ.');
  }
}

/**
 * GET /api/v1/admin/examination-services/{idOrCode}/price-range
 */
export async function fetchExaminationServicePriceRangeApi(
  idOrCode: string,
): Promise<ExaminationPriceRange> {
  const target = idOrCode.trim();
  try {
    const { data } = await apiClient.get<unknown>(
      `/admin/examination-services/${encodeURIComponent(target)}/price-range`,
    );
    return mapExaminationPriceRangeDto(data);
  } catch (error) {
    throw extractPriceConfigApiError(error, 'Không thể tải khung giá dịch vụ khám.');
  }
}

/**
 * POST|PUT /api/v1/admin/examination-services/{idOrCode}/price-range
 * Body thật: { minPrice, maxPrice, effectiveFrom, validTo, reason }.
 */
export async function updateExaminationServicePriceRangeApi(
  idOrCode: string,
  payload: SetExaminationPriceRangePayload,
): Promise<ExaminationPriceRange> {
  const target = idOrCode.trim();
  try {
    const { data } = await apiClient.put<unknown>(
      `/admin/examination-services/${encodeURIComponent(target)}/price-range`,
      {
        minPrice: payload.minPrice,
        maxPrice: payload.maxPrice,
        effectiveFrom: payload.effectiveFrom || null,
        validTo: payload.validTo || null,
        reason: payload.reason?.trim() || null,
      },
    );
    return mapExaminationPriceRangeDto(data);
  } catch (error) {
    throw extractPriceConfigApiError(error, 'Không thể cập nhật khung giá dịch vụ khám.');
  }
}

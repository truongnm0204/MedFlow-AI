import axios from 'axios';

import { apiClient } from '@/shared/lib/axios';
import type { ServicePriceSource } from '@/shared/types/service-price.types';

import type {
  DoctorServicePriceEntry,
  DoctorServicePriceHistoryEntry,
  DoctorServicePriceItem,
  DoctorServicePriceList,
  DoctorServicePricesForDoctor,
  UpdateDoctorServicePricePayload,
} from '../types/doctor-service-price.types';

interface ProblemDetailsBody {
  detail?: string;
  title?: string;
  message?: string;
}

function extractDoctorServicePriceError(error: unknown, fallbackMessage: string): Error {
  if (axios.isAxiosError(error)) {
    const body = error.response?.data as ProblemDetailsBody | undefined;
    const msg = body?.detail || body?.message || body?.title;
    if (msg && msg.trim().length > 0) return new Error(msg.trim());
    const status = error.response?.status;
    if (status === 400) return new Error('Giá khám không hợp lệ hoặc nằm ngoài khung giá.');
    if (status === 409) {
      return new Error(
        'Khoảng hiệu lực của giá bác sĩ bị chồng lấn với lịch đã thiết lập. Vui lòng chọn khoảng khác.',
      );
    }
    if (status === 404) return new Error('Không tìm thấy bác sĩ hoặc dịch vụ khám.');
  }
  if (error instanceof Error) return error;
  return new Error(fallbackMessage);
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

function pickPriceSource(raw: unknown): ServicePriceSource | null {
  return raw === 'SERVICE_DEFAULT' || raw === 'DOCTOR_SERVICE' ? raw : null;
}

function requireRecord(raw: unknown, message: string): Record<string, unknown> {
  if (typeof raw !== 'object' || raw === null) throw new Error(message);
  return raw as Record<string, unknown>;
}

function mapDoctorPriceHistoryEntry(raw: unknown): DoctorServicePriceHistoryEntry | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const entry = raw as Record<string, unknown>;
  const id = pickNullableNumber(entry.id);
  const priceAmount = pickNullableNumber(entry.priceAmount);
  const effectiveFrom = pickNullableText(entry.effectiveFrom);
  if (id === null || priceAmount === null || !effectiveFrom) return null;

  return {
    id,
    priceAmount,
    effectiveFrom,
    effectiveTo: pickNullableText(entry.effectiveTo),
    status: pickNullableText(entry.status) ?? 'EXPIRED',
    reason: pickNullableText(entry.reason),
    setByUserId: pickNullableNumber(entry.setByUserId),
    createdAt: pickNullableText(entry.createdAt),
  };
}

function mapDoctorServicePriceEntry(raw: unknown): DoctorServicePriceEntry | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const entry = raw as Record<string, unknown>;
  const doctorId = pickNullableNumber(entry.doctorId);
  const serviceId = pickNullableNumber(entry.serviceId);
  if (doctorId === null || serviceId === null) return null;

  return {
    doctorId,
    serviceId,
    serviceCode: pickNullableText(entry.serviceCode) ?? String(serviceId),
    serviceName: pickNullableText(entry.serviceName) ?? 'Chưa cập nhật tên dịch vụ',
    priceAmount: pickNullableNumber(entry.priceAmount),
    effectiveFrom: pickNullableText(entry.effectiveFrom),
    effectiveTo: pickNullableText(entry.effectiveTo),
    priceSource: pickPriceSource(entry.priceSource),
    minPrice: pickNullableNumber(entry.minPrice),
    maxPrice: pickNullableNumber(entry.maxPrice),
  };
}

function mapDoctorServicePriceItem(raw: unknown): DoctorServicePriceItem | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const item = raw as Record<string, unknown>;
  const doctorId = pickNullableNumber(item.doctorId);
  if (doctorId === null) return null;

  return {
    doctorId,
    doctorCode: pickNullableText(item.doctorCode) ?? String(doctorId),
    doctorName: pickNullableText(item.doctorName) ?? 'Chưa cập nhật tên bác sĩ',
    professionalTitle: pickNullableText(item.professionalTitle),
    isAuthorized: item.isAuthorized === true,
    currentPriceAmount: pickNullableNumber(item.currentPriceAmount),
    currentSource: pickPriceSource(item.currentSource),
    effectiveFrom: pickNullableText(item.effectiveFrom),
    effectiveTo: pickNullableText(item.effectiveTo),
    history: Array.isArray(item.history)
      ? item.history
          .map(mapDoctorPriceHistoryEntry)
          .filter((entry): entry is DoctorServicePriceHistoryEntry => entry !== null)
      : [],
  };
}

function mapDoctorServicePricesForDoctor(raw: unknown): DoctorServicePricesForDoctor {
  const dto = requireRecord(raw, 'Máy chủ không trả về giá khám của bác sĩ.');
  const doctorId = pickNullableNumber(dto.doctorId);
  if (doctorId === null) throw new Error('Máy chủ không trả về mã bác sĩ.');

  return {
    doctorId,
    doctorCode: pickNullableText(dto.doctorCode) ?? String(doctorId),
    doctorName: pickNullableText(dto.doctorName) ?? 'Chưa cập nhật tên bác sĩ',
    professionalTitle: pickNullableText(dto.professionalTitle),
    services: Array.isArray(dto.services)
      ? dto.services
          .map(mapDoctorServicePriceEntry)
          .filter((entry): entry is DoctorServicePriceEntry => entry !== null)
      : [],
  };
}

/** GET /api/v1/admin/doctors/{doctorIdOrCode}/service-prices */
export async function fetchDoctorServicePricesApi(
  doctorIdOrCode: string,
): Promise<DoctorServicePricesForDoctor> {
  const target = doctorIdOrCode.trim();
  try {
    const { data } = await apiClient.get<unknown>(
      `/admin/doctors/${encodeURIComponent(target)}/service-prices`,
    );
    return mapDoctorServicePricesForDoctor(data);
  } catch (error) {
    throw extractDoctorServicePriceError(error, 'Không thể tải giá khám của bác sĩ.');
  }
}

/** GET /api/v1/admin/examination-services/{idOrCode}/doctor-prices */
export async function fetchDoctorPricesForServiceApi(
  serviceIdOrCode: string,
): Promise<DoctorServicePriceList> {
  const target = serviceIdOrCode.trim();
  try {
    const { data } = await apiClient.get<unknown>(
      `/admin/examination-services/${encodeURIComponent(target)}/doctor-prices`,
    );
    const dto = requireRecord(data, 'Máy chủ không trả về giá bác sĩ của dịch vụ.');
    const serviceId = pickNullableNumber(dto.serviceId);
    if (serviceId === null) throw new Error('Máy chủ không trả về mã dịch vụ.');

    return {
      serviceId,
      serviceCode: pickNullableText(dto.serviceCode) ?? String(serviceId),
      serviceName: pickNullableText(dto.serviceName) ?? 'Chưa cập nhật tên dịch vụ',
      minPrice: pickNullableNumber(dto.minPrice),
      maxPrice: pickNullableNumber(dto.maxPrice),
      doctors: Array.isArray(dto.doctors)
        ? dto.doctors
            .map(mapDoctorServicePriceItem)
            .filter((item): item is DoctorServicePriceItem => item !== null)
        : [],
    };
  } catch (error) {
    throw extractDoctorServicePriceError(error, 'Không thể tải lịch sử giá bác sĩ của dịch vụ.');
  }
}

/** PUT /api/v1/admin/doctors/{doctorIdOrCode}/service-prices */
export async function updateDoctorServicePriceApi(
  doctorIdOrCode: string,
  payload: UpdateDoctorServicePricePayload,
): Promise<DoctorServicePriceEntry> {
  const target = doctorIdOrCode.trim();
  try {
    const { data } = await apiClient.put<unknown>(
      `/admin/doctors/${encodeURIComponent(target)}/service-prices`,
      {
        serviceId: payload.serviceId,
        priceAmount: payload.priceAmount,
        effectiveFrom: payload.effectiveFrom || null,
        validTo: payload.validTo || null,
        reason: payload.reason?.trim() || null,
      },
    );
    const entry = mapDoctorServicePriceEntry(data);
    if (!entry) throw new Error('Máy chủ không trả về giá khám sau khi lưu.');
    return entry;
  } catch (error) {
    throw extractDoctorServicePriceError(error, 'Không thể cập nhật giá khám của bác sĩ.');
  }
}

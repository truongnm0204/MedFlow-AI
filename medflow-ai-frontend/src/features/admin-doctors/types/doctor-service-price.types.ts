import type { ServicePriceSource } from '@/shared/types/service-price.types';

/** Một dòng giá khám của bác sĩ cho một dịch vụ (contract B3). */
export interface DoctorServicePriceEntry {
  doctorId: number;
  serviceId: number;
  serviceCode: string;
  serviceName: string;
  priceAmount: number | null;
  effectiveFrom: string | null;
  effectiveTo: string | null;
  priceSource: ServicePriceSource | null;
  minPrice: number | null;
  maxPrice: number | null;
}

/** `GET /admin/doctors/{idOrCode}/service-prices`. */
export interface DoctorServicePricesForDoctor {
  doctorId: number;
  doctorCode: string;
  doctorName: string;
  professionalTitle: string | null;
  services: DoctorServicePriceEntry[];
}

export interface DoctorServicePriceHistoryEntry {
  id: number;
  priceAmount: number;
  effectiveFrom: string;
  effectiveTo: string | null;
  status: string;
  reason: string | null;
  setByUserId: number | null;
  createdAt: string | null;
}

/** Một bác sĩ được phân quyền dịch vụ + giá hiện hành + lịch sử. */
export interface DoctorServicePriceItem {
  doctorId: number;
  doctorCode: string;
  doctorName: string;
  professionalTitle: string | null;
  isAuthorized: boolean;
  currentPriceAmount: number | null;
  currentSource: ServicePriceSource | null;
  effectiveFrom: string | null;
  effectiveTo: string | null;
  history: DoctorServicePriceHistoryEntry[];
}

/** `GET /admin/examination-services/{idOrCode}/doctor-prices`. */
export interface DoctorServicePriceList {
  serviceId: number;
  serviceCode: string;
  serviceName: string;
  minPrice: number | null;
  maxPrice: number | null;
  doctors: DoctorServicePriceItem[];
}

export interface UpdateDoctorServicePricePayload {
  serviceId: string;
  priceAmount: number;
  effectiveFrom?: string;
  validTo?: string | null;
  reason?: string;
}

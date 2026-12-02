import type { ServicePriceRange, ServicePriceSource } from '@/shared/types/service-price.types';

/**
 * PROVISIONAL: thay theo contract BE khi endpoint giá khám theo bác sĩ được ship.
 * BE shape dự kiến: GET/PUT `/admin/doctors/{id}/service-prices`.
 */
export interface DoctorServicePriceHistoryEntry {
  id?: number | string;
  price: number;
  effectiveFrom?: string | null;
  effectiveTo?: string | null;
  decisionNumber?: string | null;
  note?: string | null;
  appliedBy?: string | null;
}

/** Một dịch vụ bác sĩ được phân quyền, kèm khung giá và giá khám hiện hành. */
export interface DoctorServicePriceItem {
  serviceId: string;
  serviceCode: string;
  serviceName: string;
  departmentName: string;
  priceRange: ServicePriceRange | null;
  doctorPrice: number | null;
  defaultPrice: number | null;
  priceSource: ServicePriceSource | null;
  priceHistory: DoctorServicePriceHistoryEntry[];
}

export interface UpdateDoctorServicePricePayload {
  serviceId: string;
  price: number;
}

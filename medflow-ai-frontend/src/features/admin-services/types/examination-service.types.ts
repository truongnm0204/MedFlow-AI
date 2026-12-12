import type { ServicePriceRange } from '@/shared/types/service-price.types';

export type ServiceCategory = 'Khám Lâm sàng' | 'Hội chẩn Lâm sàng' | 'Cận lâm sàng kỹ thuật';

export type ServiceStatus = 'ACTIVE' | 'SUSPENDED';

export type BookingChannel = 'ONLINE_ALLOWED' | 'COUNTER_ONLY';

export interface PriceHistoryEntry {
  id?: number;
  date: string;
  validFrom?: string | null;
  validTo?: string | null;
  price: number;
  decisionNumber: string;
  note: string;
  appliedBy: string;
  isActive?: boolean;
  status?: string;
}

export type PriceRangeStatus = 'ACTIVE' | 'SCHEDULED' | 'EXPIRED' | (string & {});

/** Một dòng lịch sử khung giá min–max (`GET/POST/PUT /admin/examination-services/{id}/price-range`). */
export interface ExaminationPriceRangeHistoryEntry {
  id: number;
  minPrice: number;
  maxPrice: number;
  effectiveFrom: string;
  effectiveTo: string | null;
  status: PriceRangeStatus;
  reason: string | null;
  createdAt: string | null;
}

/** Khung giá hiện hành + lịch sử của một dịch vụ khám. */
export interface ExaminationPriceRange {
  serviceId: number | string;
  serviceCode: string;
  serviceName: string;
  minPrice: number | null;
  maxPrice: number | null;
  effectiveFrom: string | null;
  effectiveTo: string | null;
  hasActiveRange: boolean;
  reason: string | null;
  history: ExaminationPriceRangeHistoryEntry[];
}

export interface SetExaminationPriceRangePayload {
  minPrice: number;
  maxPrice: number;
  effectiveFrom?: string;
  validTo?: string | null;
  reason?: string;
}

export interface UpdateServicePricePayload {
  price: number;
  decisionNumber: string;
  effectiveDate: string;
  validTo?: string;
  appliedBy: string;
  note?: string;
}

export interface ServicePricingMetrics {
  totalPricedServices: number;
  averagePrice: number;
  minPrice: number;
  maxPrice: number;
  latestDecision: string;
  latestEffectiveDate: string;
}

export interface ExaminationService {
  id: string;
  code: string;
  name: string;
  description: string;
  category: ServiceCategory;
  hospitalId?: number | null;
  facility?: string;
  departmentId?: number | null;
  department: string;
  price: number;
  hasEffectivePrice?: boolean;
  onlineBooking: boolean;
  status: ServiceStatus;
  roomDefault?: string;
  effectiveDate?: string;
  validTo?: string;
  decisionNumber?: string;
  appliedBy?: string;
  priceNote?: string;
  priceHistory?: PriceHistoryEntry[];
  /** Khung giá min–max của dịch vụ; có thể thiếu khi BE chưa trả kèm danh sách. */
  priceRange?: ServicePriceRange | null;
  hasActiveBookings?: boolean;
  activeBookingsCount?: number;
}

export type ColumnKey =
  | 'code'
  | 'name'
  | 'category'
  | 'department'
  | 'price'
  | 'priceRange'
  | 'booking'
  | 'status'
  | 'actions';

export interface ColumnDefinition {
  key: ColumnKey;
  label: string;
  visible: boolean;
  required?: boolean;
}

export interface ServiceFilterState {
  searchQuery: string;
  category: string;
  department: string;
  bookingChannel: string;
  status: string;
}

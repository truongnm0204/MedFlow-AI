import type { ServicePriceSource } from '@/shared/types/service-price.types';

import type { AppointmentJourneyDto } from './appointment-journey.types';
import type { BookingDateOption } from './slot-booking.types';

export type AppointmentRecordStatus =
  'CONFIRMED' | 'BOOKED' | 'PENDING' | 'CHECKED_IN' | 'COMPLETED' | 'CANCELLED' | 'NO_SHOW';

export type AppointmentAvailableAction =
  | 'CANCEL'
  | 'RESCHEDULE'
  | 'UPDATE_REASON'
  | 'PRINT_SLIP'
  | 'TRACK_QUEUE'
  | 'REBOOK'
  | (string & {});

export type AppointmentTabGroup = 'ALL' | 'UPCOMING' | 'COMPLETED' | 'CANCELLED';

export type BookingChannel = 'ONLINE' | 'COUNTER';

export type AppointmentPaymentStatus = 'UNPAID_AT_COUNTER' | 'PAID_VIETQR' | 'REFUNDED_OR_FREE';

export interface AppointmentMemberOption {
  id: string;
  patientCode: string;
  fullName: string;
  relationshipLabel: string;
  ageLabel: string;
}

export interface AppointmentListItem {
  id: string;
  appointmentCode: string;
  visitId?: number | null;
  visitCode?: string | null;
  patientId: string;
  patientCode: string;
  patientName: string;
  patientRelationshipLabel: string;
  patientAgeLabel: string;
  patientBirthYearLabel?: string; // e.g. '1986 (40 tuổi)'
  patientBirthDateLabel?: string; // e.g. '15/08/1986 (40 tuổi) • Nam'
  patientPhone?: string; // e.g. '0912 345 678'
  patientNationalId?: string;
  patientAddress?: string; // e.g. 'P. Hàng Trống, Q. Hoàn Kiếm, Hà Nội'
  serviceId: string;
  serviceCode: string;
  serviceName: string;
  serviceFullLabel?: string; // e.g. 'DV-TH-01: Khám Nội Tiêu Hóa Chuyên Sâu'
  serviceSubLabel?: string; // e.g. 'Khám theo giờ yêu cầu tự nguyện'
  listedFeeServiceLabel?: string; // e.g. 'Khám Tiêu Hóa Theo Giờ'
  specialtyId: string;
  specialtyName: string;
  departmentName: string;
  doctorId: string;
  doctorCode: string;
  doctorName: string;
  doctorTitle: string;
  doctorRoleLabel: string;
  roomCode: string;
  roomName: string;
  roomZoneLabel: string;
  scheduledDate: string; // YYYY-MM-DD
  scheduledDateBadge: string; // e.g. 'Hôm nay, 13/10/2026' or '15/08/2026'
  scheduledDateFullLabel: string; // e.g. 'Thứ Ba, 13/10/2026 (Ca Sáng)'
  scheduledTimeRange: string; // e.g. '09:00 - 09:30'
  /** Hết ân hạn đến muộn do BE tính (ISO 8601). Chưa có → fallback ngày + timeRange. */
  lateAfter?: string | null;
  /** Hạn chót slot do BE tính (ISO 8601). Chưa có → fallback ngày + timeRange. */
  slotEndsAt?: string | null;
  /** Mốc mở check-in do BE tính (ISO 8601); null/thiếu → không khoá. */
  checkInOpensAt?: string | null;
  /** Giờ bắt đầu slot do BE trả (ISO 8601); ưu tiên hơn ghép scheduledDate + timeRange. */
  scheduledAt?: string | null;
  checkInDeadlineTime?: string; // e.g. '08:45'
  checkInCounterLabel?: string; // e.g. 'Quầy Tiếp đón Tầng 1 - Nhà A'
  queueNumber?: string | null; // e.g. '012'
  bookingChannel: BookingChannel;
  status: AppointmentRecordStatus;
  bookingTypeLabel?: string; // e.g. 'Khám chuyên khoa hẹn giờ tự nguyện'
  priorityBadgeLabel?: string; // e.g. 'Ưu Tiên Khám'
  statusBannerLabel: string; // e.g. 'ĐÃ XÁC NHẬN - SẮP ĐẾN GIỜ KHÁM'
  listedFee: number; // VND, e.g. 250000
  /** Nguồn giá BE resolve: giá riêng bác sĩ hoặc giá dịch vụ mặc định. */
  priceSource?: ServicePriceSource | null;
  feePolicyNote: string; // e.g. 'Khám Tự Nguyện trọn gói • Không áp dụng BHYT'
  paymentStatus: AppointmentPaymentStatus;
  paymentStatusLabel: string; // e.g. 'Chờ thanh toán tại quầy' or 'Đã thanh toán 250.000 VNĐ qua VietQR'
  /**
   * BE #1105: key phương thức thanh toán thật (VIETQR/CASH/BANK_TRANSFER/CARD/POS).
   * null với row legacy chưa ghi nhận method. KHÔNG suy method từ paymentStatus —
   * paymentStatus luôn là PAID_VIETQR cho mọi trường hợp đã trả (tương thích ngược).
   */
  paymentMethod?: string | null;
  /** Nhãn tiếng Việt của method (VietQR/tiền mặt/chuyển khoản/thẻ/Khác); null với row legacy. */
  paymentMethodLabel?: string | null;
  paymentSubNote?: string;
  reasonForVisit?: string | null;
  clinicalSummary?: string | null;
  cancellationReason?: string | null;
  slotReleaseNote?: string | null;
  rebookSpecialtyLabel?: string | null;
  scanCode?: string | null;
  scanUrl?: string | null;
  bookedAt: string;
  availableActions?: AppointmentAvailableAction[];
  /** BE trả field journey theo contract; thiếu field thì UI giữ nguyên. */
  journey?: AppointmentJourneyDto | null;
}

export interface ProposedRescheduleSlotOption {
  slotId: string;
  scheduledDate: string;
  scheduledDateBadge: string;
  scheduledDateFullLabel: string;
  scheduledTimeRange: string;
  checkInDeadlineTime: string;
  estimatedQueueNumber: string | null;
  remainingLabel?: string;
  roomCode: string;
  roomName: string;
  doctorName: string;
}

export interface ProposedRescheduleSchedulePayload {
  dates: BookingDateOption[];
  activeDateIso: string;
  monthLabel?: string;
  slots: ProposedRescheduleSlotOption[];
}

export interface AppointmentTabCounts {
  all: number;
  upcoming: number;
  completed: number;
  cancelled: number;
}

export interface AppointmentMemberCountItem extends AppointmentMemberOption {
  appointmentCount: number;
}

export interface AppointmentListFilterParams {
  memberId?: string; // 'ALL' or patientId
  tab?: AppointmentTabGroup;
  keyword?: string;
  dateFrom?: string;
  dateTo?: string;
  page?: number;
  pageSize?: number;
}

export interface AppointmentListResponse {
  items: AppointmentListItem[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  tabCounts: AppointmentTabCounts;
  memberCounts: AppointmentMemberCountItem[];
  totalAllMembersCount: number;
}

import type { ServicePriceSource } from '@/shared/types/service-price.types';

export type ReviewBookingMode = 'doctor' | 'service';

export interface ReviewBookingQueryParams {
  mode?: ReviewBookingMode;
  doctorId?: string | null;
  serviceId?: string | null;
  serviceCode?: string | null;
  patientId?: string | null;
  dateIso?: string | null;
  slotId?: string | null;
  shiftId?: string | null;
  symptomNote?: string | null;
}

export interface ReviewPatientEhrInfo {
  patientId: string;
  patientCode: string;
  fullName: string;
  relationshipBadgeLabel: string;
  isPrimaryAccount: boolean;
  dateOfBirth: string;
  ageLabel: string;
  gender: 'Nam' | 'Nữ';
  phone: string;
  nationalId: string;
  currentAddress: string;
  symptomNote: string;
}

export interface ReviewScheduleLocationInfo {
  mode: ReviewBookingMode;
  /** Null/empty for service-mode slots: the hospital assigns a doctor later. */
  doctorId: string | null;
  doctorName: string | null;
  doctorRoleBadge: string;
  doctorCredentialsSubtitle: string;
  doctorAvatarUrl: string | null;
  specialtyName: string;
  serviceId: string;
  serviceCode: string;
  serviceName: string;
  serviceDisplayLabel: string;
  dateIso: string;
  slotOrShiftId: string;
  scheduledSlotDisplay: string;
  checkInDeadlineTime: string;
  allocatedRoomTitle: string;
  shortRoomNumber: string;
  durationBadgeLabel: string;
  durationFootnote: string;
}

export interface ReviewFeeLineItem {
  id: string;
  title: string;
  description: string;
  amount: number;
  isIncludedFree?: boolean;
  freeBadgeLabel?: string;
}

export interface ReviewFeeSummary {
  serviceTypeBadge: string;
  items: ReviewFeeLineItem[];
  totalAmount: number;
  totalDisclaimer: string;
  paymentMethodNote: string;
  /** Nguồn giá BE resolve cho buổi khám. */
  priceSource?: ServicePriceSource | null;
}

export interface ReviewReceptionPolicy {
  badgeLabel: string;
  roomNumber: string;
  receptionCounterLabel: string;
  earlyArrivalMinutes: number;
  checkInDeadlineTime: string;
  lateGraceMinutes: number;
}

export interface AppointmentReviewPayload {
  patientInfo: ReviewPatientEhrInfo;
  scheduleLocation: ReviewScheduleLocationInfo;
  feeSummary: ReviewFeeSummary;
  receptionPolicy: ReviewReceptionPolicy;
}

export interface ConfirmBookingRequest {
  mode: ReviewBookingMode;
  patientId: string;
  /** Required for doctor mode; omitted for service mode (BE assigns the doctor). */
  doctorId?: string | null;
  serviceId: string;
  serviceCode: string;
  dateIso: string;
  slotOrShiftId: string;
  symptomNote?: string;
}

export interface ConfirmBookingResponse {
  appointmentId: string;
  appointmentCode: string;
  queueNumber: string;
  status: 'CONFIRMED';
  /** Nguồn giá đã chốt khi tạo lịch hẹn. */
  priceSource?: ServicePriceSource | null;
  confirmedPriceAmount?: number | null;
}

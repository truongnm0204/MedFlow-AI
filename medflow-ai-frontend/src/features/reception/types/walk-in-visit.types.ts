import type { VisitPurpose } from '../constants/visit-purpose';

export type ClinicalPriority = 'NORMAL' | 'ELDERLY' | 'PREGNANT';

export type PaymentMethod = 'VIETQR' | 'CASHIER';

export interface WalkInPatient {
  id: string;
  patientCode: string;
  fullName: string;
  gender: 'MALE' | 'FEMALE' | 'OTHER';
  birthYear: number;
  identityCard: string;
  phoneNumber: string;
  insuranceType: string;
}

export interface WalkInService {
  id: string;
  code: string;
  name: string;
  price: number | null;
  priceFormatted: string;
  hasEffectivePrice?: boolean;
}

export interface WalkInDepartment {
  id: string;
  name: string;
  location: string;
  services: WalkInService[];
}

export interface CreateWalkInVisitPayload {
  patientId: string;
  clinicalPriority: ClinicalPriority;
  priorityVerificationConfirmed?: boolean;
  departmentId: string;
  serviceId: string;
  reasonForVisit: string;
  symptoms: string[];
  paymentMethod: PaymentMethod;
  visitPurpose?: VisitPurpose;
  followUpOfVisitId?: number;
}

export interface CreatedWalkInVisitResult {
  visitId: string;
  visitCode: string;
  ticketNo: string;
  patientName: string;
  departmentName: string;
  serviceName: string;
  receptionTime: string;
  paymentMethod: PaymentMethod;
  priceFormatted: string;
  visitPurpose?: string;
  followUpOfVisitId?: number | null;
}

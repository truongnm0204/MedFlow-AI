// Contract B5 — reception doctor dispatch (merged backend, prefix /api/v1).

export type DispatchMode = 'DOCTOR' | 'SERVICE';

export interface DispatchCapacity {
  date: string;
  shiftCode: string;
  dailyUsed: number;
  dailyLimit: number | null;
  dailyRemaining: number | null;
  shiftUsed: number;
  shiftLimit: number | null;
  shiftRemaining: number | null;
  isDailyFull: boolean;
  isShiftFull: boolean;
  isOverCapacity: boolean;
  isNearCapacity: boolean;
}

export interface DispatchPrice {
  amount: number;
  priceSource: string;
  version: string;
}

export interface DispatchDoctor {
  doctorId: number;
  doctorCode: string;
  doctorName: string;
  professionalTitle: string | null;
  specialtyId: number | null;
  specialtyCode: string | null;
  specialtyName: string | null;
  departmentId: number | null;
  departmentCode: string | null;
  departmentName: string | null;
  isActive: boolean;
  isServiceAuthorized: boolean;
  isEligible: boolean;
  eligibilityStatus: string;
  exclusionReason: string | null;
  capacity: DispatchCapacity;
  estimatedPrice: DispatchPrice | null;
  reason: string | null;
}

export interface DispatchServiceSummary {
  serviceId: number;
  serviceCode: string;
  serviceName: string;
  departmentId: number | null;
  departmentName: string | null;
}

export interface DoctorDispatchResponse {
  mode: string;
  hospitalId: number;
  scheduledAt: string;
  shiftCode: string;
  service: DispatchServiceSummary;
  doctor: DispatchDoctor;
  isOverCapacity: boolean;
  isNearCapacity: boolean;
  requiresAlternative: boolean;
  warnings: string[];
  suggestions: DispatchDoctor[];
}

export interface ServiceDoctorDispatchResponse {
  mode: string;
  hospitalId: number;
  scheduledAt: string;
  shiftCode: string;
  service: DispatchServiceSummary;
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  items: DispatchDoctor[];
  excludedDoctors: DispatchDoctor[];
}

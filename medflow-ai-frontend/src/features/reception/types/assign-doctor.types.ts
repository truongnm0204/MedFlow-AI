import type { ServicePriceSource } from '@/shared/types/service-price.types';

export type WorkloadLevel = 'LOW' | 'MEDIUM' | 'HIGH';

/** BE `DoctorPriceChangeSources`: HOSPITAL là bệnh viện điều phối, PATIENT là bệnh nhân yêu cầu. */
export type DoctorChangeSource = 'HOSPITAL' | 'PATIENT';

export interface DoctorWorkloadItem {
  id: string;
  fullName: string;
  department: string;
  roomName: string;
  roomLocation: string;
  waitingCount: number;
  currentTicket: string;
  estimatedWait: string | null;
  workloadLevel: WorkloadLevel;
}

export interface AssignDoctorPayload {
  visitId: string;
  doctorId: string;
  roomName: string;
  changeSource: DoctorChangeSource;
  reason?: string;
}

/** Response 200 `PUT /reception/visits/{idOrCode}/doctor`. */
export interface AssignDoctorResult {
  visitId: number | null;
  visitCode: string;
  visitStatus: string | null;
  previousDoctorId: number | null;
  previousDoctorName: string | null;
  assignedDoctorId: number | null;
  assignedDoctorName: string;
  roomName: string;
  confirmedPriceAmount: number | null;
  priceSource: ServicePriceSource | null;
  /** Additive BE 8199d62b: RESERVED khi chưa thu phí khám, WAITING khi đã thu. */
  queueStatus: string | null;
  queueNumber: number | null;
  isExaminationFeePaid: boolean | null;
  examinationFeeReason: string | null;
}

export interface VisitPatientSummary {
  visitId: string;
  fullName: string;
  gender: string;
  age: number;
  patientCode: string;
  cccdVerified: boolean;
  serviceName: string;
  serviceCode: string;
  serviceId: number | null;
  price: number;
}

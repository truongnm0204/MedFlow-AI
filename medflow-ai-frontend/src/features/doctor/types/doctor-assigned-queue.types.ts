import type { AssignedQueueType, VisitPriority } from './doctor.types';

export type DoctorQueueEntryStatus =
  | 'WAITING'
  | 'READY'
  | 'CALLED'
  | 'IN_PROGRESS'
  | 'RESERVED_NOT_ARRIVED'
  | 'COMPLETED'
  | 'SKIPPED'
  | 'CANCELLED';

export type DoctorQueueGroup =
  'IN_PROGRESS' | 'CALLED' | 'ELIGIBLE' | 'NOT_ELIGIBLE' | 'SKIPPED' | 'COMPLETED';

export type DoctorQueueIneligibleReason = 'NOT_ARRIVED' | 'LEFT' | 'BLOCKED' | 'AWAITING_RESULTS';

export type DoctorQueuePresenceStatus = 'PRESENT' | 'NOT_ARRIVED' | 'LEFT';

export type DoctorQueueArrivalClass = 'ON_TIME_OR_GRACE' | 'EARLY' | 'LATE' | 'WALK_IN';

export type DoctorQueueVisitType = 'SCHEDULED' | 'WALK_IN';

export type DoctorQueueGroupFilter = 'ALL' | DoctorQueueGroup;

export interface DoctorAssignedQueueEntryDto {
  id: string;
  queueNumber: number;
  ticketNo: string;
  servingOrder: number;
  visitCode: string;
  patientName: string;
  patientCode: string;
  visitType: DoctorQueueVisitType;
  servicePointId: string;
  roomCode: string;
  roomName: string;
  departmentName: string;
  doctorName: string;
  status: DoctorQueueEntryStatus;
  priority: VisitPriority;
  queueType: AssignedQueueType;
  presenceStatus: DoctorQueuePresenceStatus;
  /**
   * BE additive (develop 28a7ad80): bệnh nhân đã xác nhận có mặt hay chưa
   * (`presence_confirmed_at != null`). Field vắng/sai kiểu -> `null`, không mặc định false.
   */
  presenceConfirmed?: boolean | null;
  arrivalClass: DoctorQueueArrivalClass;
  scheduledAt: string | null;
  checkedInAt: string;
  calledAt: string | null;
  startedAt: string | null;
  blockedReason: string | null;
  isEligible: boolean;
  isAppointmentProtected: boolean;
  isBackfilled: boolean;
  backfillReason: string | null;
  queueGroup: DoctorQueueGroup;
  ineligibleReason: DoctorQueueIneligibleReason | null;
  canSafeBackfill?: boolean;
  holdReason?: string | null;
  backfillUpdatedAt?: string | null;
  // Contract A4 đã chốt: `date` là ngày của dòng (yyyy-MM-dd).
  date?: string;
  // Fallback tối thiểu cho dữ liệu cũ.
  queueDate?: string | null;
  /**
   * BE additive: lượt khám đã có charge khám được thanh toán chưa.
   * Chưa có charge khám -> `false`. Field vắng/sai kiểu (BE chưa merge) -> `null`, KHÔNG mặc định false.
   */
  isExaminationFeePaid?: boolean | null;
  /** Tổng tiền còn nợ của lượt khám (nếu backend trả) — chỉ dùng làm fallback khi thiếu cờ phí khám. */
  unpaidAmount?: number | null;
}

export interface DoctorAssignedQueueStatsDto {
  totalEntries: number;
  inProgressCount: number;
  calledCount: number;
  eligibleCount: number;
  notEligibleCount: number;
  skippedCount: number;
  completedCount: number;
}

export interface DoctorAssignedServicePointDto {
  servicePointId: string;
  servicePointName: string;
  roomCode: string;
  roomName: string;
  departmentName: string;
  isActive: boolean;
  currentServingTicketNo: string | null;
  nextEligibleTicketNo: string | null;
  stats: DoctorAssignedQueueStatsDto;
  entries: DoctorAssignedQueueEntryDto[];
}

export interface DoctorAssignedQueueResponseDto {
  queueDate: string;
  facilityName: string;
  shiftLabel: string;
  generatedAtUtc: string;
  doctorName: string;
  stats: DoctorAssignedQueueStatsDto;
  servicePoints: DoctorAssignedServicePointDto[];
}

export interface DoctorAssignedQueueQueryParams {
  queueDate?: string;
}

export type DoctorCallNextOutcome = 'CALLED' | 'NO_ELIGIBLE_PATIENT' | 'HOLD_FOR_SLOT';

export type DoctorCallNextSelectionReason =
  'APPOINTMENT_DUE' | 'RETURN_CONSULTATION' | 'PRIORITY' | 'SAFE_BACKFILL' | 'FIFO';

export interface DoctorCallNextRequestPayload {
  notes?: string | null;
}

export interface CallQueueEntryRequestPayload {
  note?: string | null;
}

/** Dạng đã chuẩn hóa phòng thủ từ `POST /queue-entries/{idOrCode}/call`. */
export interface CallQueueEntryResultDto {
  queueEntryId: number | null;
  status: string;
  ticketNo: string;
  calledAt: string | null;
  patient: {
    patientId: number | null;
    name: string | null;
    patientCode: string | null;
  };
  room: {
    name: string | null;
    location: string | null;
  };
  canCall: boolean | null;
  disabledReason: string | null;
}

export interface DoctorCallNextResponseDto {
  servicePointId: string;
  outcome: DoctorCallNextOutcome;
  message: string;
  selectionReason: DoctorCallNextSelectionReason | null;
  calledEntry: DoctorAssignedQueueEntryDto | null;
  previousStateVersion: number | null;
  stateVersion: number | null;
  updatedAtUtc: string;
  entries: DoctorAssignedQueueEntryDto[];
}

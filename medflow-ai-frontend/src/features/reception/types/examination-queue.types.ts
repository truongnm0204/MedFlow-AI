export type ExaminationQueueStatus =
  'WAITING' | 'READY' | 'CALLED' | 'IN_PROGRESS' | 'COMPLETED' | 'SKIPPED';

import { PRIORITY_FILTER_VALUES, PRIORITY_VALUES, type PriorityCode } from '@/shared/lib/priority';

export type ExaminationQueuePriority = PriorityCode;

export type ExaminationQueueType = 'EXAMINATION' | 'RETURN_CONSULTATION';
export type QueuePresenceStatus = 'PRESENT' | 'NOT_ARRIVED' | 'LEFT';

export type QueueArrivalClass = 'ON_TIME_OR_GRACE' | 'EARLY' | 'LATE' | 'WALK_IN';

export type ExaminationVisitType = 'SCHEDULED' | 'WALK_IN';

export type ExaminationQueueStatusFilter = 'ALL' | ExaminationQueueStatus;
export type ExaminationQueuePriorityFilter = (typeof PRIORITY_FILTER_VALUES)[number];
export type ExaminationQueueTypeFilter = 'ALL' | ExaminationQueueType;
export type ExaminationVisitTypeFilter = 'ALL' | ExaminationVisitType;
export type QueueArrivalClassFilter = 'ALL' | QueueArrivalClass;
export type EarlyArrivalBackfillActionMode = 'SAFE_BACKFILL' | 'HOLD_FOR_SLOT';
export type QueueTurnActionMode = 'MISSED_TURN' | 'RESTORE_TURN';
export type ExaminationQueueGroup =
  'IN_PROGRESS' | 'CALLED' | 'ELIGIBLE' | 'NOT_ELIGIBLE' | 'SKIPPED' | 'COMPLETED';

export type ExaminationQueueIneligibleReason =
  'NOT_ARRIVED' | 'LEFT' | 'BLOCKED' | 'AWAITING_RESULTS';

export type ReturnToDoctorActionOutcome = 'CREATED' | 'ACTIVATED' | 'UPDATED';

export type ReturnToDoctorModalMode = 'CREATE_RETURN' | 'ACTIVATE_RETURN';

export interface ExaminationQueueEntryDto {
  id: string;
  /** Ngày hàng đợi của lượt (yyyy-MM-dd), BE luôn trả cùng entry. */
  date?: string | null;
  queueNumber: number;
  ticketNo: string;
  servingOrder: number;
  visitCode: string;
  patientName: string;
  patientCode: string;
  visitType: ExaminationVisitType;
  servicePointId: string;
  roomCode: string;
  roomName: string;
  departmentName: string;
  doctorName: string;
  status: ExaminationQueueStatus;
  priority: ExaminationQueuePriority;
  queueType: ExaminationQueueType;
  presenceStatus: QueuePresenceStatus;
  /**
   * BE additive (develop 28a7ad80): đã xác nhận có mặt tại phòng hay chưa.
   * Field vắng/sai kiểu -> `null` (legacy); khi đó gate fallback theo `presenceStatus`.
   */
  presenceConfirmed?: boolean | null;
  arrivalClass: QueueArrivalClass;
  scheduledAt: string | null;
  /** Ngày hẹn của lượt (contract A4 dự kiến; DTO hiện tại chưa trả). */
  appointmentDate?: string | null;
  /** Ngày hàng đợi của lượt (contract A4 dự kiến; DTO hiện tại chưa trả). */
  queueDate?: string | null;
  /** Cờ đến muộn từ BE (contract A4 dự kiến; DTO hiện tại chưa trả). */
  isLate?: boolean;
  /** Số phút đến muộn từ BE (contract A4 dự kiến; DTO hiện tại chưa trả). */
  lateMinutes?: number | null;
  checkedInAt: string;
  calledAt: string | null;
  startedAt: string | null;
  blockedReason: string | null;
  isEligible?: boolean;
  canSafeBackfill?: boolean;
  isAppointmentProtected?: boolean;
  holdReason?: string | null;
  isBackfilled?: boolean;
  backfillReason?: string | null;
  backfillUpdatedAt?: string | null;
  queueGroup?: ExaminationQueueGroup | null;
  ineligibleReason?: ExaminationQueueIneligibleReason | null;
  /**
   * Bước hiện tại của lượt khám (backend bổ sung sau). Chỉ render khi có giá trị;
   * FE không suy diễn từ queue status khi field vắng mặt.
   */
  currentStep?: string | null;
  /** Trạng thái lượt khám tổng hợp từ backend (nếu có). */
  visitStatus?: string | null;
  /** Số khoản phí còn chưa thanh toán của lượt khám (nếu backend trả). */
  unpaidCount?: number | null;
  /** Tổng tiền còn chưa thanh toán của lượt khám (nếu backend trả). */
  unpaidAmount?: number | null;
  /** Contract fix/exam-fee-gate: false = chưa trả phí khám, chặn chuyển Chờ khám. */
  isExaminationFeePaid?: boolean | null;
  /** ISO nullable — giờ dự kiến được gọi (BE giữ chỗ, đọc defensive). */
  estimatedCallAt?: string | null;
  /**
   * ISO nullable — hết hạn giữ chỗ; đang giữ chỗ khi còn hạn.
   * Entry status CALLED trong cửa sổ ân hạn cũng trả field này (countdown từ lúc gọi).
   */
  holdExpiresAt?: string | null;
}

export interface ServicePointQueueDto {
  servicePointId: string;
  servicePointName: string;
  roomCode: string;
  roomName: string;
  departmentName: string;
  doctorName: string;
  isActive: boolean;
  currentServingTicketNo: string | null;
  nextTicketNo: string | null;
  waitingCount: number;
  inProgressCount: number;
  completedCount: number;
  skippedCount: number;
  entries: ExaminationQueueEntryDto[];
}

export interface ExaminationQueueStatsDto {
  totalEntries: number;
  waitingCount: number;
  calledOrServingCount: number;
  completedCount: number;
  skippedCount: number;
  activeServicePoints: number;
}

export interface ExaminationQueueResponseDto {
  queueDate: string;
  facilityName: string;
  shiftLabel: string;
  generatedAtUtc: string;
  stats: ExaminationQueueStatsDto;
  /** servicePoints[].entries chỉ là trang hiện tại; total/stats mô tả toàn tập đã lọc. */
  servicePoints: ServicePointQueueDto[];
  /** Các lượt đang chờ phân buồng / chưa gán servicePointId. */
  unroutedEntries?: ExaminationQueueEntryDto[] | null;
  total: number;
  page: number;
  pageSize: number;
}

export type ExaminationQueueStateFilter = 'active' | 'all';
export type ExaminationQueueSortOption = 'checkin' | 'default';

export interface ExaminationQueueQueryParams {
  /** Ngày hàng đợi (yyyy-MM-dd), mặc định hôm nay theo giờ server. */
  date?: string;
  /** Bí danh cũ của `date`; không truyền đồng thời cả hai. */
  queueDate?: string;
  page?: number;
  pageSize?: number;
  servicePointId?: string;
  status?: ExaminationQueueStatusFilter;
  priority?: ExaminationQueuePriorityFilter;
  visitType?: ExaminationVisitTypeFilter;
  queueType?: ExaminationQueueTypeFilter;
  keyword?: string;
  arrivalClass?: QueueArrivalClassFilter;
  /** Lọc khoa phòng ở server (id số). */
  departmentId?: number;
  /** Chỉ giữ lượt đang xử lý (WAITING/READY/CALLED/IN_PROGRESS). */
  activeOnly?: boolean;
  state?: ExaminationQueueStateFilter;
  /** `checkin`: sắp theo giờ check-in tăng dần; `default`: thứ tự phục vụ. */
  sort?: ExaminationQueueSortOption;
  orderBy?: ExaminationQueueSortOption;
}

export interface RoomSummaryQueryParams {
  /** Ngày hàng đợi (yyyy-MM-dd), mặc định hôm nay theo giờ server. */
  date?: string;
  /** Bí danh cũ của `date`. */
  queueDate?: string;
  departmentId?: number;
}

export interface RoomSummaryItemDto {
  servicePointId: string;
  roomId: number | null;
  roomCode: string;
  roomName: string;
  departmentName: string;
  doctorName: string;
  isActive: boolean;
  status: string;
  currentPatientName: string | null;
  currentTicketNo: string | null;
  nextPatientName: string | null;
  nextTicketNo: string | null;
  waitingCount: number;
  inProgressCount: number;
  completedCount: number;
  skippedCount: number;
}

export interface RoomSummaryResponseDto {
  queueDate: string;
  generatedAtUtc: string;
  totalRooms: number;
  activeRooms: number;
  suspendedRooms: number;
  waitingCount: number;
  inProgressCount: number;
  completedCount: number;
  rooms: RoomSummaryItemDto[];
}

export interface ProtectedAppointmentSummaryDto {
  id: string;
  ticketNo: string;
  visitCode: string;
  patientName: string;
  patientCode: string;
  scheduledAt: string | null;
  status: ExaminationQueueStatus;
}

export interface SafeBackfillEvaluation {
  isEligibleCandidate: boolean;
  canSafeBackfill: boolean;
  appointmentProtectionBlocked: boolean;
  hasIdleRoomGap: boolean;
  earlyLeadMinutes: number | null;
  protectedAppointments: ProtectedAppointmentSummaryDto[];
  statusReason: string;
  recommendedAction: EarlyArrivalBackfillActionMode;
}

export interface EarlyArrivalBackfillRequestPayload {
  servicePointId: string;
  actionMode: EarlyArrivalBackfillActionMode;
  arrivalClass: QueueArrivalClass;
  reason: string;
  notes?: string | null;
  acknowledgeAppointmentProtection: boolean;
}

export interface EarlyArrivalBackfillResponseDto {
  queueEntryId: string;
  ticketNo: string;
  queueNumber: number;
  visitCode: string;
  patientCode: string;
  patientName: string;
  servicePointId: string;
  roomCode: string;
  roomName: string;
  previousStatus: ExaminationQueueStatus;
  currentStatus: ExaminationQueueStatus;
  arrivalClass: QueueArrivalClass;
  servingOrder: number;
  isBackfilled: boolean;
  appointmentProtected: boolean;
  blockedReason: string | null;
  reason: string;
  notes: string | null;
  updatedAtUtc: string;
  updatedEntry: ExaminationQueueEntryDto;
}

export interface EarlyArrivalBackfillTarget {
  entry: ExaminationQueueEntryDto;
  servicePoint: ServicePointQueueDto;
}

export interface MarkMissedTurnRequestPayload {
  servicePointId: string;
  reason: string;
  notes?: string | null;
  expectedStateVersion?: number | null;
}

export interface RestoreQueueTurnRequestPayload {
  servicePointId: string;
  confirmPresent: boolean;
  reason: string;
  notes?: string | null;
  expectedStateVersion?: number | null;
}

export interface QueueTurnActionResponseDto {
  queueEntryId: string;
  ticketNo: string;
  queueNumber: number;
  visitCode: string;
  patientCode: string;
  patientName: string;
  servicePointId: string;
  action: QueueTurnActionMode;
  previousStatus: ExaminationQueueStatus;
  currentStatus: ExaminationQueueStatus;
  presenceStatus: QueuePresenceStatus;
  arrivalClass: QueueArrivalClass;
  previousServingOrder: number;
  servingOrder: number;
  isAppointmentProtected: boolean;
  blockedReason: string | null;
  reason: string;
  notes: string | null;
  previousStateVersion: number;
  stateVersion: number;
  updatedAtUtc: string;
  updatedEntry: ExaminationQueueEntryDto;
}

export interface LateArrivalMissedTurnTarget {
  entry: ExaminationQueueEntryDto;
  servicePoint: ServicePointQueueDto;
  mode: QueueTurnActionMode;
}

export const EXAMINATION_QUEUE_STATUS_VALUES = [
  'WAITING',
  'READY',
  'CALLED',
  'IN_PROGRESS',
  'COMPLETED',
  'SKIPPED',
] as const;

export const EXAMINATION_QUEUE_PRIORITY_VALUES = PRIORITY_VALUES;

export const QUEUE_PRESENCE_STATUS_VALUES = ['PRESENT', 'NOT_ARRIVED', 'LEFT'] as const;

export interface UpdateExaminationQueueStatusPayload {
  targetStatus: ExaminationQueueStatus;
  presenceStatus: QueuePresenceStatus;
  reason: string | null;
}

export interface UpdateExaminationQueueStatusResponseDto {
  entry: ExaminationQueueEntryDto;
  previousStatus: ExaminationQueueStatus;
  updatedAtUtc: string;
}

export type CallNextOutcome = 'CALLED' | 'NO_ELIGIBLE_PATIENT' | 'HOLD_FOR_SLOT';

export type CallNextSelectionReason =
  'APPOINTMENT_DUE' | 'RETURN_CONSULTATION' | 'PRIORITY' | 'SAFE_BACKFILL' | 'FIFO';

export interface CallNextPatientRequestPayload {
  notes?: string | null;
}

export interface CallNextPatientResponseDto {
  servicePointId: string;
  outcome: CallNextOutcome;
  message: string;
  selectionReason: CallNextSelectionReason | null;
  calledEntry: ExaminationQueueEntryDto | null;
  previousStateVersion: number | null;
  stateVersion: number | null;
  updatedAtUtc: string;
  entries: ExaminationQueueEntryDto[];
}

export interface CreateReturnToDoctorQueueEntryRequestPayload {
  servicePointId?: string | null;
  confirmPresent: boolean;
  diagnosticResultsReady?: boolean | null;
  reason: string;
  notes?: string | null;
  expectedStateVersion?: number | null;
}

export interface CreateReturnToDoctorQueueEntryResponseDto {
  queueEntryId: string;
  ticketNo: string;
  queueNumber: number;
  visitId: number;
  visitCode: string;
  patientCode: string;
  patientName: string;
  servicePointId: string;
  roomCode: string;
  roomName: string;
  actionOutcome: ReturnToDoctorActionOutcome;
  previousQueueEntryId: string | null;
  previousStatus: ExaminationQueueStatus | null;
  currentStatus: ExaminationQueueStatus;
  queueType: ExaminationQueueType;
  priority: ExaminationQueuePriority;
  presenceStatus: QueuePresenceStatus;
  arrivalClass: QueueArrivalClass;
  finalResultRequired: boolean;
  allDiagnosticResultsReady: boolean;
  openDiagnosticCount: number;
  isEligible: boolean;
  queueGroup: ExaminationQueueGroup;
  ineligibleReason: ExaminationQueueIneligibleReason | null;
  canSafeBackfill: boolean;
  isAppointmentProtected: boolean;
  holdReason: string | null;
  previousServingOrder: number | null;
  servingOrder: number;
  reason: string;
  notes: string | null;
  previousStateVersion: number | null;
  stateVersion: number;
  updatedAtUtc: string;
  updatedEntry: ExaminationQueueEntryDto;
}

export interface ReturnToDoctorQueueTarget {
  entry: ExaminationQueueEntryDto;
  servicePoint: ServicePointQueueDto;
  mode: ReturnToDoctorModalMode;
}

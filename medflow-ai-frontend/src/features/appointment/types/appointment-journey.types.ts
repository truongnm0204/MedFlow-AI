/**
 * Journey của lượt khám gắn với lịch hẹn (cổng bệnh nhân).
 *
 * Contract CHỐT: `GET /appointments/{id}` và danh sách lịch hẹn trả `journey`
 * (null khi chưa có visit). FE chỉ render khối journey khi field này tồn tại.
 */
export type AppointmentJourneyStep =
  | 'WAITING_CONSULTATION'
  | 'IN_CONSULTATION'
  | 'CLS_PAYMENT_PENDING'
  | 'CLS_IN_PROGRESS'
  | 'AWAITING_RESULTS'
  | 'RETURN_CONSULTATION'
  | 'PRESCRIPTION_PAYMENT_PENDING'
  | 'PHARMACY'
  | 'COMPLETED'
  | 'CANCELLED'
  | 'NO_SHOW';

export interface AppointmentJourneyNextActionDto {
  instruction: string;
  destinationType?: string | null;
  destinationName?: string | null;
  roomCode?: string | null;
  roomLocation?: string | null;
}

export interface AppointmentJourneyPendingDiagnosticDto {
  orderId?: number | null;
  orderCode?: string | null;
  serviceId?: number | null;
  serviceCode?: string | null;
  serviceName?: string | null;
  roomCode?: string | null;
  roomName?: string | null;
  roomLocation?: string | null;
  orderStatus?: string | null;
  paymentStatus?: string | null;
  paymentStatusLabel?: string | null;
  amount?: number | null;
  hasQr?: boolean | null;
}

/** Chỉ định CLS đã thực hiện nhưng kết quả chưa chốt — dùng để chặn quay lại bác sĩ. */
export interface AppointmentJourneyPendingResultDto {
  orderId?: number | null;
  orderCode?: string | null;
  serviceName?: string | null;
  resultStatus?: string | null;
  isFinalized?: boolean | null;
}

/** Lượt quay lại phòng bác sĩ đã được lễ tân tạo trong hàng đợi. */
export interface AppointmentJourneyReturnQueueDto {
  queueEntryId?: number | null;
  ticketNo?: string | null;
  status?: string | null;
  roomName?: string | null;
  roomLocation?: string | null;
}

export type AppointmentJourneyPharmacyQueueState =
  'WAITING_PAYMENT' | 'PREPARING' | 'READY' | 'DISPENSED' | 'NOT_COLLECTED';

/** Hàng đợi nhà thuốc của lượt khám — ADDITIVE, null khi đơn chưa vào nhà thuốc. */
export interface AppointmentJourneyPharmacyQueueDto {
  state: AppointmentJourneyPharmacyQueueState | (string & {});
  /** null khi WAITING_PAYMENT (chưa thanh toán nên chưa cấp số). */
  ticketNo?: string | null;
  queueStatus?: string | null;
  servicePointName?: string | null;
  roomLocation?: string | null;
  readyAt?: string | null;
  dispensedAt?: string | null;
}

export interface AppointmentJourneyDto {
  visitCode: string;
  visitStatus: string;
  currentStep: AppointmentJourneyStep | (string & {});
  nextAction?: AppointmentJourneyNextActionDto | null;
  pendingDiagnostics?: AppointmentJourneyPendingDiagnosticDto[] | null;
  /** ADDITIVE: BE trả thêm khi có chỉ định chưa chốt kết quả. */
  pendingResults?: AppointmentJourneyPendingResultDto[] | null;
  /** ADDITIVE: chỉ khác null khi lễ tân đã tạo lượt quay lại. */
  returnQueue?: AppointmentJourneyReturnQueueDto | null;
  /** ADDITIVE: thiếu field này thì UI giữ nguyên nextAction cũ. */
  pharmacyQueue?: AppointmentJourneyPharmacyQueueDto | null;
}

/**
 * Journey của lượt khám gắn với lịch hẹn (cổng bệnh nhân).
 *
 * Contract CHỐT: `GET /appointments/{id}` và danh sách lịch hẹn trả `journey`
 * (null khi chưa có visit). FE chỉ render khối journey khi field này tồn tại.
 */
export type AppointmentJourneyStep =
  | 'EXAM_PAYMENT_PENDING'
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
  /** ADDITIVE: null = BE chưa xác nhận yêu cầu nhịn ăn, không suy diễn. */
  requiresFasting?: boolean | null;
  /** ADDITIVE: tổng tiền của chỉ định; chỉ dùng khi > 0. */
  totalAmount?: number | null;
  /** ADDITIVE: đường dẫn phiếu chỉ định do BE cấp. */
  slipUrl?: string | null;
}

/** Chỉ định CLS đã thực hiện nhưng kết quả chưa chốt — dùng để chặn quay lại bác sĩ. */
export interface AppointmentJourneyPendingResultDto {
  orderId?: number | null;
  orderCode?: string | null;
  serviceName?: string | null;
  resultStatus?: string | null;
  isFinalized?: boolean | null;
  /** ADDITIVE: phòng thực hiện chỉ định. */
  roomName?: string | null;
  roomLocation?: string | null;
  /** ADDITIVE: ISO thời điểm dự kiến có kết quả; null = chưa xác định. */
  expectedAt?: string | null;
}

/** Vị trí hàng đợi hiện tại của bệnh nhân — nguồn STT/số người chờ hợp lệ duy nhất từ BE. */
export interface AppointmentJourneyQueuePositionDto {
  ticketNo: string | null;
  status: string;
  roomName: string | null;
  roomLocation: string | null;
  waitingAhead: number | null;
  servicePointId: number | null;
}

/** Lịch tái khám bác sĩ hẹn — ADDITIVE, null khi chưa có. */
export interface AppointmentJourneyFollowUpDto {
  /** Định dạng YYYY-MM-DD. */
  date: string;
  doctorName: string | null;
  bookingUrl: string | null;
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
  /** ADDITIVE: vị trí hàng đợi hiện tại; null = BE chưa cấp. */
  queuePosition?: AppointmentJourneyQueuePositionDto | null;
  /** ADDITIVE: lịch tái khám do bác sĩ hẹn. */
  followUp?: AppointmentJourneyFollowUpDto | null;
  /** ADDITIVE: id hồ sơ bệnh án EMR gắn lượt khám; null = chưa có. */
  medicalRecordId?: number | null;
}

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
  | 'NO_SHOW'
  // Vé hàng đợi đã bị đóng (job đóng ngày) — bệnh nhân cần xếp lại lượt khi quay lại.
  | 'NEED_REQUEUE_EXAM'
  | 'NEED_REQUEUE_CLS'
  | 'NEED_DOCTOR_REVIEW';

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
  /** ADDITIVE: lượt hàng đợi CLS đã xếp cho chỉ định; null = chưa xếp hàng. */
  queueEntryId?: number | null;
  /** STT thật từ hàng đợi; null = chưa có số, không suy từ orderId/sequenceNo. */
  ticketNo?: string | null;
  /** Trạng thái hàng đợi CLS (WAITING/READY/CALLED/…); mã lạ thì UI ẩn. */
  queueStatus?: string | null;
  /** ADDITIVE machine-state: true = vé đã đóng — KHÔNG hiển thị số/phòng như còn hiệu lực. */
  isClosed?: boolean | null;
  /** ADDITIVE: ngày của vé (yyyy-MM-dd). */
  queueDate?: string | null;
  /** ADDITIVE: vé thuộc hôm nay không. */
  isToday?: boolean | null;
  /** ADDITIVE: lý do đóng vé (DAY_CLOSE/CANCELLED/COMPLETED). */
  closedReason?: string | null;
  /** ADDITIVE machine-state theo hiện diện của bệnh nhân (fallback khi isClosed thiếu). */
  presenceStatus?: string | null;
  /** Số người còn đứng trước; null/0 = không hiển thị dòng chờ. */
  waitingAhead?: number | null;
  /** Điểm dịch vụ CLS đang phục vụ chỉ định; null = chưa gán. */
  servicePointId?: number | null;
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
  /**
   * ADDITIVE: true = lễ tân/điều dưỡng đã xác nhận bệnh nhân có mặt tại phòng.
   * null/thiếu = payload cũ, không suy diễn trạng thái.
   */
  presenceConfirmed?: boolean | null;
}

export type AppointmentJourneyPharmacyQueueState =
  'WAITING_PAYMENT' | 'PREPARING' | 'READY' | 'DISPENSED' | 'NOT_COLLECTED';

/** Hàng đợi nhà thuốc của lượt khám — ADDITIVE, null khi đơn chưa vào nhà thuốc. */
export interface AppointmentJourneyPharmacyQueueDto {
  state: AppointmentJourneyPharmacyQueueState | (string & {});
  /** null khi WAITING_PAYMENT (chưa thanh toán nên chưa cấp số). */
  ticketNo?: string | null;
  queueStatus?: string | null;
  /** ADDITIVE machine-state: true = vé đã đóng — KHÔNG hiển thị số/phòng như còn hiệu lực. */
  isClosed?: boolean | null;
  /** ADDITIVE: ngày của vé (yyyy-MM-dd). */
  queueDate?: string | null;
  /** ADDITIVE: vé thuộc hôm nay không. */
  isToday?: boolean | null;
  /** ADDITIVE: lý do đóng vé (DAY_CLOSE/CANCELLED/COMPLETED). */
  closedReason?: string | null;
  /** ADDITIVE: BE báo cần lấy số mới tại nhà thuốc. */
  needsNewTicket?: boolean | null;
  /** ADDITIVE machine-state theo hiện diện của bệnh nhân (fallback khi isClosed thiếu). */
  presenceStatus?: string | null;
  servicePointName?: string | null;
  roomLocation?: string | null;
  readyAt?: string | null;
  dispensedAt?: string | null;
}

/** Giai đoạn cần thu tiền hiện tại; null = BE không gắn giai đoạn (hiển thị viện phí chung). */
export type AppointmentJourneyPaymentStage = 'EXAM' | 'CLS' | 'MEDICINE';

/** Một khoản phí trong khối payment của journey (BE đã tính outstandingAmount). */
export interface AppointmentJourneyPaymentChargeDto {
  chargeId: number;
  chargeType: string;
  serviceName: string | null;
  amount: number;
  paidAmount: number;
  outstandingAmount: number;
  status: string;
  canPayByQr: boolean;
}

/**
 * Khối thanh toán của journey. BE trả null khi không còn gì phải trả.
 * FE chỉ đọc các tổng do BE tính, không tự cộng lại từ charges.
 */
export interface AppointmentJourneyPaymentDto {
  stage: AppointmentJourneyPaymentStage | null;
  charges: AppointmentJourneyPaymentChargeDto[];
  totalAmount: number;
  paidAmount: number;
  outstandingAmount: number;
  qrAvailable: boolean;
  /** Ví dụ `/api/v1/visits/{visitCode}/payments/qr` — chỉ để tham chiếu, FE dùng API hiện có. */
  qrEndpoint: string;
  /** Lý do không thanh toán QR được; null khi qrAvailable hoặc BE không giải thích. */
  reason: string | null;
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
  /** ADDITIVE: khối thanh toán BE tính sẵn; null/thiếu = không còn gì phải trả. */
  payment?: AppointmentJourneyPaymentDto | null;
}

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

export interface AppointmentJourneyDto {
  visitCode: string;
  visitStatus: string;
  currentStep: AppointmentJourneyStep | (string & {});
  nextAction?: AppointmentJourneyNextActionDto | null;
  pendingDiagnostics?: AppointmentJourneyPendingDiagnosticDto[] | null;
}

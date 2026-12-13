import type {
  AppointmentJourneyDto,
  AppointmentJourneyFollowUpDto,
  AppointmentJourneyPaymentChargeDto,
  AppointmentJourneyPaymentDto,
  AppointmentJourneyPaymentStage,
  AppointmentJourneyPendingDiagnosticDto,
  AppointmentJourneyPendingResultDto,
  AppointmentJourneyPharmacyQueueDto,
  AppointmentJourneyPharmacyQueueState,
  AppointmentJourneyQueuePositionDto,
  AppointmentJourneyReturnQueueDto,
} from '../types/appointment-journey.types';

const PAYMENT_STAGES: AppointmentJourneyPaymentStage[] = ['EXAM', 'CLS', 'MEDICINE'];

const PHARMACY_QUEUE_STATES: AppointmentJourneyPharmacyQueueState[] = [
  'WAITING_PAYMENT',
  'PREPARING',
  'READY',
  'DISPENSED',
  'NOT_COLLECTED',
];

/** Ngày ISO thuần (YYYY-MM-DD) — đúng contract followUp.date, không nhận giờ/timezone. */
const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** 4 call site cần cùng quy tắc trim + rỗng→null. */
function stringOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function numberOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function booleanOrNull(value: unknown): boolean | null {
  return typeof value === 'boolean' ? value : null;
}

/** ID/số đếm hàng đợi: chỉ nhận số nguyên không âm; sai kiểu/âm/lẻ -> null. */
function nonNegativeIntegerOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null;
}

function normalizePendingDiagnostic(value: unknown): AppointmentJourneyPendingDiagnosticDto | null {
  if (!value || typeof value !== 'object') return null;
  const record = value as Record<string, unknown>;
  return {
    orderId: numberOrNull(record.orderId),
    orderCode: stringOrNull(record.orderCode),
    serviceId: numberOrNull(record.serviceId),
    serviceCode: stringOrNull(record.serviceCode),
    serviceName: stringOrNull(record.serviceName),
    roomCode: stringOrNull(record.roomCode),
    roomName: stringOrNull(record.roomName),
    roomLocation: stringOrNull(record.roomLocation),
    orderStatus: stringOrNull(record.orderStatus),
    paymentStatus: stringOrNull(record.paymentStatus),
    paymentStatusLabel: stringOrNull(record.paymentStatusLabel),
    amount: numberOrNull(record.amount),
    hasQr: booleanOrNull(record.hasQr),
    requiresFasting: booleanOrNull(record.requiresFasting),
    totalAmount: numberOrNull(record.totalAmount),
    slipUrl: stringOrNull(record.slipUrl),
    queueEntryId: nonNegativeIntegerOrNull(record.queueEntryId),
    ticketNo: stringOrNull(record.ticketNo),
    queueStatus: stringOrNull(record.queueStatus),
    isClosed: booleanOrNull(record.isClosed),
    queueDate: stringOrNull(record.queueDate),
    isToday: booleanOrNull(record.isToday),
    closedReason: stringOrNull(record.closedReason),
    presenceStatus: stringOrNull(record.presenceStatus),
    waitingAhead: nonNegativeIntegerOrNull(record.waitingAhead),
    servicePointId: nonNegativeIntegerOrNull(record.servicePointId),
  };
}

function normalizePendingResult(value: unknown): AppointmentJourneyPendingResultDto | null {
  if (!value || typeof value !== 'object') return null;
  const record = value as Record<string, unknown>;
  return {
    orderId: numberOrNull(record.orderId),
    orderCode: stringOrNull(record.orderCode),
    serviceName: stringOrNull(record.serviceName),
    resultStatus: stringOrNull(record.resultStatus),
    isFinalized: record.isFinalized === true,
    roomName: stringOrNull(record.roomName),
    roomLocation: stringOrNull(record.roomLocation),
    expectedAt: stringOrNull(record.expectedAt),
  };
}

function normalizePharmacyQueue(value: unknown): AppointmentJourneyPharmacyQueueDto | null {
  if (!value || typeof value !== 'object') return null;
  const record = value as Record<string, unknown>;
  const rawState = stringOrNull(record.state)?.toUpperCase();
  if (
    !rawState ||
    !PHARMACY_QUEUE_STATES.includes(rawState as AppointmentJourneyPharmacyQueueState)
  ) {
    return null;
  }
  return {
    state: rawState as AppointmentJourneyPharmacyQueueState,
    ticketNo: stringOrNull(record.ticketNo),
    queueStatus: stringOrNull(record.queueStatus),
    isClosed: booleanOrNull(record.isClosed),
    queueDate: stringOrNull(record.queueDate),
    isToday: booleanOrNull(record.isToday),
    closedReason: stringOrNull(record.closedReason),
    needsNewTicket: booleanOrNull(record.needsNewTicket),
    presenceStatus: stringOrNull(record.presenceStatus),
    servicePointName: stringOrNull(record.servicePointName),
    roomLocation: stringOrNull(record.roomLocation),
    readyAt: stringOrNull(record.readyAt),
    dispensedAt: stringOrNull(record.dispensedAt),
  };
}

function normalizeReturnQueue(value: unknown): AppointmentJourneyReturnQueueDto | null {
  if (!value || typeof value !== 'object') return null;
  const record = value as Record<string, unknown>;
  return {
    queueEntryId: numberOrNull(record.queueEntryId),
    ticketNo: stringOrNull(record.ticketNo),
    status: stringOrNull(record.status),
    roomName: stringOrNull(record.roomName),
    roomLocation: stringOrNull(record.roomLocation),
    presenceConfirmed: booleanOrNull(record.presenceConfirmed),
  };
}

function normalizeQueuePosition(value: unknown): AppointmentJourneyQueuePositionDto | null {
  if (!value || typeof value !== 'object') return null;
  const record = value as Record<string, unknown>;
  return {
    ticketNo: stringOrNull(record.ticketNo),
    status: stringOrNull(record.status) ?? '',
    roomName: stringOrNull(record.roomName),
    roomLocation: stringOrNull(record.roomLocation),
    waitingAhead: numberOrNull(record.waitingAhead),
    servicePointId: numberOrNull(record.servicePointId),
  };
}

function normalizeFollowUp(value: unknown): AppointmentJourneyFollowUpDto | null {
  if (!value || typeof value !== 'object') return null;
  const record = value as Record<string, unknown>;
  const date = stringOrNull(record.date);
  if (!date || !ISO_DATE_PATTERN.test(date)) return null;
  return {
    date,
    doctorName: stringOrNull(record.doctorName),
    bookingUrl: stringOrNull(record.bookingUrl),
  };
}

function normalizePaymentCharge(value: unknown): AppointmentJourneyPaymentChargeDto | null {
  if (!value || typeof value !== 'object') return null;
  const record = value as Record<string, unknown>;
  const chargeId = numberOrNull(record.chargeId);
  const chargeType = stringOrNull(record.chargeType);
  // Khoản phí không có id/loại thì bỏ: không thể đối chiếu hay gửi thanh toán.
  if (chargeId === null || !chargeType) return null;
  return {
    chargeId,
    chargeType,
    serviceName: stringOrNull(record.serviceName),
    amount: numberOrNull(record.amount) ?? 0,
    paidAmount: numberOrNull(record.paidAmount) ?? 0,
    outstandingAmount: numberOrNull(record.outstandingAmount) ?? 0,
    status: stringOrNull(record.status) ?? '',
    canPayByQr: record.canPayByQr === true,
  };
}

function normalizePayment(value: unknown): AppointmentJourneyPaymentDto | null {
  if (!value || typeof value !== 'object') return null;
  const record = value as Record<string, unknown>;
  const rawStage = stringOrNull(record.stage)?.toUpperCase();
  // stage lạ -> null: vẫn render khối nhưng dùng nhãn "viện phí" chung.
  const stage =
    rawStage && PAYMENT_STAGES.includes(rawStage as AppointmentJourneyPaymentStage)
      ? (rawStage as AppointmentJourneyPaymentStage)
      : null;
  const charges = Array.isArray(record.charges)
    ? record.charges
        .map(normalizePaymentCharge)
        .filter((item): item is AppointmentJourneyPaymentChargeDto => item !== null)
    : [];
  return {
    stage,
    charges,
    totalAmount: numberOrNull(record.totalAmount) ?? 0,
    paidAmount: numberOrNull(record.paidAmount) ?? 0,
    outstandingAmount: numberOrNull(record.outstandingAmount) ?? 0,
    qrAvailable: record.qrAvailable === true,
    qrEndpoint: stringOrNull(record.qrEndpoint) ?? '',
    reason: stringOrNull(record.reason),
  };
}

/**
 * Chuẩn hoá ADDITIVE payload journey: chấp nhận field thiếu/null và bỏ phần tử rác.
 * Không suy diễn dữ liệu mới — chỉ đọc đúng camelCase BE trả về.
 */
export function normalizeAppointmentJourney(journey: AppointmentJourneyDto): AppointmentJourneyDto {
  const pendingDiagnostics = Array.isArray(journey.pendingDiagnostics)
    ? journey.pendingDiagnostics
        .map(normalizePendingDiagnostic)
        .filter((item): item is AppointmentJourneyPendingDiagnosticDto => item !== null)
    : null;

  const pendingResults = Array.isArray(journey.pendingResults)
    ? journey.pendingResults
        .map(normalizePendingResult)
        .filter((item): item is AppointmentJourneyPendingResultDto => item !== null)
    : null;

  return {
    ...journey,
    pendingDiagnostics,
    pendingResults,
    returnQueue: normalizeReturnQueue(journey.returnQueue),
    pharmacyQueue: normalizePharmacyQueue(journey.pharmacyQueue),
    queuePosition: normalizeQueuePosition(journey.queuePosition),
    followUp: normalizeFollowUp(journey.followUp),
    medicalRecordId: numberOrNull(journey.medicalRecordId),
    payment: normalizePayment(journey.payment),
  };
}

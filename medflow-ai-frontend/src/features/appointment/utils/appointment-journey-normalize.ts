import type {
  AppointmentJourneyDto,
  AppointmentJourneyFollowUpDto,
  AppointmentJourneyPendingDiagnosticDto,
  AppointmentJourneyPendingResultDto,
  AppointmentJourneyPharmacyQueueDto,
  AppointmentJourneyPharmacyQueueState,
  AppointmentJourneyQueuePositionDto,
  AppointmentJourneyReturnQueueDto,
} from '../types/appointment-journey.types';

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
  };
}

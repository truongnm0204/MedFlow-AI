import type {
  AppointmentJourneyDto,
  AppointmentJourneyPendingResultDto,
  AppointmentJourneyReturnQueueDto,
} from '../types/appointment-journey.types';

/** 4 call site cần cùng quy tắc trim + rỗng→null. */
function stringOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function normalizePendingResult(value: unknown): AppointmentJourneyPendingResultDto | null {
  if (!value || typeof value !== 'object') return null;
  const record = value as Record<string, unknown>;
  return {
    orderId:
      typeof record.orderId === 'number' && Number.isFinite(record.orderId) ? record.orderId : null,
    orderCode: stringOrNull(record.orderCode),
    serviceName: stringOrNull(record.serviceName),
    resultStatus: stringOrNull(record.resultStatus),
    isFinalized: record.isFinalized === true,
  };
}

function normalizeReturnQueue(value: unknown): AppointmentJourneyReturnQueueDto | null {
  if (!value || typeof value !== 'object') return null;
  const record = value as Record<string, unknown>;
  return {
    queueEntryId:
      typeof record.queueEntryId === 'number' && Number.isFinite(record.queueEntryId)
        ? record.queueEntryId
        : null,
    ticketNo: stringOrNull(record.ticketNo),
    status: stringOrNull(record.status),
    roomName: stringOrNull(record.roomName),
    roomLocation: stringOrNull(record.roomLocation),
  };
}

/**
 * Chuẩn hoá ADDITIVE payload journey: chấp nhận field thiếu/null và bỏ phần tử rác.
 * Không suy diễn dữ liệu mới — chỉ đọc đúng camelCase BE trả về.
 */
export function normalizeAppointmentJourney(journey: AppointmentJourneyDto): AppointmentJourneyDto {
  const pendingResults = Array.isArray(journey.pendingResults)
    ? journey.pendingResults
        .map(normalizePendingResult)
        .filter((item): item is AppointmentJourneyPendingResultDto => item !== null)
    : null;

  return {
    ...journey,
    pendingResults,
    returnQueue: normalizeReturnQueue(journey.returnQueue),
  };
}

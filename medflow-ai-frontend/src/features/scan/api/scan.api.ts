import { apiClient } from '@/shared/lib/axios';

import type {
  ScanResolveResponse,
  ScanResolveState,
  ScanResolveTarget,
  ScanTargetType,
} from '../types/scan.types';

// Tầng API quét mã phiếu (QR). Base canonical: `/scan` (apiClient đã gắn sẵn /api/v1).

function toText(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function toNullableText(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

/** DTO số (long?) có thể serialize thành number hoặc chuỗi số tuỳ pipeline. */
function toNullableNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function normalizeState(value: unknown): ScanResolveState {
  const raw = toText(value).trim().toUpperCase();
  if (raw === 'ACTIVE' || raw === 'PROCESSED' || raw === 'EXPIRED' || raw === 'REVOKED') {
    return raw;
  }
  return 'UNKNOWN';
}

function normalizeTargetType(value: unknown): ScanTargetType {
  const raw = toText(value).trim().toUpperCase();
  if (
    raw === 'RETURN_SCHEDULE' ||
    raw === 'APPOINTMENT' ||
    raw === 'VISIT' ||
    raw === 'DIAGNOSTIC_ORDER'
  ) {
    return raw;
  }
  return 'UNKNOWN';
}

function toActions(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.trim().toUpperCase())
    .filter((item) => item.length > 0);
}

function mapTarget(raw: unknown): ScanResolveTarget | null {
  if (!raw || typeof raw !== 'object') return null;
  const source = raw as Record<string, unknown>;
  return {
    patientCode: toNullableText(source.patientCode),
    patientName: toNullableText(source.patientName),
    status: toNullableText(source.status),
    statusLabel: toNullableText(source.statusLabel),
    scheduleCode: toNullableText(source.scheduleCode),
    visitCode: toNullableText(source.visitCode),
    scheduledReturnAt: toNullableText(source.scheduledReturnAt),
    expectedResultAt: toNullableText(source.expectedResultAt),
    appointmentId: toNullableNumber(source.appointmentId),
    appointmentCode: toNullableText(source.appointmentCode),
    scheduledAt: toNullableText(source.scheduledAt),
    scheduledTimeRange: toNullableText(source.scheduledTimeRange),
    serviceName: toNullableText(source.serviceName),
    roomName: toNullableText(source.roomName),
    presenceState: toNullableText(source.presenceState),
    assignedDoctorDisplay: toNullableText(source.assignedDoctorDisplay),
    diagnosticOrderId: toNullableNumber(source.diagnosticOrderId),
    orderCode: toNullableText(source.orderCode),
    servicePointName: toNullableText(source.servicePointName),
    queueTicketNo: toNullableText(source.queueTicketNo),
  };
}

/** Ánh xạ phòng thủ response resolve: shape lệch vẫn không làm sập modal quét. */
export function mapScanResolveResponse(raw: unknown): ScanResolveResponse {
  const source = (raw ?? {}) as Record<string, unknown>;
  return {
    type: normalizeTargetType(source.type),
    code: toText(source.code).trim().toUpperCase(),
    state: normalizeState(source.state),
    stateMessage: toNullableText(source.stateMessage),
    target: mapTarget(source.target),
    allowedActions: toActions(source.allowedActions),
  };
}

/** Tra cứu mã phiếu (`GET /scan/resolve?code=`). Lỗi 400/401/403/404/429 là ProblemDetails. */
export async function fetchScanResolve(
  code: string,
  signal?: AbortSignal,
): Promise<ScanResolveResponse> {
  const { data } = await apiClient.get('/scan/resolve', {
    params: { code: code.trim() },
    signal,
  });
  return mapScanResolveResponse(data);
}

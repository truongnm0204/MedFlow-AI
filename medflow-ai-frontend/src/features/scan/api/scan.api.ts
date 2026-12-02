import { apiClient } from '@/shared/lib/axios';

import type { ScanResolveResponse, ScanResolveTarget } from '../types/scan.types';
import {
  normalizeState,
  normalizeTargetType,
  toActions,
  toNullableText,
  toText,
} from './scan-normalizers';

// Tầng API quét mã phiếu (QR). Base canonical: `/scan` (apiClient đã gắn sẵn /api/v1).

/** DTO số (long?) có thể serialize thành number hoặc chuỗi số tuỳ pipeline. */
function toNullableNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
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
    // Giữ undefined khi response cũ vắng field; resolver coi undefined như null (không cảnh báo).
    lateAfter: 'lateAfter' in source ? toNullableText(source.lateAfter) : undefined,
    slotEndsAt: 'slotEndsAt' in source ? toNullableText(source.slotEndsAt) : undefined,
    checkInOpensAt: 'checkInOpensAt' in source ? toNullableText(source.checkInOpensAt) : undefined,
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

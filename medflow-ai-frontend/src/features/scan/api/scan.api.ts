import { apiClient } from '@/shared/lib/axios';

import type {
  ScanResolveResponse,
  ScanResolveState,
  ScanReturnScheduleTarget,
  ScanTargetType,
} from '../types/scan.types';

// Tầng API quét mã phiếu (QR-1). Base canonical: `/scan` (apiClient đã gắn sẵn /api/v1).

function toText(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function toNullableText(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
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

function mapTarget(raw: unknown): ScanReturnScheduleTarget | null {
  if (!raw || typeof raw !== 'object') return null;
  const source = raw as Record<string, unknown>;
  return {
    scheduleCode: toText(source.scheduleCode),
    visitCode: toNullableText(source.visitCode),
    patientCode: toNullableText(source.patientCode),
    patientName: toNullableText(source.patientName),
    status: toText(source.status),
    statusLabel: toText(source.statusLabel),
    scheduledReturnAt: toText(source.scheduledReturnAt),
    expectedResultAt: toText(source.expectedResultAt),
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

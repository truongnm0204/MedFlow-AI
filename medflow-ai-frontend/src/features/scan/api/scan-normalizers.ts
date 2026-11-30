import type { ScanResolveState, ScanTargetType } from '../types/scan.types';

// Helper chuẩn hoá dùng chung cho response /scan/resolve (staff) và /patient/scan/{code}.
// Shape lệch vẫn không được làm sập trang tra cứu phiếu.

export function toText(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

export function toNullableText(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

export function normalizeState(value: unknown): ScanResolveState {
  const raw = toText(value).trim().toUpperCase();
  if (raw === 'ACTIVE' || raw === 'PROCESSED' || raw === 'EXPIRED' || raw === 'REVOKED') {
    return raw;
  }
  return 'UNKNOWN';
}

export function normalizeTargetType(value: unknown): ScanTargetType {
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

export function toActions(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.trim().toUpperCase())
    .filter((item) => item.length > 0);
}

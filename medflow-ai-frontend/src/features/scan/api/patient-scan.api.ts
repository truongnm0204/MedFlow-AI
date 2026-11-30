import { apiClient } from '@/shared/lib/axios';

import type { PatientScanResolveResponse, PatientScanTarget } from '../types/patient-scan.types';
import {
  normalizeState,
  normalizeTargetType,
  toActions,
  toNullableText,
  toText,
} from './scan-normalizers';

// Endpoint bệnh nhân tự tra cứu phiếu của mình. apiClient đã gắn sẵn /api/v1.

/** Backend dùng CHUNG message cho mã không tồn tại và mã không thuộc hồ sơ (không lộ existence). */
export const PATIENT_SCAN_NOT_FOUND_MESSAGE =
  'Không tìm thấy phiếu hoặc phiếu không thuộc hồ sơ của bạn.';

function mapPatientTarget(raw: unknown): PatientScanTarget | null {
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
    appointmentCode: toNullableText(source.appointmentCode),
    scheduledAt: toNullableText(source.scheduledAt),
    scheduledTimeRange: toNullableText(source.scheduledTimeRange),
    presenceState: toNullableText(source.presenceState),
    serviceName: toNullableText(source.serviceName),
    orderCode: toNullableText(source.orderCode),
    servicePointName: toNullableText(source.servicePointName),
    queueTicketNo: toNullableText(source.queueTicketNo),
    roomName: toNullableText(source.roomName),
    departmentName: toNullableText(source.departmentName),
    hospitalName: toNullableText(source.hospitalName),
    doctorName: toNullableText(source.doctorName),
  };
}

/** Ánh xạ phòng thủ response bệnh nhân: field thiếu/null hoá null, không làm sập trang. */
export function mapPatientScanResolveResponse(raw: unknown): PatientScanResolveResponse {
  const source = (raw ?? {}) as Record<string, unknown>;
  return {
    type: normalizeTargetType(source.type),
    code: toText(source.code).trim().toUpperCase(),
    state: normalizeState(source.state),
    stateMessage: toNullableText(source.stateMessage),
    target: mapPatientTarget(source.target),
    allowedActions: toActions(source.allowedActions),
  };
}

/**
 * Tra cứu phiếu của bệnh nhân (`GET /patient/scan/{code}`, role PATIENT).
 * 404/403/400/401/429 là ProblemDetails; 404 dùng chung message không lộ sở hữu.
 */
export async function fetchPatientScanResolve(
  code: string,
  signal?: AbortSignal,
): Promise<PatientScanResolveResponse> {
  const normalizedCode = code.trim();
  const { data } = await apiClient.get(`/patient/scan/${encodeURIComponent(normalizedCode)}`, {
    signal,
  });
  return mapPatientScanResolveResponse(data);
}

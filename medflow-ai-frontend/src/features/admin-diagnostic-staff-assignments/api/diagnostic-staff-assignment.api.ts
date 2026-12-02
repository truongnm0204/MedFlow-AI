import { apiClient } from '@/shared/lib/axios';

import type {
  CreateDiagnosticStaffAssignmentPayload,
  DiagnosticStaffAssignment,
  DiagnosticStaffAssignmentFilters,
  DiagnosticStaffAssignmentListResponse,
  DiagnosticStaffAssignmentOptions,
  UpdateDiagnosticStaffAssignmentPayload,
} from '../types/diagnostic-staff-assignment.types';

const BASE_PATH = '/admin/diagnostic-staff-assignments';

export async function fetchDiagnosticStaffAssignmentOptionsApi(): Promise<DiagnosticStaffAssignmentOptions> {
  const { data } = await apiClient.get<DiagnosticStaffAssignmentOptions>(`${BASE_PATH}/options`);
  return data;
}

/**
 * Contract đã merge ở backend (BE 3d32f40).
 * Endpoint trả `{ items, total }` không phân trang.
 */
export async function fetchDiagnosticStaffAssignmentsApi(
  filters: DiagnosticStaffAssignmentFilters = {},
): Promise<DiagnosticStaffAssignmentListResponse> {
  const params: Record<string, string | number> = {};
  if (filters.servicePointId !== undefined) params.servicePointId = filters.servicePointId;
  if (filters.staffId !== undefined) params.staffId = filters.staffId;
  if (filters.date) params.date = filters.date;

  const { data } = await apiClient.get<DiagnosticStaffAssignmentListResponse>(BASE_PATH, {
    params,
  });
  return { items: data?.items ?? [], total: data?.total ?? 0 };
}

export async function createDiagnosticStaffAssignmentApi(
  payload: CreateDiagnosticStaffAssignmentPayload,
): Promise<DiagnosticStaffAssignment | void> {
  const { data } = await apiClient.post<DiagnosticStaffAssignment>(BASE_PATH, payload);
  return data;
}

export async function updateDiagnosticStaffAssignmentApi(
  assignmentId: number,
  payload: UpdateDiagnosticStaffAssignmentPayload,
): Promise<DiagnosticStaffAssignment | void> {
  const { data } = await apiClient.put<DiagnosticStaffAssignment>(
    `${BASE_PATH}/${assignmentId}`,
    payload,
  );
  return data;
}

export async function deleteDiagnosticStaffAssignmentApi(assignmentId: number): Promise<void> {
  await apiClient.delete(`${BASE_PATH}/${assignmentId}`);
}

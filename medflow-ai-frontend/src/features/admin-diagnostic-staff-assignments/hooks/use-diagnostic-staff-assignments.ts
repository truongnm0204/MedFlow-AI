import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';

import {
  createDiagnosticStaffAssignmentApi,
  deleteDiagnosticStaffAssignmentApi,
  fetchDiagnosticStaffAssignmentsApi,
  updateDiagnosticStaffAssignmentApi,
} from '../api/diagnostic-staff-assignment.api';
import type {
  CreateDiagnosticStaffAssignmentPayload,
  DiagnosticStaffAssignmentFilters,
  UpdateDiagnosticStaffAssignmentPayload,
} from '../types/diagnostic-staff-assignment.types';

export const diagnosticStaffAssignmentsQueryKey = [
  'admin',
  'diagnostic-staff-assignments',
] as const;

export function useDiagnosticStaffAssignments(filters: DiagnosticStaffAssignmentFilters) {
  return useQuery({
    queryKey: [...diagnosticStaffAssignmentsQueryKey, filters],
    queryFn: () => fetchDiagnosticStaffAssignmentsApi(filters),
    staleTime: 30_000,
  });
}

function invalidateAssignments(queryClient: QueryClient) {
  return () => {
    void queryClient.invalidateQueries({ queryKey: diagnosticStaffAssignmentsQueryKey });
  };
}

export function useCreateDiagnosticStaffAssignment() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: CreateDiagnosticStaffAssignmentPayload) =>
      createDiagnosticStaffAssignmentApi(payload),
    onSuccess: invalidateAssignments(queryClient),
  });
}

export function useUpdateDiagnosticStaffAssignment() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      assignmentId,
      payload,
    }: {
      assignmentId: number;
      payload: UpdateDiagnosticStaffAssignmentPayload;
    }) => updateDiagnosticStaffAssignmentApi(assignmentId, payload),
    onSuccess: invalidateAssignments(queryClient),
  });
}

export function useDeleteDiagnosticStaffAssignment() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (assignmentId: number) => deleteDiagnosticStaffAssignmentApi(assignmentId),
    onSuccess: invalidateAssignments(queryClient),
  });
}

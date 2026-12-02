import { useQuery } from '@tanstack/react-query';

import { fetchMyDiagnosticAssignmentApi } from '../api/diagnostic-room-scope.api';

/**
 * Nguồn duy nhất cho "phòng CLS đang phụ trách" của nhân viên cận lâm sàng.
 * Contract đã merge ở backend (BE 3d32f40).
 */
export function useMyDiagnosticAssignment() {
  return useQuery({
    queryKey: ['diagnostic', 'me-assignment'],
    queryFn: fetchMyDiagnosticAssignmentApi,
    staleTime: 30_000,
  });
}

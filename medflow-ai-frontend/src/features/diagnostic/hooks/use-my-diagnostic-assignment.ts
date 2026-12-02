import { useQuery } from '@tanstack/react-query';

import { fetchMyDiagnosticAssignmentApi } from '../api/diagnostic-room-scope.api';

/**
 * Nguồn duy nhất cho "phòng CLS đang phụ trách" của nhân viên cận lâm sàng.
 * PROVISIONAL contract — owner chốt 02/12; endpoint backend chưa merge.
 */
export function useMyDiagnosticAssignment() {
  return useQuery({
    queryKey: ['diagnostic', 'me-assignment'],
    queryFn: fetchMyDiagnosticAssignmentApi,
    staleTime: 30_000,
  });
}

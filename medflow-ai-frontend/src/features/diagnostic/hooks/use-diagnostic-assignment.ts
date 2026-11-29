import { useQuery } from '@tanstack/react-query';

import {
  fetchDiagnosticOrderAssignmentsApi,
  type DiagnosticAssignmentScope,
} from '../api/diagnostic-assignment.api';

export function useDiagnosticOrderAssignments(
  visitIdOrCode?: string | null,
  options?: { scope?: DiagnosticAssignmentScope; enabled?: boolean },
) {
  const normalized = visitIdOrCode?.trim() ?? '';
  const scope = options?.scope ?? 'visit';
  const enabled = (options?.enabled ?? true) && Boolean(normalized);

  return useQuery({
    queryKey: ['diagnostic', 'assignment-slip', scope, normalized],
    queryFn: () => fetchDiagnosticOrderAssignmentsApi(normalized, scope),
    enabled,
    staleTime: 30_000,
  });
}

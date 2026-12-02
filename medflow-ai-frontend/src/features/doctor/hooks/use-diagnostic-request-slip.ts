import { useQuery } from '@tanstack/react-query';

import { fetchDiagnosticRequestSlipApi } from '../api/diagnostic-request-slip.api';

export function useDiagnosticRequestSlip(visitIdOrCode?: string | null, enabled = true) {
  const normalized = visitIdOrCode?.trim() ?? '';

  return useQuery({
    queryKey: ['doctor', 'diagnostic-request-slip', normalized],
    queryFn: () => fetchDiagnosticRequestSlipApi(normalized),
    enabled: enabled && Boolean(normalized),
    staleTime: 30_000,
  });
}

import { useMutation, useQueryClient } from '@tanstack/react-query';

import { declineDiagnosticOrderByReceptionApi } from '../api/diagnostic-decline.api';
import type { DeclineDiagnosticOrderByReceptionRequest } from '../types/diagnostic-decline.types';

export function useReceptionDeclineDiagnosticOrder() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({
      visitIdOrCode,
      orderIdOrCode,
      payload,
    }: {
      visitIdOrCode: string;
      orderIdOrCode: number | string;
      payload: DeclineDiagnosticOrderByReceptionRequest;
    }) => declineDiagnosticOrderByReceptionApi(visitIdOrCode, orderIdOrCode, payload),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['diagnostic', 'assignment-slip'] });
      void queryClient.invalidateQueries({ queryKey: ['diagnostic', 'orders', 'review'] });
      void queryClient.invalidateQueries({ queryKey: ['diagnostic', 'worklist'] });
    },
  });
}

import { useMutation, useQueryClient } from '@tanstack/react-query';

import { markPrescriptionNotCollected } from '../api/not-collected.api';
import type { MarkNotCollectedPayload, NotCollectedActor } from '../types/not-collected.types';

interface MarkNotCollectedVariables {
  idOrCode: string;
  payload: MarkNotCollectedPayload;
}

/** Gọi endpoint not-collected theo vai và làm mới journey/hàng đợi liên quan. */
export function useMarkPrescriptionNotCollected(actor: NotCollectedActor) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ idOrCode, payload }: MarkNotCollectedVariables) =>
      markPrescriptionNotCollected(actor, idOrCode, payload),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['pharmacy'] });
      void queryClient.invalidateQueries({ queryKey: ['appointments'] });
      void queryClient.invalidateQueries({ queryKey: ['appointment'] });
      void queryClient.invalidateQueries({ queryKey: ['patient-prescriptions'] });
    },
  });
}

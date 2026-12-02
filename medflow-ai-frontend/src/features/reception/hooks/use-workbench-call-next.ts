import { useCallback } from 'react';

import { getErrorMessage } from '@/shared/lib/get-error-message';

import { useCallNextEligiblePatient } from './use-examination-queue';
import type { ServicePointQueueDto } from '../types/examination-queue.types';

interface WorkbenchCallNextParams {
  onNotice: (message: string) => void;
  onError: (message: string) => void;
  onDone: () => void;
}

export function useWorkbenchCallNext({ onNotice, onError, onDone }: WorkbenchCallNextParams) {
  const mutation = useCallNextEligiblePatient();

  return useCallback(
    async (servicePoint: ServicePointQueueDto) => {
      try {
        const result = await mutation.mutateAsync({
          servicePointId: servicePoint.servicePointId,
        });
        onNotice(
          result.calledEntry
            ? `Đã gọi ${result.calledEntry.ticketNo} (${result.calledEntry.patientName}) tại ${servicePoint.roomCode}.`
            : result.message,
        );
        onDone();
      } catch (error) {
        onError(getErrorMessage(error, 'Không thể gọi bệnh nhân tiếp theo.'));
      }
    },
    [mutation, onNotice, onError, onDone],
  );
}

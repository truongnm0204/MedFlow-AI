import { useMutation, useQueryClient } from '@tanstack/react-query';

import { sweepReturnQueueApi } from '../api/queue-maintenance.api';
import type { ReturnQueueSweepResultDto } from '../types/queue-policy.types';

export function useReturnQueueSweep() {
  const queryClient = useQueryClient();

  return useMutation<ReturnQueueSweepResultDto, Error, void>({
    mutationFn: () => sweepReturnQueueApi(),
    onSuccess: (result) => {
      // Sweep có thể tạo phiếu mới: làm mới các danh sách hàng đợi đang mở.
      if (result.created > 0) {
        void queryClient.invalidateQueries({ queryKey: ['reception', 'examination-queue'] });
        void queryClient.invalidateQueries({ queryKey: ['return-coordination-context'] });
      }
    },
  });
}

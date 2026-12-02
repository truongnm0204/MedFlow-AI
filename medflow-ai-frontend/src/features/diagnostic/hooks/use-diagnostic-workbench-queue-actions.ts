import { AxiosError } from 'axios';
import { useState } from 'react';

import { getErrorMessage } from '@/shared/lib/get-error-message';

import {
  useCallDiagnosticQueueEntry,
  useCancelDiagnosticQueueEntry,
  useCompleteDiagnosticQueueExecution,
  useMarkDiagnosticQueueMissedTurn,
  useMarkDiagnosticQueueReady,
  useRestoreDiagnosticQueueTurn,
  useStartDiagnosticQueueExecution,
} from './use-diagnostic-queue';
import { WORKBENCH_NO_DATA_REASON } from '../lib/diagnostic-workbench';
import { resolveQueueEntryServicePointId } from '../lib/diagnostic-my-room-queue';
import type {
  DiagnosticQueueEntryItemDto,
  DiagnosticQueueTurnActionRequest,
} from '../types/diagnostic.types';

interface UseWorkbenchQueueActionsOptions {
  selectedEntry: DiagnosticQueueEntryItemDto | null;
  setActionError: (message: string | null) => void;
  setActionNotice: (message: string | null) => void;
  refresh: () => void;
}

export function useDiagnosticWorkbenchQueueActions({
  selectedEntry,
  setActionError,
  setActionNotice,
  refresh,
}: UseWorkbenchQueueActionsOptions) {
  const [reasonModal, setReasonModal] = useState<'missed' | 'cancel' | null>(null);
  const readyMutation = useMarkDiagnosticQueueReady({ invalidateRelatedQueries: false });
  const callMutation = useCallDiagnosticQueueEntry({ invalidateRelatedQueries: false });
  const startMutation = useStartDiagnosticQueueExecution({ invalidateRelatedQueries: false });
  const completeMutation = useCompleteDiagnosticQueueExecution({ invalidateRelatedQueries: false });
  const missedMutation = useMarkDiagnosticQueueMissedTurn({ invalidateRelatedQueries: false });
  const restoreMutation = useRestoreDiagnosticQueueTurn();
  const cancelMutation = useCancelDiagnosticQueueEntry();
  const isQueueBusy =
    readyMutation.isPending ||
    callMutation.isPending ||
    startMutation.isPending ||
    completeMutation.isPending ||
    missedMutation.isPending ||
    restoreMutation.isPending ||
    cancelMutation.isPending;

  const runQueueAction = async (kind: 'ready' | 'call' | 'start' | 'complete') => {
    if (!selectedEntry) {
      setActionError(WORKBENCH_NO_DATA_REASON);
      return;
    }
    const payload: DiagnosticQueueTurnActionRequest = {
      servicePointId: resolveQueueEntryServicePointId(selectedEntry),
      presenceStatus: 'PRESENT',
      expectedStateVersion: selectedEntry.stateVersion,
    };
    setActionError(null);
    setActionNotice(null);
    try {
      const result =
        kind === 'ready'
          ? await readyMutation.mutateAsync({
              idOrCode: selectedEntry.formattedQueueEntryId,
              payload,
            })
          : kind === 'call'
            ? await callMutation.mutateAsync({
                idOrCode: selectedEntry.formattedQueueEntryId,
                payload,
              })
            : kind === 'start'
              ? await startMutation.mutateAsync({
                  idOrCode: selectedEntry.formattedQueueEntryId,
                  payload,
                })
              : await completeMutation.mutateAsync({
                  idOrCode: selectedEntry.formattedQueueEntryId,
                  payload,
                });
      setActionNotice(result.message || 'Đã cập nhật lượt cận lâm sàng.');
      refresh();
    } catch (error) {
      setActionError(
        error instanceof AxiosError && error.response?.status === 409
          ? `Điểm phục vụ vừa chuyển sang trạng thái bận: ${getErrorMessage(error, 'không thể thực hiện thao tác lúc này.')}`
          : getErrorMessage(error, 'Không thể thực hiện thao tác hàng đợi cận lâm sàng.'),
      );
    }
  };

  const runReasonAction = async (reason: string) => {
    if (!selectedEntry || !reasonModal) return;
    setActionError(null);
    try {
      if (reasonModal === 'missed') {
        await missedMutation.mutateAsync({
          idOrCode: selectedEntry.formattedQueueEntryId,
          payload: {
            servicePointId: resolveQueueEntryServicePointId(selectedEntry),
            presenceStatus: 'LEFT',
            reason,
            blockedReason: reason,
            expectedStateVersion: selectedEntry.stateVersion,
          },
        });
        setActionNotice('Đã đánh dấu bệnh nhân qua lượt.');
      } else {
        await cancelMutation.mutateAsync({
          idOrCode: selectedEntry.formattedQueueEntryId,
          payload: { reason, expectedStateVersion: selectedEntry.stateVersion },
        });
        setActionNotice('Đã từ chối / không thực hiện lượt cận lâm sàng.');
      }
      setReasonModal(null);
      refresh();
    } catch (error) {
      setActionError(getErrorMessage(error, 'Không thể cập nhật lượt cận lâm sàng.'));
    }
  };

  const restoreTurn = async () => {
    if (!selectedEntry) return;
    setActionError(null);
    try {
      await restoreMutation.mutateAsync({
        idOrCode: selectedEntry.formattedQueueEntryId,
        payload: {
          servicePointId: resolveQueueEntryServicePointId(selectedEntry),
          presenceStatus: 'PRESENT',
          expectedStateVersion: selectedEntry.stateVersion,
        },
      });
      setActionNotice('Đã khôi phục lượt chờ.');
      refresh();
    } catch (error) {
      setActionError(getErrorMessage(error, 'Không thể khôi phục lượt chờ.'));
    }
  };

  return {
    reasonModal,
    setReasonModal,
    runQueueAction,
    runReasonAction,
    restoreTurn,
    isQueueBusy,
  };
}

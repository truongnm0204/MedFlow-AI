import { useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';

import { getErrorMessage } from '@/shared/lib/get-error-message';

import { useDiagnosticWorkbenchQueueActions } from './use-diagnostic-workbench-queue-actions';
import {
  useDiagnosticResultEntryDetail,
  useEnterDiagnosticResult,
  useUpdateDiagnosticResult,
} from './use-diagnostic-result-entry';
import {
  deriveWorkbenchStep,
  pickWorkbenchPrimary,
  resolveWorkbenchDisabledReason,
} from '../lib/diagnostic-workbench';
import { isLegacyPendingApprovalStatus } from '../lib/diagnostic-result-approval';
import { buildWorkbenchCaseView } from '../lib/diagnostic-workbench-case';
import { resolveQueueEntryServicePointId } from '../lib/diagnostic-my-room-queue';
import type {
  DiagnosticQueueEntryItemDto,
  DiagnosticResultEntryItemDto,
  EnterDiagnosticResultRequest,
  UpdateDiagnosticResultRequest,
} from '../types/diagnostic.types';

interface UseWorkbenchCaseOptions {
  selectedOrderCode: string | null;
  selectedEntry: DiagnosticQueueEntryItemDto | null;
  fallbackOrder: DiagnosticResultEntryItemDto | null;
  canWriteResult: boolean;
  allEntries: DiagnosticQueueEntryItemDto[];
  onDirtyChange: (dirty: boolean) => void;
}

export function useDiagnosticWorkbenchCase({
  selectedOrderCode,
  selectedEntry,
  fallbackOrder,
  canWriteResult,
  allEntries,
  onDirtyChange,
}: UseWorkbenchCaseOptions) {
  const queryClient = useQueryClient();
  const detailQuery = useDiagnosticResultEntryDetail(selectedOrderCode, Boolean(selectedOrderCode));
  const activeOrder = detailQuery.data?.order ?? fallbackOrder;

  const [actionError, setActionError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  const normalizedDetailKey = selectedOrderCode?.trim() ?? '';
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['diagnostic', 'my-room-queue'] });
    void queryClient.invalidateQueries({ queryKey: ['diagnostic', 'results'] });
    void queryClient.invalidateQueries({ queryKey: ['diagnostic', 'orders'] });
    void queryClient.invalidateQueries({ queryKey: ['diagnostic', 'queue'] });
    // Invalidate trực tiếp chi tiết phiếu đang mở: prefix ['diagnostic','results'] đã khớp,
    // nhưng invalidate exact giúp panel đổi trạng thái ngay cả khi observer đang inactive
    // trong một frame (refetch active-first) — tránh hiển thị ORDERED cũ sau xác nhận.
    if (normalizedDetailKey) {
      void queryClient.invalidateQueries({
        queryKey: ['diagnostic', 'results', 'entry', 'detail', normalizedDetailKey],
      });
    }
  };

  const queueActions = useDiagnosticWorkbenchQueueActions({
    selectedEntry,
    orderCode: selectedEntry?.orderCode ?? activeOrder?.orderCode ?? selectedOrderCode,
    setActionError,
    setActionNotice,
    refresh,
  });
  const enterMutation = useEnterDiagnosticResult();
  const updateMutation = useUpdateDiagnosticResult();
  const isBusy = queueActions.isQueueBusy || enterMutation.isPending || updateMutation.isPending;

  const step = deriveWorkbenchStep({
    queueStatus: selectedEntry?.status ?? activeOrder?.queueStatus,
    orderStatus: selectedEntry?.orderStatus ?? activeOrder?.orderStatus,
    resultStatus: activeOrder?.resultStatus ?? selectedEntry?.resultStatus,
    isResultFinalized: activeOrder?.isResultFinalized ?? selectedEntry?.isResultFinalized,
  });
  const primary = pickWorkbenchPrimary(
    step,
    selectedEntry,
    activeOrder?.resultStatus,
    activeOrder?.orderStatus,
  );
  const busyReason = useMemo(() => {
    if (
      !selectedEntry ||
      selectedEntry.status === 'CALLED' ||
      selectedEntry.status === 'IN_PROGRESS'
    ) {
      return null;
    }
    const pointId = resolveQueueEntryServicePointId(selectedEntry);
    const other = allEntries.find(
      (entry) =>
        entry.formattedQueueEntryId !== selectedEntry.formattedQueueEntryId &&
        resolveQueueEntryServicePointId(entry) === pointId &&
        (entry.status === 'CALLED' || entry.status === 'IN_PROGRESS'),
    );
    return other ? `Điểm đang phục vụ: ${other.ticketNo} • ${other.patientName}` : null;
  }, [allEntries, selectedEntry]);
  const disabledReason = resolveWorkbenchDisabledReason(primary, {
    entry: selectedEntry,
    order: activeOrder,
    busyReason,
    hasResultWritePermission: canWriteResult,
  });
  const caseView = useMemo(
    () => buildWorkbenchCaseView(selectedEntry, activeOrder),
    [selectedEntry, activeOrder],
  );

  const enterResult = async (orderCode: string, payload: EnterDiagnosticResultRequest) => {
    setActionError(null);
    try {
      await enterMutation.mutateAsync({ idOrCode: orderCode, payload });
      setActionNotice('Đã lưu kết quả cận lâm sàng.');
      refresh();
      return true;
    } catch (error) {
      setActionError(getErrorMessage(error, 'Không thể lưu kết quả cận lâm sàng.'));
      return false;
    }
  };

  const updateResult = async (orderCode: string, payload: UpdateDiagnosticResultRequest) => {
    setActionError(null);
    try {
      await updateMutation.mutateAsync({ idOrCode: orderCode, payload });
      setActionNotice('Đã cập nhật kết quả cận lâm sàng đã khóa.');
      refresh();
      return true;
    } catch (error) {
      setActionError(getErrorMessage(error, 'Không thể sửa kết quả cận lâm sàng đã khóa.'));
      return false;
    }
  };

  const handlePrimary = () => {
    if (!primary) return;
    if (primary.kind === 'result' || primary.kind === 'verify') {
      document.getElementById('workbench-result-panel')?.scrollIntoView({ behavior: 'smooth' });
      if (primary.kind === 'verify' && isLegacyPendingApprovalStatus(activeOrder?.resultStatus)) {
        const approvalButton = document.querySelector<HTMLElement>(
          '[data-testid="result-approval-primary-button"]',
        );
        approvalButton?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        approvalButton?.focus();
        return;
      }
      const normalized = (activeOrder?.resultStatus ?? '').trim().toUpperCase();
      const selector =
        primary.kind === 'result'
          ? '#result-text'
          : normalized === 'PENDING_VERIFY'
            ? '#result-finalize-button'
            : 'input[name="result-draft-status"][value="PENDING_VERIFY"]';
      const target = document.querySelector<HTMLElement>(selector);
      target?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      target?.focus();
      return;
    }
    void queueActions.runQueueAction(primary.kind);
  };

  return {
    detailQuery,
    activeOrder,
    caseView,
    step,
    primary,
    disabledReason,
    hasResult: Boolean(activeOrder?.hasResult ?? selectedEntry?.hasResult),
    isBusy,
    actionError,
    actionNotice,
    reasonModal: queueActions.reasonModal,
    setReasonModal: queueActions.setReasonModal,
    onDirtyChange,
    runReasonAction: queueActions.runReasonAction,
    restoreTurn: queueActions.restoreTurn,
    enterResult,
    updateResult,
    handlePrimary,
  };
}

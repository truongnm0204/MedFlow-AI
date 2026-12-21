import { useState } from 'react';

import { useLogout } from '@/features/auth/hooks/use-auth';
import { useUnsavedChanges } from '@/shared/hooks/use-unsaved-changes';
import { getErrorMessage } from '@/shared/lib/get-error-message';

import { useCallNextDoctorPatient } from './use-doctor-assigned-queue';
import { useOpenConsultationWorkspace } from './use-consultation-workspace';
import type { WorkbenchData } from './use-workbench-data';
import { STEP_NO_DATA_REASON } from '../utils/workbench-step';
import {
  resolveOpenDisabledReason,
  resolvePrimaryAction,
  type WorkbenchPrimaryAction,
} from '../utils/workbench-primary';
import { resolveQueueActionErrorMessage } from '../utils/doctor-assigned-queue-entry';

export interface WorkbenchActions {
  primary: WorkbenchPrimaryAction;
  openPending: boolean;
  actionError: string | null;
  callNext: { run: () => void; busy: boolean; enabled: boolean; disabledReason: string | null };
  isBlocked: boolean;
  confirmNavigation: () => void;
  cancelNavigation: () => void;
  logout: () => void;
}

/** Hành động của bàn khám: mở phiên, gọi kế tiếp, nút chính và guard rời trang. */
export function useWorkbenchActions(data: WorkbenchData): WorkbenchActions {
  const logoutMutation = useLogout();
  const openMutation = useOpenConsultationWorkspace();
  const callNextMutation = useCallNextDoctorPatient();
  const [actionError, setActionError] = useState<string | null>(null);
  const isDirty = data.clinicalDirty || data.diagnosisDirty;
  const { isBlocked, confirmNavigation, cancelNavigation } = useUnsavedChanges(isDirty);

  const handleOpenSession = async () => {
    if (!data.workspace) return;
    setActionError(null);
    try {
      await openMutation.mutateAsync({
        idOrCode: data.workspace.visit.visitCode,
        payload: {
          expectedStateVersion: data.workspace.queue?.stateVersion ?? null,
          notes: null,
        },
      });
    } catch (error) {
      setActionError(getErrorMessage(error, 'Không thể mở phiên khám lâm sàng cho lượt khám này.'));
    }
  };

  const handleCallNext = async () => {
    const servicePointId = data.selectedEntry?.servicePointId;
    if (!servicePointId) {
      setActionError(STEP_NO_DATA_REASON);
      return;
    }
    setActionError(null);
    try {
      const result = await callNextMutation.mutateAsync({ servicePointId });
      if (result.calledEntry) data.selectEntry(result.calledEntry);
    } catch (error) {
      setActionError(resolveQueueActionErrorMessage(error, 'Không thể gọi bệnh nhân tiếp theo.'));
    }
  };

  // BE chỉ cho mở phiên từ trạng thái CALLED (xem open-consultation). Lượt khám kết luận
  // đã có currentRevisionNo >= 1 từ lần khám trước nên không được dùng revision để suy ra
  // "đã mở rồi" — chỉ cần còn CALLED là vẫn phải bấm Bắt đầu khám.
  const isAwaitingOpen = data.workspace?.workspaceState === 'CALLED';
  const openDisabledReason = resolveOpenDisabledReason(data.workspace, data.selectedEntry);
  const primary = resolvePrimaryAction({
    workspace: data.workspace,
    viewedStep: data.viewedStep,
    gates: data.gates,
    isAwaitingOpen,
    openDisabledReason,
    onOpen: () => void handleOpenSession(),
    onGoStep: data.setViewedStep,
    onSign: () => {
      data.setSignFormOpen(true);
      if (typeof document === 'undefined') return;
      setTimeout(() => {
        document
          .getElementById('complete-visit-form')
          ?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
      }, 0);
    },
  });

  return {
    primary,
    openPending: openMutation.isPending,
    actionError,
    callNext: {
      run: () => void handleCallNext(),
      busy: callNextMutation.isPending,
      enabled: Boolean(data.selectedEntry?.servicePointId),
      disabledReason: data.selectedEntry?.servicePointId ? null : STEP_NO_DATA_REASON,
    },
    isBlocked,
    confirmNavigation,
    cancelNavigation,
    logout: () => logoutMutation.mutate(),
  };
}

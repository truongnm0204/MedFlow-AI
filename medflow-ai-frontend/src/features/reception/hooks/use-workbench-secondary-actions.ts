import { useMemo } from 'react';

import type {
  SecondaryActionContext,
  WorkbenchDialog,
  WorkbenchSelection,
} from '../types/workbench.types';
import { buildSecondaryActions } from '../utils/workbench-secondary';

interface UseWorkbenchSecondaryActionsParams {
  selection: WorkbenchSelection | null;
  canManageQueue: boolean;
  canCollectCash: boolean;
  canAssignVisit: boolean;
  openDialog: (dialog: WorkbenchDialog) => void;
  onWalkIn: (patientCode: string) => void;
  onCallNext: SecondaryActionContext['onCallNext'];
}

export function useWorkbenchSecondaryActions({
  selection,
  canManageQueue,
  canCollectCash,
  canAssignVisit,
  openDialog,
  onWalkIn,
  onCallNext,
}: UseWorkbenchSecondaryActionsParams) {
  return useMemo(
    () =>
      selection
        ? buildSecondaryActions(selection, {
            canManageQueue,
            canCollectCash,
            canAssignVisit,
            openDialog,
            onWalkIn,
            onCallNext,
          })
        : [],
    [selection, canManageQueue, canCollectCash, canAssignVisit, openDialog, onWalkIn, onCallNext],
  );
}

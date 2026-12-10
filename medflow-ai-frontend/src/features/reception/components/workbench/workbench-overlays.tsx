import { WorkbenchDialogHost } from './workbench-dialog-host';
import { WorkbenchQueueAdminDialogHost } from './workbench-queue-admin-dialog-host';
import { WorkbenchQueueDialogHost } from './workbench-queue-dialog-host';
import { WorkbenchSearchModal } from './workbench-search-modal';
import { WorkbenchSelectionDrawer } from './workbench-selection-drawer';
import type { CheckInSuccessResult } from '../../types/checkin.types';
import type { SearchFilterTab } from '../../types/patient-search.types';
import type {
  WorkbenchDialog,
  WorkbenchSecondaryAction,
  WorkbenchSelection,
} from '../../types/workbench.types';
import type { ResolvedPrimaryAction } from '../../utils/workbench-actions';

interface WorkbenchOverlaysProps {
  selection: WorkbenchSelection | null;
  primary: ResolvedPrimaryAction;
  secondary: WorkbenchSecondaryAction[];
  onCloseSelection: () => void;
  onPrimary: () => void;
  dialog: WorkbenchDialog | null;
  onCloseDialog: () => void;
  onRefresh: () => void;
  onNotice: (message: string) => void;
  onError: (message: string) => void;
  onOpenRecovery: (visitCode: string) => void;
  onOpenCheckInResult: (result: CheckInSuccessResult, appointmentIdOrCode: string) => void;
  onGoToRouting: (result: CheckInSuccessResult) => void;
  searchOpen: boolean;
  searchTab?: SearchFilterTab;
  onCloseSearch: () => void;
  onWalkIn: (patientCode?: string) => void;
  onBookAppointment: () => void;
}

export function WorkbenchOverlays({
  selection,
  primary,
  secondary,
  onCloseSelection,
  onPrimary,
  dialog,
  onCloseDialog,
  onRefresh,
  onNotice,
  onError,
  onOpenRecovery,
  onOpenCheckInResult,
  onGoToRouting,
  searchOpen,
  searchTab = 'ALL',
  onCloseSearch,
  onWalkIn,
  onBookAppointment,
}: WorkbenchOverlaysProps) {
  return (
    <>
      <WorkbenchSelectionDrawer
        selection={selection}
        primary={primary}
        secondary={secondary}
        onClose={onCloseSelection}
        onPrimary={onPrimary}
      />
      <WorkbenchDialogHost
        dialog={dialog}
        onClose={onCloseDialog}
        onRefresh={onRefresh}
        onNotice={onNotice}
        onError={onError}
        onOpenRecovery={onOpenRecovery}
        onOpenCheckInResult={onOpenCheckInResult}
        onGoToRouting={onGoToRouting}
      />
      <WorkbenchQueueDialogHost
        dialog={dialog}
        onClose={onCloseDialog}
        onRefresh={onRefresh}
        onNotice={onNotice}
      />
      <WorkbenchQueueAdminDialogHost
        dialog={dialog}
        onClose={onCloseDialog}
        onRefresh={onRefresh}
        onNotice={onNotice}
      />
      {searchOpen ? (
        <WorkbenchSearchModal
          key={searchTab}
          open
          initialTab={searchTab}
          onClose={onCloseSearch}
          onChanged={onRefresh}
          onNotice={onNotice}
          onWalkIn={onWalkIn}
          onBookAppointment={onBookAppointment}
          onOpenCheckInResult={onOpenCheckInResult}
        />
      ) : null}
    </>
  );
}

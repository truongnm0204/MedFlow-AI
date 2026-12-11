import { AdministrativeCheckoutModal } from '../administrative-checkout-modal';
import { AssignExaminationRoomModal } from '../assign-examination-room-modal';
import { CancelQueueEntryModal } from '../cancel-queue-entry-modal';
import { EarlyArrivalBackfillModal } from '../early-arrival-backfill-modal';
import { PrintExaminationTicketModal } from '../print-examination-ticket-modal';
import { ReceptionCashCollectionModal } from '../reception-cash-collection-modal';
import { TransferVisitRoomModal } from '../transfer-visit-room-modal';
import type { WorkbenchDialog } from '../../types/workbench.types';

interface WorkbenchQueueAdminDialogHostProps {
  dialog: WorkbenchDialog | null;
  onClose: () => void;
  onRefresh: () => void;
  onNotice: (message: string) => void;
}

export function WorkbenchQueueAdminDialogHost({
  dialog,
  onClose,
  onRefresh,
  onNotice,
}: WorkbenchQueueAdminDialogHostProps) {
  if (!dialog) return null;

  switch (dialog.kind) {
    case 'cash':
      return (
        <ReceptionCashCollectionModal
          open
          target={dialog.target}
          onClose={onClose}
          onCollected={(receipt) => {
            onNotice(
              `Đã thu tiền mặt ${receipt.paymentCode} (${receipt.amount.toLocaleString('vi-VN')} VNĐ).`,
            );
            onRefresh();
            onClose();
          }}
        />
      );
    case 'transfer':
      return (
        <TransferVisitRoomModal
          open
          target={dialog.target}
          onClose={onClose}
          onTransferred={(result) => {
            onNotice(
              `Đã chuyển phòng cho ${dialog.target.patientName} sang ${result.currentRoomCode}.`,
            );
            onRefresh();
            onClose();
          }}
        />
      );
    case 'cancel-queue':
      return (
        <CancelQueueEntryModal
          key={dialog.target.entry.id}
          open
          target={dialog.target}
          onClose={onClose}
          onCancelled={(result) => {
            onNotice(`Đã huỷ lượt phiếu ${result.ticketNo} (${result.patientName}).`);
            onRefresh();
            onClose();
          }}
        />
      );
    case 'backfill':
      return (
        <EarlyArrivalBackfillModal
          key={dialog.target.entry.id}
          open
          target={dialog.target}
          onClose={onClose}
          onApplied={(result) => {
            onNotice(`Đã xử lý xếp chỗ sớm cho phiếu ${result.ticketNo} (${result.patientName}).`);
            onRefresh();
            onClose();
          }}
        />
      );
    case 'assign-room':
      return (
        <AssignExaminationRoomModal
          open
          target={dialog.target}
          onClose={onClose}
          onAssigned={(result) => {
            onNotice(`Đã phân buồng khám ${result.roomCode} cho lượt ${result.visitCode}.`);
            onRefresh();
            onClose();
          }}
        />
      );
    case 'print':
      return (
        <PrintExaminationTicketModal
          key={dialog.visitCode}
          open
          initialVisitCode={dialog.visitCode}
          onClose={onClose}
          onPrinted={(ticket) => {
            onNotice(`Đã in phiếu khám ${ticket.ticketNo} (${ticket.visitCode}).`);
            onClose();
          }}
        />
      );
    case 'checkout':
      return (
        <AdministrativeCheckoutModal
          open
          initialVisitCode={dialog.visitCode}
          onClose={onClose}
          onCheckedOut={(status) => {
            onNotice(
              `Đã check-out hành chính cho ${dialog.patientName} (${status.visitCode ?? dialog.visitCode}).`,
            );
            onRefresh();
            onClose();
          }}
        />
      );
    case 'checkout-manual':
      return (
        <AdministrativeCheckoutModal
          open
          initialVisitCode={null}
          onClose={onClose}
          onCheckedOut={(status) => {
            onNotice(`Đã check-out hành chính cho lượt ${status.visitCode ?? ''}.`);
            onRefresh();
            onClose();
          }}
        />
      );

    default:
      return null;
  }
}

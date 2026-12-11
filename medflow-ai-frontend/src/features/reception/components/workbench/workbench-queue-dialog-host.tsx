import { ApplyClinicalPriorityModal } from '../apply-clinical-priority-modal';
import { ConfirmVisitPresenceModal } from '../confirm-visit-presence-modal';
import { LateArrivalMissedTurnModal } from '../late-arrival-missed-turn-modal';
import { ReturnToDoctorQueueModal } from '../return-to-doctor-queue-modal';
import { UpdateQueueStatusModal } from '../update-queue-status-modal';
import type {
  ExaminationQueueEntryDto,
  ExaminationQueueStatus,
} from '../../types/examination-queue.types';
import type { UpdateQueueStatusTarget } from '../../types/queue-status-update.types';
import type { WorkbenchDialog } from '../../types/workbench.types';

interface WorkbenchQueueDialogHostProps {
  dialog: WorkbenchDialog | null;
  onClose: () => void;
  onRefresh: () => void;
  onNotice: (message: string) => void;
}

function buildUpdateTarget(
  entry: ExaminationQueueEntryDto,
  initialTargetStatus?: ExaminationQueueStatus,
): UpdateQueueStatusTarget {
  return {
    entryId: entry.id,
    queueNumber: entry.queueNumber,
    ticketNo: entry.ticketNo,
    visitCode: entry.visitCode,
    patientName: entry.patientName,
    patientCode: entry.patientCode,
    roomCode: entry.roomCode,
    roomName: entry.roomName,
    departmentName: entry.departmentName,
    doctorName: entry.doctorName,
    currentStatus: entry.status,
    presenceStatus: entry.presenceStatus,
    priority: entry.priority,
    blockedReason: entry.blockedReason,
    initialTargetStatus,
  };
}

export function WorkbenchQueueDialogHost({
  dialog,
  onClose,
  onRefresh,
  onNotice,
}: WorkbenchQueueDialogHostProps) {
  if (!dialog) return null;

  switch (dialog.kind) {
    case 'queue-status':
      return (
        <UpdateQueueStatusModal
          key={dialog.entry.id}
          open
          entry={dialog.entry}
          target={buildUpdateTarget(dialog.entry, dialog.initialTargetStatus)}
          onClose={onClose}
          onUpdated={(result) => {
            onNotice(`Đã cập nhật trạng thái phiếu ${result.ticketNo} (${result.patientName}).`);
            onRefresh();
            onClose();
          }}
        />
      );
    case 'priority':
      return (
        <ApplyClinicalPriorityModal
          key={dialog.entry.id}
          open
          entry={dialog.entry}
          onClose={onClose}
          onApplied={(result) => {
            onNotice(`Đã áp dụng mức ưu tiên cho phiếu ${result.ticketNo}.`);
            onRefresh();
            onClose();
          }}
        />
      );
    case 'turn':
      return (
        <LateArrivalMissedTurnModal
          key={`${dialog.target.entry.id}:${dialog.target.mode}`}
          open
          target={dialog.target}
          onClose={onClose}
          onApplied={(result) => {
            onNotice(`Đã xử lý lượt phiếu ${result.ticketNo} (${result.patientName}).`);
            onRefresh();
            onClose();
          }}
        />
      );
    case 'return-doctor':
      return (
        <ReturnToDoctorQueueModal
          key={`${dialog.target.entry.id}:${dialog.target.mode}`}
          open
          target={dialog.target}
          onClose={onClose}
          onApplied={(result) => {
            onNotice(`Đã xử lý lượt đọc kết quả CLS cho phiếu ${result.ticketNo}.`);
            onRefresh();
            onClose();
          }}
        />
      );
    case 'confirm-presence':
      return (
        <ConfirmVisitPresenceModal
          key={dialog.entryId}
          open
          target={dialog.target}
          onClose={onClose}
          onConfirmed={(ticket) => {
            onNotice(
              `Đã xác nhận có mặt cho phiếu ${ticket.ticketNo ?? dialog.target.ticketNo ?? ''} — có thể gọi vào phòng.`,
            );
            onRefresh();
            onClose();
          }}
        />
      );
    default:
      return null;
  }
}

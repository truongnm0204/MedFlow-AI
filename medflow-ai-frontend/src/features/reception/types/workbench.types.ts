import type { ArrivalTiming } from '@/shared/lib/appointment-timing';
import type { ConfirmVisitPresenceTarget } from '../components/confirm-visit-presence-modal';
import type { ReceptionCashCollectionTarget } from '../components/reception-cash-collection-modal';
import type { AssignRoomVisitTarget } from './assign-examination-room.types';
import type { CheckInSuccessResult, ScheduledCheckInAppointment } from './checkin.types';
import type {
  EarlyArrivalBackfillTarget,
  ExaminationQueueEntryDto,
  ExaminationQueueStatus,
  LateArrivalMissedTurnTarget,
  ReturnToDoctorQueueTarget,
  ServicePointQueueDto,
} from './examination-queue.types';
import type { CancelQueueEntryTarget } from './queue-status-update.types';
import type { AppointmentActionContext } from './reassign-slot.types';
import type { ReceptionUpcomingAppointment } from './reception.types';
import type { TransferVisitRoomTarget } from './visit-room-transfer.types';

export type WorkbenchTabId = 'checkin' | 'payments' | 'queue' | 'exceptions';

export const WORKBENCH_TABS: ReadonlyArray<{ id: WorkbenchTabId; label: string }> = [
  { id: 'checkin', label: 'Check-in' },
  { id: 'payments', label: 'Cần thu tiền' },
  { id: 'queue', label: 'Hàng đợi' },
  { id: 'exceptions', label: 'Ngoại lệ' },
];

export interface WorkbenchAppointment {
  appointment: ReceptionUpcomingAppointment;
  scheduledAt: string | null;
  appointmentDate: string | null;
  timeLabel: string;
  dateLabel: string;
  lateAfter: string | null;
  slotEndsAt: string | null;
  checkInOpensAt: string | null;
  checkInClosesAt: string | null;
  checkInWindowClosed: boolean | null;
  timing: ArrivalTiming | null;
  isLate: boolean;
  lateMinutes: number | null;
  ticketNo: string | null;
}

export interface WorkbenchEntry {
  entry: ExaminationQueueEntryDto;
  servicePoint: ServicePointQueueDto | null;
}

export interface WorkbenchException {
  id: string;
  kind: 'queue' | 'appointment';
  patientName: string;
  patientCode: string;
  visitCode: string | null;
  roomName: string;
  reason: string;
  entry: ExaminationQueueEntryDto | null;
  servicePoint: ServicePointQueueDto | null;
  appointment: WorkbenchAppointment | null;
}

export type WorkbenchDialog =
  | { kind: 'checkin'; appointment: ScheduledCheckInAppointment }
  | {
      kind: 'checkin-result';
      result: CheckInSuccessResult;
      /** Mã lịch hẹn để refetch kết quả check-in sau khi thu phí khám. */
      appointmentIdOrCode?: string;
    }
  | {
      kind: 'queue-status';
      entry: ExaminationQueueEntryDto;
      initialTargetStatus?: ExaminationQueueStatus;
    }
  | { kind: 'cash'; target: ReceptionCashCollectionTarget }
  | { kind: 'transfer'; target: TransferVisitRoomTarget }
  | { kind: 'cancel-queue'; target: CancelQueueEntryTarget }
  | { kind: 'confirm-presence'; target: ConfirmVisitPresenceTarget; entryId: string }
  | { kind: 'backfill'; target: EarlyArrivalBackfillTarget }
  | { kind: 'priority'; entry: ExaminationQueueEntryDto }
  | { kind: 'turn'; target: LateArrivalMissedTurnTarget }
  | { kind: 'return-doctor'; target: ReturnToDoctorQueueTarget }
  | { kind: 'assign-room'; target: AssignRoomVisitTarget }
  | { kind: 'print'; visitCode: string }
  | { kind: 'checkout'; visitCode: string; patientName: string }
  | { kind: 'checkout-manual' }
  | { kind: 'edit-patient'; patientCode: string }
  | { kind: 'reassign'; appointment: AppointmentActionContext }
  | { kind: 'cancel-appointment'; appointment: AppointmentActionContext }
  | { kind: 'create-patient' }
  | { kind: 'resume' }
  | { kind: 'coordination' }
  | { kind: 'recovery'; visitCode: string | null }
  | { kind: 'journey-slip' };

export interface WorkbenchSecondaryAction {
  label: string;
  onSelect: () => void;
  disabledReason?: string | null;
}

export interface QueueFilterState {
  departmentId: string;
  servicePointId: string;
  /** 'ACTIVE' (mặc định): chỉ lượt đang xử lý; trạng thái cụ thể (vd COMPLETED) để tra cứu lượt đã xong — cần cho check-out hành chính. */
  status: string;
  page: number;
}

export type WorkbenchSelection =
  | { kind: 'appointment'; row: WorkbenchAppointment }
  | {
      kind: 'queue' | 'payment';
      entry: ExaminationQueueEntryDto;
      servicePoint: ServicePointQueueDto | null;
    }
  | { kind: 'exception'; row: WorkbenchException };

export interface SecondaryActionContext {
  canManageQueue: boolean;
  canCollectCash: boolean;
  canAssignVisit: boolean;
  openDialog: (dialog: WorkbenchDialog) => void;
  onWalkIn: (patientCode: string) => void;
  onCallNext: (servicePoint: ServicePointQueueDto) => void;
  /** Điều hướng sang màn điều phối bác sĩ / phân buồng (/reception/routing?visitId=...). */
  onDoctorRoute: (visitCode: string) => void;
}

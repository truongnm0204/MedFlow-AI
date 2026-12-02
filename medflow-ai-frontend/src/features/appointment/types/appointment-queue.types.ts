export type QueueTrackingStatus = 'AWAITING_CHECK_IN' | 'WAITING' | 'COMPLETED';

export type VisitStepState = 'done' | 'current' | 'upcoming';

export interface QueueVisitStep {
  key: 'CHECK_IN' | 'CONSULTATION' | 'COMPLETE';
  title: string;
  state: VisitStepState;
  statusLabel: string | null;
  note: string;
}

export interface AppointmentQueueStatus {
  appointmentId: string;
  appointmentCode: string;
  visitCode: string;
  /** null khi BE chưa cấp số thứ tự — UI hiển thị '—', không bịa số. */
  queueNumber: string | null;
  status: QueueTrackingStatus;
  statusLabel: string;
  roomName: string;
  doctorName: string;
  departmentName: string;
  servingQueueNumber: string | null;
  nextQueueNumber: string | null;
  estimatedWaitLabel: string | null;
  visitSteps: QueueVisitStep[];
  guidanceNote: string;
}

import { ClinicalRecoveryModal } from '@/features/clinical-recovery/components/clinical-recovery-modal';
import { JourneySlipViewer } from '@/features/patient/components/journey-slip';
import { Modal } from '@/shared/ui/modal';

import { CancelConfirmModal } from '../cancel-confirm-modal';
import { CheckInModal } from '../checkin-modal';
import { CheckInResultModal } from '../checkin-result-modal';
import { ReceptionVisitResumeModal } from '../reception-visit-resume-modal';
import { ReassignSlotModal } from '../reassign-slot-modal';
import { ReturnCoordinationModal } from '../return-coordination-modal';
import { useCheckInMutation } from '../../hooks/use-reception-api';
import type { CheckInSuccessResult } from '../../types/checkin.types';
import type { WorkbenchDialog } from '../../types/workbench.types';
import { WorkbenchPatientDialogHost } from './workbench-patient-dialog-host';

interface WorkbenchDialogHostProps {
  dialog: WorkbenchDialog | null;
  onClose: () => void;
  onRefresh: () => void;
  onNotice: (message: string) => void;
  onError: (message: string) => void;
  onOpenRecovery: (visitCode: string) => void;
  /** Mở kết quả check-in kèm bước thu phí khám (khi phí chưa thanh toán). */
  onOpenCheckInResult: (result: CheckInSuccessResult, appointmentIdOrCode: string) => void;
  /** Điều phối bác sĩ sau khi đã thanh toán phí khám. */
  onGoToRouting: (result: CheckInSuccessResult) => void;
}

export function WorkbenchDialogHost({
  dialog,
  onClose,
  onRefresh,
  onNotice,
  onError,
  onOpenRecovery,
  onOpenCheckInResult,
  onGoToRouting,
}: WorkbenchDialogHostProps) {
  const checkInMutation = useCheckInMutation();

  if (!dialog) return null;

  if (dialog.kind === 'create-patient' || dialog.kind === 'edit-patient') {
    return (
      <WorkbenchPatientDialogHost
        dialog={dialog}
        onClose={onClose}
        onRefresh={onRefresh}
        onNotice={onNotice}
        onError={onError}
      />
    );
  }

  switch (dialog.kind) {
    case 'checkin':
      return (
        <CheckInModal
          isOpen
          onClose={onClose}
          appointment={dialog.appointment}
          onSubmit={(form) =>
            checkInMutation.mutateAsync({
              appointmentIdOrCode: String(
                dialog.appointment.appointmentId ?? dialog.appointment.id,
              ),
              form,
            })
          }
          onSuccess={(result) => {
            const appointmentIdOrCode = String(
              dialog.appointment.appointmentId ?? dialog.appointment.id,
            );
            onNotice(
              result.ticketNo
                ? `Đã check-in cho ${result.patientName} — STT ${result.ticketNo}.`
                : `Đã check-in cho ${result.patientName} — chờ thanh toán phí khám để cấp STT.`,
            );
            onRefresh();
            // Chưa xác nhận đã trả/waived (false hoặc thiếu cờ) -> mở kết quả kèm bước thu phí.
            // Bước phí tự đọc visit charges nếu BE chưa trả examinationFee.
            if (result.isExaminationFeePaid !== true) {
              onOpenCheckInResult(result, appointmentIdOrCode);
            }
          }}
        />
      );
    case 'checkin-result':
      return (
        <CheckInResultModal
          isOpen
          result={dialog.result}
          appointmentIdOrCode={dialog.appointmentIdOrCode}
          onClose={onClose}
          onViewJourney={onClose}
          onGoToRouting={onGoToRouting}
          withExamFee
        />
      );
    case 'reassign':
      return (
        <ReassignSlotModal
          open
          onClose={onClose}
          appointment={dialog.appointment}
          onReassigned={(result) => {
            onNotice(
              `Đã đổi ca cho ${dialog.appointment.patientName ?? 'bệnh nhân'} — ${result.timeRange ?? 'khung giờ mới'}.`,
            );
            onRefresh();
            onClose();
          }}
        />
      );
    case 'cancel-appointment':
      return (
        <CancelConfirmModal
          open
          onClose={onClose}
          appointment={dialog.appointment}
          onCancelled={() => {
            onNotice(`Đã huỷ lịch hẹn của ${dialog.appointment.patientName ?? 'bệnh nhân'}.`);
            onRefresh();
          }}
        />
      );
    case 'resume':
      return (
        <ReceptionVisitResumeModal
          open
          onClose={onClose}
          onResumed={(result) => {
            onNotice(`Đã tiếp tục lượt khám ${result.visitCode} (${result.target}).`);
            onRefresh();
            onClose();
          }}
          onDeferred={(result) => {
            onNotice(`Đã ghi nhận tạm hoãn lượt khám ${result.visitCode}.`);
            onRefresh();
            onClose();
          }}
        />
      );
    case 'coordination':
      return (
        <ReturnCoordinationModal
          open
          onClose={onClose}
          onRecoveryRequired={(visitCode) => {
            onOpenRecovery(visitCode);
          }}
          onEnrolled={(result) => {
            onNotice(`Đã cấp số khám kết luận cho ${result.visitCode}.`);
            onRefresh();
            onClose();
          }}
        />
      );
    case 'recovery':
      return (
        <ClinicalRecoveryModal
          open
          initialVisitCode={dialog.visitCode}
          onClose={onClose}
          onApplied={(message) => {
            onNotice(message);
            onRefresh();
            onClose();
          }}
        />
      );
    case 'journey-slip':
      return (
        <Modal open onClose={onClose} maxWidth="max-w-2xl">
          <div className="p-6">
            <h2 className="mb-4 text-lg font-semibold text-ink">Phiếu hành trình khám</h2>
            <JourneySlipViewer />
          </div>
        </Modal>
      );
    default:
      return null;
  }
}

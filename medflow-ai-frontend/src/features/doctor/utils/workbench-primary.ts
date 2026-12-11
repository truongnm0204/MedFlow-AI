import type { DoctorAssignedQueueEntryDto } from '../types/doctor-assigned-queue.types';
import type { ConsultationWorkspaceResponseDto } from '../types/consultation-workspace.types';
import { PATIENT_NOT_CHECKED_IN_MESSAGE, isEntryCheckedIn } from './doctor-assigned-queue-entry';
import { STEP_NO_DATA_REASON, WORKBENCH_STEPS, type StepGate } from './workbench-step';

export interface WorkbenchPrimaryAction {
  label: string;
  disabledReason: string | null;
  onClick: () => void;
}

/** Lý do khoá nút mở phiên: ưu tiên disabledReason BE, sau đó dữ liệu hàng đợi. */
export function resolveOpenDisabledReason(
  workspace: ConsultationWorkspaceResponseDto | null,
  selectedEntry: DoctorAssignedQueueEntryDto | null,
): string | null {
  if (!workspace) return STEP_NO_DATA_REASON;
  const openAction = workspace.allowedActions.find((action) => action.id === 'open-consultation');
  if (openAction?.disabledReason?.trim()) return openAction.disabledReason.trim();
  if (openAction && !openAction.enabled) {
    return workspace.readOnlyReason?.trim() || STEP_NO_DATA_REASON;
  }
  if (!workspace.canEditClinical && workspace.workspaceState === 'IN_PROGRESS') {
    return workspace.readOnlyReason?.trim() || STEP_NO_DATA_REASON;
  }
  if (selectedEntry && !isEntryCheckedIn(selectedEntry)) {
    return selectedEntry.blockedReason?.trim() || PATIENT_NOT_CHECKED_IN_MESSAGE;
  }
  return null;
}

export interface PrimaryActionInput {
  workspace: ConsultationWorkspaceResponseDto | null;
  viewedStep: number;
  gates: Record<number, StepGate>;
  isAwaitingOpen: boolean;
  openDisabledReason: string | null;
  onOpen: () => void;
  onGoStep: (step: number) => void;
  onSign: () => void;
}

/** Mỗi bước đúng một nút chính; bước 1 chưa mở phiên thì nút là "Bắt đầu khám". */
export function resolvePrimaryAction({
  workspace,
  viewedStep,
  gates,
  isAwaitingOpen,
  openDisabledReason,
  onOpen,
  onGoStep,
  onSign,
}: PrimaryActionInput): WorkbenchPrimaryAction {
  if (!workspace) {
    return {
      label: 'Chọn bệnh nhân',
      disabledReason: STEP_NO_DATA_REASON,
      onClick: () => undefined,
    };
  }
  // Phiên chưa mở (CALLED) thì nút chính luôn là "Bắt đầu khám" ở mọi bước đang xem —
  // lượt khám kết luận (RETURN_CONSULTATION) đã có revision từ lần khám trước nên bước dẫn
  // thường là 4/5 chứ không phải 1; nếu chỉ hiện ở bước 1 thì bác sĩ không bao giờ mở được phiên.
  if (isAwaitingOpen) {
    return { label: 'Bắt đầu khám', disabledReason: openDisabledReason, onClick: onOpen };
  }
  if (viewedStep === WORKBENCH_STEPS.length) {
    return {
      label: 'Xác nhận hoàn tất & khóa bệnh án',
      disabledReason: gates[WORKBENCH_STEPS.length]?.disabledReason ?? null,
      onClick: onSign,
    };
  }
  const nextStep = viewedStep < WORKBENCH_STEPS.length ? viewedStep + 1 : null;
  return {
    label: WORKBENCH_STEPS[(nextStep ?? viewedStep) - 1].nextActionLabel,
    disabledReason: nextStep ? (gates[nextStep]?.disabledReason ?? null) : null,
    onClick: () => {
      if (nextStep) onGoStep(nextStep);
    },
  };
}

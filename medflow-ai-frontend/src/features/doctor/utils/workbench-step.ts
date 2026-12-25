import type {
  ConsultationClinicalContextDto,
  ConsultationWorkspaceActionDto,
  ConsultationWorkspaceResponseDto,
} from '../types/consultation-workspace.types';
import { activeDiagnosticOrders } from './diagnostic-order-status';

export type WorkbenchStepId = 'exam' | 'diagnostic' | 'results' | 'conclusion' | 'sign';

export interface WorkbenchStepDefinition {
  id: WorkbenchStepId;
  label: string;
  /** Nhãn nút chính khi bước kế tiếp là bước này. */
  nextActionLabel: string;
}

export const WORKBENCH_STEPS: readonly WorkbenchStepDefinition[] = [
  { id: 'exam', label: 'Khám', nextActionLabel: 'Bắt đầu khám' },
  { id: 'diagnostic', label: 'Chỉ định CLS', nextActionLabel: 'Chỉ định cận lâm sàng' },
  { id: 'results', label: 'Chờ kết quả', nextActionLabel: 'Xem kết quả cận lâm sàng' },
  { id: 'conclusion', label: 'Kết luận & kê đơn', nextActionLabel: 'Kết luận & kê đơn' },
  { id: 'sign', label: 'Ký', nextActionLabel: 'Ký & hoàn tất' },
] as const;

/** Không đủ dữ liệu thì khoá, không tự suy ra lý do nghiệp vụ. */
export const STEP_NO_DATA_REASON = 'Chưa có dữ liệu để thực hiện';

export const MISSING_VITALS_FOR_DIAGNOSTIC_REASON =
  'Vui lòng ghi nhận số liệu sinh hiệu cho bệnh nhân trước khi chỉ định cận lâm sàng.';

export function hasRecordedVitalSigns(context: ConsultationClinicalContextDto): boolean {
  const hasDoctorRevision =
    context.medicalRecordId !== null &&
    context.medicalRecordId !== undefined &&
    context.currentRevisionNo !== null &&
    context.currentRevisionNo !== undefined &&
    context.currentRevisionNo >= 1;
  if (!hasDoctorRevision) return false;

  const v = context.vitalSigns;
  return (
    v.bpSystolicMmhg !== null ||
    v.bpDiastolicMmhg !== null ||
    v.pulseBpm !== null ||
    v.temperatureC !== null ||
    v.spo2Percent !== null ||
    v.heightCm !== null ||
    v.weightKg !== null
  );
}

export interface StepGate {
  enabled: boolean;
  disabledReason: string | null;
}

/**
 * Khám lâm sàng đã lưu ít nhất một lần: BE đã tạo revision, hoặc đã xác nhận,
 * hoặc BE cho phép ghi chẩn đoán (kết luận) — các tín hiệu độc lập với CLS.
 */
export function hasSavedClinicalExamination(
  workspace: ConsultationWorkspaceResponseDto | null,
): boolean {
  if (!workspace) return false;
  const context = workspace.clinicalContext;
  return (
    (context.currentRevisionNo !== null &&
      context.currentRevisionNo !== undefined &&
      context.currentRevisionNo > 0) ||
    context.isConfirmed === true ||
    workspace.allowedActions.some((action) => action.id === 'record-diagnosis' && action.enabled)
  );
}

const TIMELINE_STEP: Record<string, number> = {
  BOOKED: 1,
  CHECKED_IN: 1,
  CHECK_IN: 1,
  RECEPTION: 1,
  WAITING_EXAM: 1,
  WAITING_CONSULTATION: 1,
  EXAM_1: 1,
  IN_CONSULTATION: 1,
  CLS_PAYMENT: 3,
  CLS_PAYMENT_PENDING: 3,
  CLS: 3,
  CLS_EXECUTION: 3,
  CLS_IN_PROGRESS: 3,
  WAITING_RESULT: 3,
  AWAITING_RESULTS: 3,
  BACK_TO_DOCTOR: 4,
  RETURN_CONSULTATION: 4,
  CONCLUSION_PRESCRIBE: 4,
  PRESCRIPTION_PAYMENT_PENDING: 4,
  PHARMACY_PAYMENT: 5,
  PHARMACY_RECEIVE: 5,
  FOLLOW_UP: 5,
  COMPLETED: 5,
};

function findAction(
  workspace: ConsultationWorkspaceResponseDto | null,
  ids: readonly string[],
): ConsultationWorkspaceActionDto | undefined {
  return workspace?.allowedActions.find((action) => ids.includes(action.id));
}

function workspaceStep(workspace: ConsultationWorkspaceResponseDto | null): number {
  if (!workspace) return 1;
  const context = workspace.clinicalContext;
  const finalized =
    workspace.workspaceState === 'COMPLETED' ||
    context.medicalRecordStatus === 'FINALIZED' ||
    context.diagnoses.some((diagnosis) => diagnosis.isPrimary && diagnosis.status === 'CONFIRMED');
  if (finalized) return 5;

  const hasClinicalRecord = context.currentRevisionNo !== null && context.currentRevisionNo > 0;
  if (!hasClinicalRecord) return 1;
  const allOrders = context.diagnosticOrders ?? [];
  const orders = activeDiagnosticOrders(allOrders);
  // Không có CLS nào: sau khi lưu khám thì kết luận luôn được, không cần qua chỉ định CLS/chờ KQ.
  if (allOrders.length === 0) return 4;
  if (allOrders.length > 0 && orders.length === 0) return 2;
  const resultsReady =
    context.diagnosticSummary.allMandatoryResultsReady ||
    (orders.length > 0 && context.diagnosticSummary.mandatoryPendingCount === 0);
  if (resultsReady) return 4;
  if (orders.length > 0 || context.diagnosticSummary.totalQueueEntries > 0) return 3;
  return 2;
}

/**
 * Bước hiện tại: journey/timeline BE từ giai đoạn CLS; giai đoạn khám dùng workspace để tách
 * Khám / Chỉ định CLS. Ca vừa mở phiên (IN_PROGRESS) CHƯA LƯU khám lâm sàng và chưa chỉ định CLS
 * vào bước 1 "Khám". Ca khám không CLS: khi khám đã lưu (hoặc BE cho phép ghi chẩn đoán) thì được
 * tới bước 4 "Kết luận & kê đơn" — chỉ định CLS chỉ là tuỳ chọn, không bắt buộc đi qua.
 * RETURN_CONSULTATION giữ bước 4/5 vì revision đến từ lần khám trước.
 */
export function resolveWorkbenchStep(
  workspace: ConsultationWorkspaceResponseDto | null,
  timelineCode?: string | null,
): number {
  const ownStep = workspaceStep(workspace);
  if (ownStep === 5) return 5;
  const code = (timelineCode ?? '').trim().toUpperCase();
  const allOrders = workspace?.clinicalContext.diagnosticOrders ?? [];
  const hasActiveOrders = activeDiagnosticOrders(allOrders).length > 0;
  // Kịch bản visit 3014: khám lâm sàng ĐÃ LƯU đủ sinh hiệu thì được tới kết luận dù không CLS.
  // Đã lưu khám = revision > 1 (lưu sau mở phiên), hoặc isConfirmed, hoặc revision 1 mà sinh hiệu
  // đã có số liệu — revision mở phiên tự động chỉ chép lý do đến khám, không có sinh hiệu.
  // Không xét triệu chứng/kết luận text vì chúng có thể đến từ revision mở phiên.
  const revisionNo = workspace?.clinicalContext.currentRevisionNo ?? 0;
  const hasVitalsRecorded = workspace !== null && hasRecordedVitalSigns(workspace.clinicalContext);
  const examCompleted =
    hasSavedClinicalExamination(workspace) &&
    (workspace?.clinicalContext.isConfirmed === true || revisionNo > 1 || hasVitalsRecorded);
  const freshExam =
    workspace !== null &&
    workspace.workspaceState === 'IN_PROGRESS' &&
    ![workspace.visit.status, workspace.queue?.queueType].includes('RETURN_CONSULTATION') &&
    code !== 'RETURN_CONSULTATION' &&
    allOrders.length === 0 &&
    !examCompleted;
  if (freshExam) return 1;
  const journeyStep = TIMELINE_STEP[code];
  // Timeline CLS còn sót không được giữ bước 3 khi không còn chỉ định hoạt động.
  if (journeyStep === 3 && !hasActiveOrders) return ownStep;
  if (journeyStep !== undefined && journeyStep >= 3) return journeyStep;
  return ownStep;
}

export function workbenchStepId(step: number): WorkbenchStepId {
  return WORKBENCH_STEPS[Math.min(Math.max(step, 1), WORKBENCH_STEPS.length) - 1].id;
}

export function workbenchStepFromQuery(value: string | null): number | null {
  switch (value) {
    case 'exam':
      return 1;
    case 'diagnostic':
    case 'diagnostic-orders':
      return 2;
    case 'results':
    case 'diagnostic-results':
      return 3;
    case 'conclusion':
    case 'diagnosis':
    case 'prescription':
      return 4;
    case 'sign':
    case 'complete':
      return 5;
    default:
      return null;
  }
}

function gateFromAction(action: ConsultationWorkspaceActionDto | undefined): StepGate | null {
  if (!action) return null;
  const reason = action.disabledReason?.trim() || null;
  return { enabled: action.enabled && !reason, disabledReason: action.enabled ? null : reason };
}

/** Cổng vào từng bước; lý do khoá lấy nguyên từ action/state BE, thiếu thì dùng câu chung. */
export function resolveStepGate(
  step: number,
  workspace: ConsultationWorkspaceResponseDto | null,
): StepGate {
  if (!workspace) return { enabled: false, disabledReason: STEP_NO_DATA_REASON };

  const context: ConsultationClinicalContextDto = workspace.clinicalContext;
  const orders = activeDiagnosticOrders(context.diagnosticOrders);

  if (step <= 1) return { enabled: true, disabledReason: null };

  if (step === 2) {
    if (orders.length > 0) return { enabled: true, disabledReason: null };
    const actionGate = gateFromAction(
      findAction(workspace, ['create-diagnostic-order', 'create-additional-diagnostic-order']),
    );
    if (actionGate) return actionGate;
    if (!workspace.canEditClinical) {
      return {
        enabled: false,
        disabledReason: workspace.readOnlyReason?.trim() || STEP_NO_DATA_REASON,
      };
    }
    if (!hasRecordedVitalSigns(context)) {
      return {
        enabled: false,
        disabledReason: MISSING_VITALS_FOR_DIAGNOSTIC_REASON,
      };
    }
    return {
      enabled: workspace.workspaceState === 'IN_PROGRESS',
      disabledReason: STEP_NO_DATA_REASON,
    };
  }

  if (step === 3) {
    if (orders.length > 0) return { enabled: true, disabledReason: null };
    return { enabled: false, disabledReason: STEP_NO_DATA_REASON };
  }

  const isVisitFinalized =
    context.medicalRecordStatus === 'FINALIZED' || workspace.workspaceState === 'COMPLETED';

  if (step === 4) {
    if (isVisitFinalized) return { enabled: true, disabledReason: null };
    const actionGate = gateFromAction(findAction(workspace, ['record-diagnosis']));
    if (actionGate) return actionGate;
    if (context.diagnosticSummary.allMandatoryResultsReady || orders.length === 0) {
      return { enabled: workspace.canEditClinical, disabledReason: workspace.readOnlyReason };
    }
    return { enabled: false, disabledReason: STEP_NO_DATA_REASON };
  }

  if (isVisitFinalized) return { enabled: true, disabledReason: null };
  const completeGate = gateFromAction(findAction(workspace, ['complete-visit']));
  if (completeGate) return completeGate;
  return {
    enabled: false,
    disabledReason: workspace.readOnlyReason?.trim() || STEP_NO_DATA_REASON,
  };
}

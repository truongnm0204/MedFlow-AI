import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';

import { useRoleAccess } from '@/features/auth/hooks/use-role-access';
import { useAuthStore } from '@/features/auth/store/auth.store';
import { useVisitTimelineQuery } from '@/features/appointment/hooks/use-visit-timeline';
import { getErrorMessage } from '@/shared/lib/get-error-message';

import { DOCTOR_WORKBENCH_META } from '../data/doctor-mock-data';
import { useDoctorAssignedQueue } from './use-doctor-assigned-queue';
import { useConsultationWorkspace } from './use-consultation-workspace';
import type { DoctorAssignedQueueEntryDto } from '../types/doctor-assigned-queue.types';
import type { ConsultationWorkspaceResponseDto } from '../types/consultation-workspace.types';
import {
  WORKBENCH_STEPS,
  resolveStepGate,
  resolveWorkbenchStep,
  workbenchStepFromQuery,
  type StepGate,
} from '../utils/workbench-step';

export interface WorkbenchData {
  doctorName: string;
  roomLabel: string;
  entries: DoctorAssignedQueueEntryDto[];
  selectedEntry: DoctorAssignedQueueEntryDto | null;
  selectedVisitCode: string;
  selectEntry: (entry: DoctorAssignedQueueEntryDto) => void;
  queueLoading: boolean;
  queueError: string | null;
  refetchQueue: () => void;
  workspace: ConsultationWorkspaceResponseDto | null;
  workspacePending: boolean;
  workspaceError: string | null;
  refetchWorkspace: () => void;
  derivedStep: number;
  viewedStep: number;
  gates: Record<number, StepGate>;
  setViewedStep: (step: number) => void;
  canWriteMedicalRecord: boolean;
  canOrderDiagnostics: boolean;
  clinicalDirty: boolean;
  diagnosisDirty: boolean;
  setClinicalDirty: (dirty: boolean) => void;
  setDiagnosisDirty: (dirty: boolean) => void;
  signFormOpen: boolean;
  setSignFormOpen: (open: boolean) => void;
  refreshAll: () => void;
}

/** Dữ liệu nền của bàn khám: hàng đợi, ca đang chọn, bước và quyền. */
export function useWorkbenchData(explicitPermissions?: readonly string[] | null): WorkbenchData {
  const [searchParams] = useSearchParams();
  const user = useAuthStore((state) => state.user);
  const { hasPermission } = useRoleAccess(explicitPermissions);
  const canWriteMedicalRecord =
    user === null && explicitPermissions === undefined
      ? true
      : hasPermission('MEDICAL_RECORD_WRITE');
  const canOrderDiagnostics =
    user === null && explicitPermissions === undefined ? true : hasPermission('DIAGNOSTIC_ORDER');

  const initialVisit = searchParams.get('visit')?.trim() || '';
  const initialStep =
    workbenchStepFromQuery(searchParams.get('step')) ??
    workbenchStepFromQuery(searchParams.get('tab'));
  const [selectedVisitCode, setSelectedVisitCode] = useState(initialVisit);
  const [manualStep, setManualStep] = useState<number | null>(initialStep);
  const [signFormOpen, setSignFormOpen] = useState(false);
  const [clinicalDirty, setClinicalDirty] = useState(false);
  const [diagnosisDirty, setDiagnosisDirty] = useState(false);

  const queueQuery = useDoctorAssignedQueue();
  const entries = useMemo(
    () => queueQuery.data?.servicePoints.flatMap((point) => point.entries) ?? [],
    [queueQuery.data],
  );
  const preferredEntry = useMemo(
    () =>
      entries.find((entry) => entry.queueGroup === 'IN_PROGRESS') ??
      entries.find((entry) => entry.queueGroup !== 'COMPLETED' && entry.queueGroup !== 'SKIPPED') ??
      entries[0] ??
      null,
    [entries],
  );
  const activeVisitCode = selectedVisitCode || preferredEntry?.visitCode || '';
  const workspaceQuery = useConsultationWorkspace(activeVisitCode);
  const canonicalVisitCode = workspaceQuery.data?.visit.visitCode || activeVisitCode;
  const selectedEntry =
    entries.find(
      (entry) => entry.visitCode === activeVisitCode || entry.visitCode === canonicalVisitCode,
    ) ?? null;
  const timelineQuery = useVisitTimelineQuery(activeVisitCode, 'doctor');
  const workspace = workspaceQuery.data ?? null;
  const timelineCode =
    timelineQuery.data?.stages.find((stage) => stage.state === 'CURRENT')?.code ?? null;
  const derivedStep = resolveWorkbenchStep(workspace, timelineCode);
  const gates = useMemo(() => {
    const result: Record<number, StepGate> = {};
    for (let step = 1; step <= WORKBENCH_STEPS.length; step += 1) {
      result[step] = resolveStepGate(step, workspace);
    }
    return result;
  }, [workspace]);
  // Ca mới mở phiên dừng ở bước 1 (Khám) nên `derivedStep` = 1 dù bước 2 "Chỉ định CLS" đã mở
  // cổng; cho phép tiến đúng một bước khi cổng mở để nút chính không bị kẹt lại.
  const requestedStep = manualStep ?? derivedStep;
  const oneStepForward =
    manualStep !== null && manualStep === derivedStep + 1 && gates[manualStep]?.enabled
      ? manualStep
      : null;
  // Đổi ca/đổi trạng thái làm manualStep cũ rớt lại: bước lùi nhưng cổng đã khoá (vd mở kết luận
  // rồi tạo CLS bắt buộc mới) → không giữ bước đó, quay về bước dẫn thay vì kẹt màn hình mờ.
  const manualValid =
    manualStep !== null && manualStep <= derivedStep && gates[manualStep]?.enabled
      ? manualStep
      : null;
  const clampedStep = Math.min(Math.max(requestedStep, 1), derivedStep);
  // Không giữ bước lùi khi cổng khoá (vd ngược lại bước Khám sau khi đã kết luận): màn đó đọc
  // trạng thái kết luận và che form ghi — rớt về bước dẫn đúng dữ liệu BE.
  const backwardsInvalid =
    clampedStep !== derivedStep && !gates[clampedStep]?.enabled ? derivedStep : clampedStep;
  const viewedStep = oneStepForward ?? manualValid ?? backwardsInvalid;

  const doctorName =
    workspace?.visit.assignedDoctorName?.trim() ||
    user?.fullName?.trim() ||
    DOCTOR_WORKBENCH_META.defaultDoctorName;
  const roomLabel = workspace?.visit.roomCode
    ? `${workspace.visit.roomCode} • ${workspace.visit.departmentName}`
    : `${DOCTOR_WORKBENCH_META.roomCode} • ${DOCTOR_WORKBENCH_META.departmentName}`;

  const selectEntry = (entry: DoctorAssignedQueueEntryDto) => {
    setSelectedVisitCode(entry.visitCode);
    setManualStep(null);
    setSignFormOpen(false);
    setClinicalDirty(false);
    setDiagnosisDirty(false);
  };

  return {
    doctorName,
    roomLabel,
    entries,
    selectedEntry,
    selectedVisitCode: canonicalVisitCode,
    selectEntry,
    queueLoading: queueQuery.isPending,
    queueError: queueQuery.isError
      ? getErrorMessage(queueQuery.error, 'Không thể tải hàng đợi của tôi.')
      : null,
    refetchQueue: () => void queueQuery.refetch(),
    workspace,
    workspacePending: workspaceQuery.isPending,
    workspaceError: workspaceQuery.isError
      ? getErrorMessage(workspaceQuery.error, 'Không thể tải dữ liệu ca khám.')
      : null,
    refetchWorkspace: () => void workspaceQuery.refetch(),
    derivedStep,
    viewedStep,
    gates,
    setViewedStep: setManualStep,
    canWriteMedicalRecord,
    canOrderDiagnostics,
    clinicalDirty,
    diagnosisDirty,
    setClinicalDirty,
    setDiagnosisDirty,
    signFormOpen,
    setSignFormOpen,
    refreshAll: () => {
      void queueQuery.refetch();
      void workspaceQuery.refetch();
      void timelineQuery.refetch();
    },
  };
}

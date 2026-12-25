import { useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { getErrorMessage } from '@/shared/lib/get-error-message';

import { ConsultationCompleteVisitPanel } from './consultation-complete-visit-panel';
import {
  useApproveOverdueReturnResults,
  useCompleteVisit,
} from '../hooks/use-consultation-workspace';
import type {
  ApproveOverdueReturnResultsRequest,
  CompleteVisitRequest,
  ConsultationWorkspaceResponseDto,
} from '../types/consultation-workspace.types';

export interface WorkbenchSignStepProps {
  workspace: ConsultationWorkspaceResponseDto;
  canWriteMedicalRecord: boolean;
  formOpen: boolean;
  onToggleForm: (open: boolean) => void;
  onRefreshWorkspace: () => void;
  onCompleted: () => void;
  onOpenPrescription?: () => void;
}

/** Bước Ký: dùng lại panel hoàn tất lượt khám, giữ nguyên mọi điều kiện chặn của BE. */
export function WorkbenchSignStep({
  workspace,
  canWriteMedicalRecord,
  formOpen,
  onToggleForm,
  onRefreshWorkspace,
  onCompleted,
  onOpenPrescription,
}: WorkbenchSignStepProps) {
  const navigate = useNavigate();
  const completeVisitMutation = useCompleteVisit();
  const approveOverdueMutation = useApproveOverdueReturnResults();
  const [submitError, setSubmitError] = useState<string | null>(null);

  const completeAction = workspace.allowedActions.find(
    (action) => action.id === 'complete-visit' || action.ucCode === 'UC38',
  );
  const canCompleteVisit =
    Boolean(completeAction?.enabled) ||
    (workspace.canEditClinical &&
      workspace.workspaceState === 'IN_PROGRESS' &&
      workspace.clinicalContext.medicalRecordStatus !== 'FINALIZED' &&
      workspace.clinicalContext.diagnosticSummary.allMandatoryResultsReady);

  const handleCompleteVisit = async (payload: CompleteVisitRequest): Promise<boolean> => {
    setSubmitError(null);
    try {
      await completeVisitMutation.mutateAsync({
        idOrCode: workspace.visit.visitCode,
        payload,
      });
      onToggleForm(false);
      onCompleted();
      return true;
    } catch (error) {
      const rawMessage = getErrorMessage(
        error,
        'Không thể hoàn tất lượt khám và khóa hồ sơ bệnh án cho ca khám này.',
      );
      if (rawMessage.includes('OVERDUE_RESULT_SNAPSHOT_MISMATCH')) {
        onRefreshWorkspace();
        setSubmitError('Kết quả đã thay đổi. Vui lòng xem lại trước khi xác nhận');
        return false;
      }
      setSubmitError(rawMessage);
      return false;
    }
  };

  const handleApproveOverdueResults = async (
    payload: ApproveOverdueReturnResultsRequest,
  ): Promise<boolean> => {
    setSubmitError(null);
    try {
      await approveOverdueMutation.mutateAsync({
        idOrCode: workspace.visit.visitCode,
        payload,
      });
      return true;
    } catch (error) {
      const rawMessage = getErrorMessage(
        error,
        'Không thể xác nhận giá trị chuyên môn cho kết quả quá hạn.',
      );
      if (rawMessage.includes('OVERDUE_RESULT_SNAPSHOT_MISMATCH')) {
        onRefreshWorkspace();
        setSubmitError('Kết quả đã thay đổi. Vui lòng xem lại trước khi xác nhận');
        return false;
      }
      setSubmitError(rawMessage);
      return false;
    }
  };

  return (
    <ConsultationCompleteVisitPanel
      workspaceState={workspace.workspaceState}
      visit={workspace.visit}
      clinicalContext={workspace.clinicalContext}
      canCompleteVisit={canCompleteVisit}
      hasWritePermission={canWriteMedicalRecord}
      disabledReason={completeAction?.disabledReason ?? workspace.readOnlyReason}
      expectedStateVersion={workspace.queue?.stateVersion ?? null}
      expectedRevisionNo={workspace.clinicalContext.currentRevisionNo ?? null}
      isSubmitting={completeVisitMutation.isPending}
      submitError={submitError}
      isFormOpen={formOpen}
      onToggleForm={onToggleForm}
      onSubmitCompleteVisit={handleCompleteVisit}
      onApproveOverdueResults={handleApproveOverdueResults}
      isApprovingOverdueResults={approveOverdueMutation.isPending}
      onRefreshWorkspace={onRefreshWorkspace}
      onClearSubmitError={() => setSubmitError(null)}
      onPrintDocument={(doc) =>
        navigate(`/doctor/emr/${encodeURIComponent(workspace.visit.visitCode)}/print?doc=${doc}`)
      }
      onManagePrescription={onOpenPrescription}
    />
  );
}

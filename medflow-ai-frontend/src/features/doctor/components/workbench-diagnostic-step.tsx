import { useState } from 'react';

import { getErrorMessage } from '@/shared/lib/get-error-message';
import { Alert } from '@/shared/ui/alert';

import { ConsultationDiagnosticOrderPanel } from './consultation-diagnostic-order-panel';
import {
  MISSING_VITALS_FOR_DIAGNOSTIC_REASON,
  hasRecordedVitalSigns,
} from '../utils/workbench-step';
import {
  useCompleteClinicalReview,
  useCreateDiagnosticOrder,
  useDiagnosticOrderCatalog,
  useHandoffToDiagnostic,
  useRevalidateDiagnosticOrder,
} from '../hooks/use-consultation-workspace';
import type {
  CompleteClinicalReviewRequest,
  ConsultationWorkspaceResponseDto,
  CreateDiagnosticOrderRequest,
  RevalidateDiagnosticOrderRequest,
} from '../types/consultation-workspace.types';

export interface WorkbenchDiagnosticStepProps {
  workspace: ConsultationWorkspaceResponseDto;
  canOrderDiagnostics: boolean;
  onOpenPaymentQr: () => void;
  onPrintOrders: () => void;
}

/** Bước Chỉ định CLS: tái dùng panel chỉ định + catalog + các mutation hiện có. */
export function WorkbenchDiagnosticStep({
  workspace,
  canOrderDiagnostics,
  onOpenPaymentQr,
  onPrintOrders,
}: WorkbenchDiagnosticStepProps) {
  const visitCode = workspace.visit.visitCode;
  const [formOpen, setFormOpen] = useState(false);
  const [handoffNotice, setHandoffNotice] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const catalogQuery = useDiagnosticOrderCatalog(visitCode);
  const createMutation = useCreateDiagnosticOrder();
  const revalidateMutation = useRevalidateDiagnosticOrder();
  const clinicalReviewMutation = useCompleteClinicalReview();
  const handoffMutation = useHandoffToDiagnostic();

  const orderAction = workspace.allowedActions.find(
    (action) =>
      action.id === 'create-diagnostic-order' ||
      action.id === 'create-additional-diagnostic-order' ||
      action.ucCode === 'UC34',
  );
  const hasVitals = hasRecordedVitalSigns(workspace.clinicalContext);
  const canCreateOrder = orderAction
    ? Boolean(orderAction.enabled)
    : workspace.workspaceState === 'IN_PROGRESS' &&
      workspace.clinicalContext.medicalRecordStatus !== 'FINALIZED' &&
      hasVitals;
  const disabledReason =
    orderAction?.disabledReason ??
    catalogQuery.data?.disabledReason ??
    (!hasVitals && workspace.workspaceState === 'IN_PROGRESS'
      ? MISSING_VITALS_FOR_DIAGNOSTIC_REASON
      : null) ??
    workspace.readOnlyReason ??
    null;
  const existingOrders =
    workspace.clinicalContext.diagnosticOrders ?? catalogQuery.data?.existingOrders ?? [];

  const handleCreate = async (payload: CreateDiagnosticOrderRequest): Promise<boolean> => {
    setSubmitError(null);
    try {
      await createMutation.mutateAsync({ idOrCode: visitCode, payload });
      setFormOpen(false);
      return true;
    } catch (error) {
      setSubmitError(
        getErrorMessage(error, 'Không thể tạo phiếu chỉ định cận lâm sàng cho lượt khám này.'),
      );
      return false;
    }
  };

  const handleRevalidate = async (
    orderIdOrCode: number | string,
    payload: RevalidateDiagnosticOrderRequest,
  ): Promise<boolean> => {
    setSubmitError(null);
    try {
      await revalidateMutation.mutateAsync({ idOrCode: visitCode, orderIdOrCode, payload });
      return true;
    } catch (error) {
      setSubmitError(
        getErrorMessage(error, 'Không thể gia hạn hiệu lực phiếu chỉ định cận lâm sàng.'),
      );
      return false;
    }
  };

  const handleCompleteClinicalReview = async (
    payload: CompleteClinicalReviewRequest,
  ): Promise<boolean> => {
    setSubmitError(null);
    try {
      await clinicalReviewMutation.mutateAsync({ idOrCode: visitCode, payload });
      return true;
    } catch (error) {
      setSubmitError(
        getErrorMessage(error, 'Không thể kết thúc phiên đánh giá lại chỉ định cận lâm sàng.'),
      );
      return false;
    }
  };

  const handleHandoffToDiagnostic = async (): Promise<boolean> => {
    setSubmitError(null);
    setHandoffNotice(null);
    try {
      await handoffMutation.mutateAsync({
        idOrCode: visitCode,
        payload: {
          expectedStateVersion: workspace.queue?.stateVersion ?? null,
        },
      });
      setHandoffNotice(
        'Đã bàn giao bệnh nhân sang phòng cận lâm sàng để lấy số thứ tự và thực hiện CLS.',
      );
      return true;
    } catch (error) {
      setSubmitError(
        getErrorMessage(error, 'Không thể bàn giao lượt khám sang hàng đợi cận lâm sàng lúc này.'),
      );
      return false;
    }
  };

  return (
    <div className="space-y-3">
      <Alert tone="info">
        Chỉ định đã tạo sẽ sang bước thanh toán và thực hiện tại phòng CLS. Bác sĩ không thu tiền
        tại bàn khám.
      </Alert>
      {handoffNotice ? <Alert tone="success">{handoffNotice}</Alert> : null}
      <ConsultationDiagnosticOrderPanel
        existingOrders={existingOrders}
        catalogServices={catalogQuery.data?.services ?? []}
        isCatalogLoading={catalogQuery.isPending}
        catalogError={
          catalogQuery.isError
            ? getErrorMessage(catalogQuery.error, 'Không thể tải danh mục dịch vụ cận lâm sàng.')
            : null
        }
        onRetryCatalog={() => void catalogQuery.refetch()}
        canCreateOrder={canCreateOrder}
        hasOrderPermission={canOrderDiagnostics}
        disabledReason={disabledReason}
        expectedStateVersion={workspace.queue?.stateVersion ?? null}
        isSubmitting={createMutation.isPending}
        submitError={submitError}
        isFormOpen={formOpen}
        onToggleForm={setFormOpen}
        onSubmitOrder={handleCreate}
        onClearSubmitError={() => setSubmitError(null)}
        onOpenVietQrModal={onOpenPaymentQr}
        onPrintDiagnosticOrders={onPrintOrders}
        onRevalidateOrder={handleRevalidate}
        isRevalidatingOrder={revalidateMutation.isPending}
        coordinationPurpose={workspace.queue?.coordinationPurpose ?? null}
        queueStatus={workspace.queue?.status ?? null}
        onCompleteClinicalReview={handleCompleteClinicalReview}
        isCompletingClinicalReview={clinicalReviewMutation.isPending}
        workspaceState={workspace.workspaceState}
        canHandoffToDiagnostic={workspace.canEditClinical}
        onHandoffToDiagnostic={handleHandoffToDiagnostic}
        isHandingOffToDiagnostic={handoffMutation.isPending}
      />
    </div>
  );
}

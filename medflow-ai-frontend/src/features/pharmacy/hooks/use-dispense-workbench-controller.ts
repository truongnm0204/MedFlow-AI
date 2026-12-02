import { useEffect, useMemo } from 'react';

import { getErrorMessage } from '@/shared/lib/get-error-message';
import { useServerToday } from '@/shared/hooks/use-server-today';
import { getHospitalTodayIso } from '@/shared/lib/hospital-date';

import { useDispenseContext } from './use-dispense-workbench';
import { useDispenseQueueParams } from './use-dispense-queue-params';
import { useDispenseStepState } from './use-dispense-step-state';
import { usePrepareDraft } from './use-dispense-workbench-draft';
import { useConfirmMedicineDispense } from './use-pharmacy-workbench';
import {
  buildDispenseSteps,
  contextToPrepareItems,
  findNextOrderCode,
  findStepStatus,
  isGppComplete,
  isPaymentUnpriced,
  paymentLabel,
} from '../dispense-workbench.logic';
import { EMPTY_PAYMENT, type DispensePaymentInfo } from '../types/dispense-workbench.types';
import type { PreparePrescriptionContext } from '../types/prepare-medicine.types';

function proceedReason(
  canProceed: boolean | undefined,
  reason: string | null | undefined,
  loading: boolean,
) {
  if (loading) return 'Đang tải ngữ cảnh cấp phát';
  if (canProceed !== true) return reason || 'Bước chưa sẵn sàng';
  return null;
}

export function useDispenseWorkbenchController() {
  const { todayLabel, shift, now } = useServerToday();
  // BE /pharmacy/dispense-queue bind `DateOnly` -> chỉ gửi ISO yyyy-MM-dd.
  const queue = useDispenseQueueParams(getHospitalTodayIso(now));
  const step = useDispenseStepState(queue.initialStep);
  const contextQuery = useDispenseContext(queue.selectedCode || undefined);

  const context = contextQuery.data;
  const selectedItem =
    queue.queueQuery.data?.items.find((item) => item.prescriptionCode === queue.selectedCode) ??
    null;
  const payment: DispensePaymentInfo = context?.payment ?? selectedItem?.payment ?? EMPTY_PAYMENT;

  const seedItems = useMemo(() => contextToPrepareItems(context), [context]);
  const draftState = usePrepareDraft(queue.selectedCode, seedItems);
  const { items, gppChecks } = draftState;

  const steps = buildDispenseSteps(context?.steps, Boolean(context));
  const reviewStep = findStepStatus(context?.steps, 'review-payment');
  const prepareStep = findStepStatus(context?.steps, 'prepare-fefo');
  const verifyStep = findStepStatus(context?.steps, 'verify-counsel');
  const confirmStep = findStepStatus(context?.steps, 'confirm-dispense');

  const loading = contextQuery.isPending;
  const step1Reason = queue.selectedCode
    ? proceedReason(reviewStep?.canProceed, reviewStep?.disabledReason, loading)
    : 'Chưa chọn đơn thuốc';
  const step2Reason = proceedReason(prepareStep?.canProceed, prepareStep?.disabledReason, loading);
  const step3Reason = queue.selectedCode
    ? (proceedReason(verifyStep?.canProceed, verifyStep?.disabledReason, loading) ??
      (step.scanConfirmed ? null : 'Chưa quét đúng mã đơn'))
    : 'Chưa chọn đơn thuốc';
  const gppComplete = isGppComplete(gppChecks);
  const step4Reason = queue.selectedCode
    ? (proceedReason(confirmStep?.canProceed, confirmStep?.disabledReason, loading) ??
      (gppComplete ? null : 'Chưa tick đủ checklist GPP'))
    : 'Chưa chọn đơn thuốc';

  const lastEnterableStep = steps.reduce((max, item, index) => (item.locked ? max : index + 1), 1);
  const { activeStep, setActiveStep } = step;
  useEffect(() => {
    if (activeStep > lastEnterableStep) setActiveStep(lastEnterableStep);
  }, [activeStep, lastEnterableStep, setActiveStep]);

  const confirmMutation = useConfirmMedicineDispense(queue.selectedCode);

  const prepareView = useMemo<PreparePrescriptionContext | undefined>(() => {
    if (!context && !selectedItem) return undefined;
    const code = context?.prescriptionCode || selectedItem?.prescriptionCode || queue.selectedCode;
    return {
      rxCode: code,
      visitCode: String(context?.visitId ?? selectedItem?.visitId ?? ''),
      patientName: selectedItem?.patientName || 'Chưa cập nhật',
      patientCode: '',
      gender: '—',
      ageLabel: '—',
      doctorName: '—',
      roomLabel: '—',
      primaryDiagnosis: '—',
      secondaryDiagnosis: '',
      criticalAllergy: '',
      paymentBadge: paymentLabel(payment),
      status: context?.status,
      items,
      gppChecks,
      canOverrideFefo: false,
      reservationHoldMinutes: 0,
    };
  }, [context, selectedItem, items, gppChecks, payment, queue.selectedCode]);

  const selectOrder = (code: string) => {
    queue.setSelectedOrder(code);
    draftState.resetDraft();
    step.setReceipt(null);
    step.resetStepState();
  };

  const handleConfirmDispense = async () => {
    if (!items.length || step4Reason || confirmMutation.isPending) return;
    try {
      const result = await confirmMutation.mutateAsync({
        isIdentityVerified: true,
        checksConfirmed: true,
        items: items.map((item) => ({
          prescriptionItemId: item.prescriptionItemId ?? Number(item.id),
          medicineBatchId: item.selectedBatchId ?? null,
          dispensedQuantity: item.pickedQty,
        })),
      });
      step.setReceipt(result);
      const nextCode = findNextOrderCode(queue.queueQuery.data?.items ?? [], queue.selectedCode);
      queue.setSelectedOrder(nextCode ?? '');
      draftState.resetDraft();
      step.resetStepState();
    } catch {
      // Lỗi mutation hiển thị từ confirmMutation.error.
    }
  };

  return {
    todayLabel,
    shift,
    queue: queue.queueQuery,
    tab: queue.tab,
    paymentStatus: queue.paymentStatus,
    keywordInput: queue.keywordInput,
    page: queue.page,
    setTab: queue.changeTab,
    setPaymentStatus: queue.changePaymentStatus,
    setKeywordInput: queue.setKeywordInput,
    setPage: queue.changePage,
    selectedCode: queue.selectedCode,
    selectedItem,
    context,
    contextLoading: loading,
    contextError: contextQuery.isError
      ? getErrorMessage(contextQuery.error, 'Không thể tải ngữ cảnh cấp phát.')
      : undefined,
    prepareView,
    items,
    gppChecks,
    payment,
    isUnpriced: isPaymentUnpriced(payment),
    canCollectPayment: selectedItem?.canCollectPayment ?? false,
    visitId: String(context?.visitId ?? selectedItem?.visitId ?? ''),
    reservation: context?.reservation ?? { active: false, expiresAt: null },
    stockShortages: context?.stock.shortages ?? [],
    activeStep,
    steps,
    step1Reason,
    step2Reason,
    step3Reason,
    step4Reason,
    scanValue: step.scanValue,
    scanConfirmed: step.scanConfirmed,
    scanError: step.scanError,
    counselChecks: step.counselChecks,
    drawerOpen: step.drawerOpen,
    receipt: step.receipt,
    confirmMutation,
    confirmError: confirmMutation.error ? getErrorMessage(confirmMutation.error) : null,
    setActiveStep,
    selectOrder,
    setScanValue: step.setScanValue,
    confirmScan: () => step.confirmScan(context?.prescriptionCode || queue.selectedCode),
    handleToggleCounselCheck: step.handleToggleCounselCheck,
    setDrawerOpen: step.setDrawerOpen,
    setReceipt: step.setReceipt,
    handlePickedQtyChange: draftState.handlePickedQtyChange,
    handleBatchChange: draftState.handleBatchChange,
    handleOverrideReasonChange: draftState.handleOverrideReasonChange,
    handleTogglePrepared: draftState.handleTogglePrepared,
    handleToggleGppCheck: draftState.handleToggleGppCheck,
    handleConfirmDispense,
    refresh: () => {
      void queue.queueQuery.refetch();
      void contextQuery.refetch();
    },
  };
}

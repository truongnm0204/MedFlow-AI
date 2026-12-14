import { useEffect, useMemo } from 'react';

import { getErrorMessage } from '@/shared/lib/get-error-message';
import { useServerToday } from '@/shared/hooks/use-server-today';
import { getHospitalTodayIso } from '@/shared/lib/hospital-date';

import { useDispenseContext } from './use-dispense-workbench';
import { useDispenseQueueParams } from './use-dispense-queue-params';
import { useDispenseStepState } from './use-dispense-step-state';
import { usePrepareDraft } from './use-dispense-workbench-draft';
import {
  useConfirmMedicineDispense,
  usePreparePrescriptionContext,
  useSubmitPreparePrescription,
} from './use-pharmacy-workbench';
import {
  buildDispenseSteps,
  contextToPrepareItems,
  findNextOrderCode,
  findStepStatus,
  isGppComplete,
  isPaymentUnpriced,
  paymentLabel,
  prepareValidationReason,
} from '../dispense-workbench.logic';
import { EMPTY_PAYMENT, type DispensePaymentInfo } from '../types/dispense-workbench.types';
import { isPrepareItemFefoOverride } from '../types/prepare-medicine.types';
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

/**
 * Bước 2 có thể mở khi đã thanh toán (`canEnter`). `canProceed=false` với NOT_PREPARED
 * là trạng thái bình thường trước khi bấm xác nhận soạn — không được biến nó thành
 * khoá chết. Các lý do khác (hết giữ chỗ, thiếu tồn kho, chưa thanh toán) vẫn khoá.
 */
function prepareGateReason(
  step: {
    canEnter: boolean;
    canProceed: boolean;
    disabledReason: string | null;
    disabledReasonCode?: string | null;
  } | null,
): string | null {
  if (!step) return null;
  if (!step.canEnter) return step.disabledReason || 'Bước chưa sẵn sàng';
  if (step.canProceed) return null;
  const code = step.disabledReasonCode?.trim().toUpperCase();
  if (code && code !== 'NOT_PREPARED') return step.disabledReason || 'Bước chưa sẵn sàng';
  if (!code && step.disabledReason && !/chưa xác nhận soạn đủ thuốc/i.test(step.disabledReason)) {
    return step.disabledReason;
  }
  return null;
}

export function useDispenseWorkbenchController() {
  const { todayLabel, shift, now } = useServerToday();
  // BE /pharmacy/dispense-queue bind `DateOnly` -> chỉ gửi ISO yyyy-MM-dd.
  const queue = useDispenseQueueParams(getHospitalTodayIso(now));
  const step = useDispenseStepState(queue.initialStep);
  const contextQuery = useDispenseContext(queue.selectedCode || undefined);
  const prepareQuery = usePreparePrescriptionContext(queue.selectedCode || undefined);
  const prepareMutation = useSubmitPreparePrescription(queue.selectedCode || '');
  const confirmMutation = useConfirmMedicineDispense(queue.selectedCode);

  const context = contextQuery.data;
  const prepareContext = prepareQuery.data;
  const selectedItem =
    queue.queueQuery.data?.items.find((item) => item.prescriptionCode === queue.selectedCode) ??
    null;
  const payment: DispensePaymentInfo = context?.payment ?? selectedItem?.payment ?? EMPTY_PAYMENT;

  // prepare-context là nguồn dữ liệu thật cho usageInstruction/isPrepared/lô đã chọn;
  // dispense-context chỉ là fallback khi endpoint prepare chưa sẵn sàng.
  const seedItems = useMemo(
    () => (prepareContext?.items.length ? prepareContext.items : contextToPrepareItems(context)),
    [context, prepareContext],
  );
  const draftState = usePrepareDraft(queue.selectedCode, seedItems);
  const { items, gppChecks } = draftState;

  const steps = buildDispenseSteps(context?.steps, Boolean(context));
  const reviewStep = findStepStatus(context?.steps, 'review-payment');
  const prepareStep = findStepStatus(context?.steps, 'prepare-fefo');
  const verifyStep = findStepStatus(context?.steps, 'verify-counsel');
  const confirmStep = findStepStatus(context?.steps, 'confirm-dispense');

  const contextLoading = contextQuery.isPending;
  // Context mới là nguồn chính; prepare-context chỉ fallback khi payload context cũ thiếu field.
  const canOverrideFefo = context?.canOverrideFefo ?? prepareContext?.canOverrideFefo ?? false;
  const alreadyPrepared = prepareStep?.canProceed === true;
  const gppComplete = isGppComplete(gppChecks);

  const step1Reason = queue.selectedCode
    ? proceedReason(reviewStep?.canProceed, reviewStep?.disabledReason, contextLoading)
    : 'Chưa chọn đơn thuốc';
  const prepareGate = prepareGateReason(prepareStep);
  const step2Reason = queue.selectedCode
    ? contextLoading
      ? 'Đang tải ngữ cảnh cấp phát'
      : prepareGate
        ? prepareGate
        : prepareQuery.isPending
          ? 'Đang tải dữ liệu soạn thuốc'
          : prepareQuery.isError && seedItems.length === 0
            ? 'Không tải được dữ liệu soạn thuốc'
            : prepareValidationReason(items, gppChecks, canOverrideFefo)
    : 'Chưa chọn đơn thuốc';
  const step3Reason = queue.selectedCode
    ? (proceedReason(verifyStep?.canProceed, verifyStep?.disabledReason, contextLoading) ??
      (step.scanConfirmed ? null : 'Chưa quét đúng mã đơn'))
    : 'Chưa chọn đơn thuốc';
  const step4Reason = queue.selectedCode
    ? (proceedReason(confirmStep?.canProceed, confirmStep?.disabledReason, contextLoading) ??
      (gppComplete ? null : 'Chưa tick đủ checklist GPP') ??
      (step.scanConfirmed ? null : 'Chưa quét đúng mã đơn'))
    : 'Chưa chọn đơn thuốc';

  const lastEnterableStep = steps.reduce((max, item, index) => (item.locked ? max : index + 1), 1);
  const { activeStep, setActiveStep } = step;
  useEffect(() => {
    // Chờ context tải xong rồi mới kẹp step từ URL; nếu kẹp sớm sẽ mất deep-link step=2/4.
    if (!context) return;
    if (activeStep > lastEnterableStep) setActiveStep(lastEnterableStep);
  }, [activeStep, context, lastEnterableStep, setActiveStep]);

  const prepareView = useMemo<PreparePrescriptionContext | undefined>(() => {
    if (prepareContext) return { ...prepareContext, canOverrideFefo };
    if (!context && !selectedItem) return undefined;
    const code = context?.prescriptionCode || selectedItem?.prescriptionCode || queue.selectedCode;
    return {
      rxCode: code,
      visitCode:
        context?.visitCode ||
        String(context?.visitId ?? selectedItem?.visitId ?? selectedItem?.visitCode ?? ''),
      patientName: context?.patient.fullName || selectedItem?.patientName || 'Chưa cập nhật',
      patientCode: context?.patient.patientCode || selectedItem?.patientCode || '—',
      gender: context?.patient.gender || '—',
      ageLabel: context?.patient.age ? `${context.patient.age} tuổi` : '—',
      doctorName: context?.doctorName || selectedItem?.prescribingDoctor || '—',
      roomLabel: context?.departmentRoom || selectedItem?.departmentRoom || '—',
      primaryDiagnosis: '—',
      secondaryDiagnosis: '',
      criticalAllergy: '',
      paymentBadge: paymentLabel(payment),
      status: context?.status,
      items,
      gppChecks,
      canOverrideFefo,
      reservationHoldMinutes: context?.reservation.holdMinutes ?? 0,
    };
  }, [
    canOverrideFefo,
    context,
    gppChecks,
    items,
    payment,
    prepareContext,
    queue.selectedCode,
    selectedItem,
  ]);

  const selectOrder = (code: string) => {
    queue.setSelectedOrder(code);
    draftState.resetDraft();
    step.setReceipt(null);
    step.resetStepState();
  };

  const handlePrepareNext = async () => {
    if (!queue.selectedCode || step2Reason || prepareMutation.isPending || !prepareView) {
      return;
    }
    if (alreadyPrepared) {
      setActiveStep(3);
      return;
    }
    try {
      await prepareMutation.mutateAsync({
        items: items.map((item) => ({
          prescriptionItemId: item.prescriptionItemId ?? Number(item.id),
          medicineBatchId: item.selectedBatchId ?? null,
          batchCode: item.selectedBatchCode || null,
          pickedQuantity: item.pickedQty,
          overrideReason: isPrepareItemFefoOverride(item)
            ? item.overrideReason?.trim() || null
            : null,
        })),
        checksConfirmed: gppComplete ? true : undefined,
        gppChecks: gppChecks.filter((check) => check.checked).map((check) => check.id),
      });
      if (queue.tab === 'CHO_SOAN' || queue.tab === 'DANG_SOAN') {
        queue.changeTab('SAN_SANG_PHAT');
      }
      await Promise.all([
        contextQuery.refetch(),
        prepareQuery.refetch(),
        queue.queueQuery.refetch(),
      ]);
      setActiveStep(3);
    } catch {
      // Lỗi mutation được hiển thị qua prepareError.
    }
  };

  const handleConfirmDispense = async () => {
    if (!items.length || step4Reason || confirmMutation.isPending) return;
    // BE bắt buộc scannedCode (409 SCAN_CODE_REQUIRED): gửi đúng mã đã quét/đối chiếu ở bước 3,
    // không tự điền — thiếu quét thì chặn ngay phía client.
    const scanned = step.scanValue.trim();
    if (!step.scanConfirmed || !scanned) return;
    try {
      const result = await confirmMutation.mutateAsync({
        isIdentityVerified: true,
        checksConfirmed: true,
        scannedCode: scanned,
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
    contextLoading,
    contextError: contextQuery.isError
      ? getErrorMessage(contextQuery.error, 'Không thể tải ngữ cảnh cấp phát.')
      : undefined,
    prepareView,
    items,
    gppChecks,
    payment,
    isUnpriced: isPaymentUnpriced(payment),
    canCollectPayment:
      Boolean(context?.flags.canCollectPayment) || Boolean(selectedItem?.canCollectPayment),
    canOverrideFefo,
    visitId: context?.visitCode || String(context?.visitId ?? selectedItem?.visitId ?? ''),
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
    prepareMutation,
    confirmError: confirmMutation.error ? getErrorMessage(confirmMutation.error) : null,
    prepareError: prepareMutation.error
      ? getErrorMessage(prepareMutation.error, 'Không thể xác nhận soạn thuốc.')
      : prepareQuery.isError && seedItems.length === 0
        ? getErrorMessage(prepareQuery.error, 'Không thể tải dữ liệu soạn thuốc.')
        : null,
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
    handlePrepareNext,
    handleConfirmDispense,
    handlePaymentSettled: () => {
      if (queue.tab === 'CHO_THANH_TOAN') {
        queue.changeTab('CHO_SOAN');
      }
      void queue.queueQuery.refetch();
      void contextQuery.refetch();
      void prepareQuery.refetch();
    },
    refresh: () => {
      void queue.queueQuery.refetch();
      void contextQuery.refetch();
      void prepareQuery.refetch();
    },
  };
}

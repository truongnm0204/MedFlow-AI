import { useState } from 'react';

import { useRoleAccess } from '@/features/auth/hooks/use-role-access';
import { useAuthStore } from '@/features/auth/store/auth.store';
import { useUnsavedChanges } from '@/shared/hooks/use-unsaved-changes';
import { getErrorMessage } from '@/shared/lib/get-error-message';

import {
  blankPrescriptionLine,
  createPrescriptionFormSchema,
  toCreatePrescriptionRequest,
  type PrescriptionLineFormValues,
} from '../schemas/create-prescription.schema';
import {
  useCancelPrescription,
  useConsultationWorkspace,
  useDeleteDraftPrescription,
  useReplacePrescription,
  useSavePrescription,
} from './use-consultation-workspace';
import type { PrescriptionFulfillmentChoice } from '../types/consultation-workspace.types';
import { hasSignificantAllergy } from '../utils/allergy-warning';
import {
  arePrescriptionSnapshotsEqual,
  buildPrescriptionSnapshotFromItems,
  clonePrescriptionSnapshot,
  type PrescriptionFormSnapshot,
} from '../utils/prescription-form';

export function usePrescriptionCompose(
  visitIdOrCode: string,
  explicitPermissions?: readonly string[] | null,
) {
  const user = useAuthStore((state) => state.user);
  const { hasPermission } = useRoleAccess(explicitPermissions);
  const canIssuePrescription =
    user === null && explicitPermissions === undefined ? true : hasPermission('PRESCRIPTION_ISSUE');

  const { data, isLoading, isError, error, refetch } = useConsultationWorkspace(visitIdOrCode);
  const save = useSavePrescription();
  const deleteDraftMutation = useDeleteDraftPrescription();
  const replaceMutation = useReplacePrescription();
  const cancelMutation = useCancelPrescription();

  const [syncedVisitId, setSyncedVisitId] = useState<number | null>(null);
  const [fulfillmentChoice, setFulfillmentChoice] =
    useState<PrescriptionFulfillmentChoice>('HOSPITAL');
  const [items, setItems] = useState<PrescriptionLineFormValues[]>(() => [blankPrescriptionLine()]);
  const [baselineSnapshot, setBaselineSnapshot] = useState<PrescriptionFormSnapshot>(() => ({
    fulfillmentChoice: 'HOSPITAL',
    items: [blankPrescriptionLine()],
  }));
  const [syncedRevisionKey, setSyncedRevisionKey] = useState('');
  const [syncedRxSignature, setSyncedRxSignature] = useState('');
  const [hasBackgroundConflict, setHasBackgroundConflict] = useState(false);
  const [pendingOwnSync, setPendingOwnSync] = useState(false);
  const [isReplacing, setIsReplacing] = useState(false);
  const [replaceReason, setReplaceReason] = useState('');
  const [notice, setNotice] = useState<{
    tone: 'error' | 'info' | 'success';
    message: string;
  } | null>(null);

  const summary = data?.clinicalContext.prescriptionSummary;
  const latestStatus = (summary?.latestPrescriptionStatus ?? '').trim().toUpperCase();
  const isDraftStatus = !latestStatus || latestStatus === 'DRAFT' || latestStatus === 'PENDING';
  const isRecordFinalized = data?.clinicalContext.medicalRecordStatus === 'FINALIZED';
  const hasSavedDraft =
    isDraftStatus && Boolean(summary?.latestPrescriptionId || (summary?.itemCount ?? 0) > 0);
  const hasPostDraftPrescription = Boolean(summary?.latestPrescriptionId) && !isDraftStatus;

  const prescriptionAction = data?.allowedActions.find(
    (action) => action.id === 'create-prescription' || action.ucCode === 'UC37',
  );
  const canSave = Boolean(data) && canIssuePrescription && Boolean(prescriptionAction?.enabled);
  const canModifyOrCancelIssued =
    Boolean(data) &&
    canIssuePrescription &&
    Boolean(summary?.latestPrescriptionId) &&
    !isDraftStatus &&
    (Boolean(summary?.canModifyOrCancelLatest) ||
      (latestStatus === 'CANCELLED' && isRecordFinalized));

  const nextRxSignature = summary
    ? `${summary.latestPrescriptionId ?? 0}:${latestStatus}:${summary.itemCount}:${summary.latestItems?.length ?? 0}`
    : '';

  if (data && data.visit.visitId !== syncedVisitId) {
    const initialSnapshot =
      summary?.latestItems && summary.latestItems.length > 0 && isDraftStatus
        ? buildPrescriptionSnapshotFromItems(summary.latestFulfillmentChoice, summary.latestItems)
        : { fulfillmentChoice: 'HOSPITAL' as const, items: [blankPrescriptionLine()] };

    setSyncedVisitId(data.visit.visitId);
    setFulfillmentChoice(initialSnapshot.fulfillmentChoice);
    setItems(initialSnapshot.items);
    setBaselineSnapshot(clonePrescriptionSnapshot(initialSnapshot));
    setSyncedRevisionKey(
      `${data.clinicalContext.currentRevisionNo ?? 0}:${data.queue?.stateVersion ?? 0}`,
    );
    setSyncedRxSignature(nextRxSignature);
    setHasBackgroundConflict(false);
    setIsReplacing(false);
    setReplaceReason('');
    setNotice(null);
  } else if (data && data.visit.visitId === syncedVisitId) {
    const nextRevisionKey = `${data.clinicalContext.currentRevisionNo ?? 0}:${data.queue?.stateVersion ?? 0}`;
    if (nextRevisionKey !== syncedRevisionKey || nextRxSignature !== syncedRxSignature) {
      setSyncedRevisionKey(nextRevisionKey);
      setSyncedRxSignature(nextRxSignature);
      if (pendingOwnSync) {
        setPendingOwnSync(false);
      } else if (
        summary?.latestItems &&
        summary.latestItems.length > 0 &&
        isDraftStatus &&
        arePrescriptionSnapshotsEqual({ fulfillmentChoice, items }, baselineSnapshot)
      ) {
        const synced = buildPrescriptionSnapshotFromItems(
          summary.latestFulfillmentChoice,
          summary.latestItems,
        );
        setFulfillmentChoice(synced.fulfillmentChoice);
        setItems(synced.items);
        setBaselineSnapshot(clonePrescriptionSnapshot(synced));
      } else if (
        (canSave || isReplacing) &&
        !arePrescriptionSnapshotsEqual({ fulfillmentChoice, items }, baselineSnapshot)
      ) {
        setHasBackgroundConflict(true);
      }
    }
  }

  const isFormEditable = canSave || (canModifyOrCancelIssued && isReplacing);
  const isDirty =
    isFormEditable &&
    !arePrescriptionSnapshotsEqual({ fulfillmentChoice, items }, baselineSnapshot);
  const { isBlocked, confirmNavigation, cancelNavigation } = useUnsavedChanges(isDirty);

  const readOnlyReason = !data
    ? null
    : !canIssuePrescription
      ? 'Tài khoản không có quyền kê đơn thuốc (PRESCRIPTION_ISSUE).'
      : !prescriptionAction?.enabled && !canModifyOrCancelIssued
        ? (summary?.modifyOrCancelDisabledReason ??
          prescriptionAction?.disabledReason ??
          data.readOnlyReason ??
          'Lượt khám hiện không cho phép kê đơn thuốc.')
        : null;

  const primaryDiagnosis =
    data?.clinicalContext.diagnoses.find((item) => item.isPrimary) ??
    data?.clinicalContext.diagnoses[0] ??
    null;
  // Chỉ giữ nguồn dị ứng là dị ứng thật; nguồn mang giá trị phủ định
  // ("Không dị ứng thuốc"...) bị loại để không hiện cảnh báo đỏ sai.
  const patientAllergy = hasSignificantAllergy(data?.patient.allergiesSummary)
    ? data?.patient.allergiesSummary?.trim()
    : null;
  const historyAllergy = hasSignificantAllergy(data?.clinicalContext.relevantHistoryAllergies)
    ? data?.clinicalContext.relevantHistoryAllergies?.trim()
    : null;
  const allergyText = patientAllergy || historyAllergy || null;

  const updateLine = (index: number, patch: Partial<PrescriptionLineFormValues>) => {
    setItems((prev) =>
      prev.map((line, lineIndex) => (lineIndex === index ? { ...line, ...patch } : line)),
    );
  };

  const handleSave = async () => {
    const submittedSnapshot = clonePrescriptionSnapshot({ fulfillmentChoice, items });
    const parsed = createPrescriptionFormSchema.safeParse(submittedSnapshot);
    if (!parsed.success) {
      setNotice({
        tone: 'error',
        message: parsed.error.issues[0]?.message ?? 'Thông tin đơn thuốc chưa hợp lệ.',
      });
      return;
    }
    try {
      setPendingOwnSync(true);
      const saved = await save.mutateAsync({
        idOrCode: visitIdOrCode,
        payload: toCreatePrescriptionRequest(parsed.data, {
          expectedStateVersion: data?.queue?.stateVersion ?? null,
          expectedRevisionNo: data?.clinicalContext.currentRevisionNo ?? null,
        }),
      });
      setBaselineSnapshot(submittedSnapshot);
      setHasBackgroundConflict(false);
      setNotice({
        tone: 'success',
        message: `Đã lưu đơn nháp ${saved.clinicalContext.prescriptionSummary.latestPrescriptionCode ?? ''} (${saved.clinicalContext.prescriptionSummary.itemCount} khoản thuốc). Đơn được phát hành khi hoàn tất lượt khám.`,
      });
    } catch (saveError) {
      setPendingOwnSync(false);
      setNotice({
        tone: 'error',
        message: getErrorMessage(saveError, 'Không thể lưu đơn thuốc. Vui lòng thử lại.'),
      });
    }
  };

  const handleDeleteDraft = async (): Promise<boolean> => {
    try {
      setPendingOwnSync(true);
      await deleteDraftMutation.mutateAsync({
        idOrCode: visitIdOrCode,
        expectedStateVersion: data?.queue?.stateVersion ?? null,
        expectedRevisionNo: data?.clinicalContext.currentRevisionNo ?? null,
      });
      const blank = {
        fulfillmentChoice: 'HOSPITAL' as const,
        items: [blankPrescriptionLine()],
      };
      setFulfillmentChoice(blank.fulfillmentChoice);
      setItems(blank.items);
      setBaselineSnapshot(clonePrescriptionSnapshot(blank));
      setHasBackgroundConflict(false);
      setNotice({
        tone: 'success',
        message: 'Đã xóa đơn thuốc nháp của lượt khám.',
      });
      return true;
    } catch (deleteError) {
      setPendingOwnSync(false);
      setNotice({
        tone: 'error',
        message: getErrorMessage(deleteError, 'Không thể xóa đơn thuốc nháp. Vui lòng thử lại.'),
      });
      return false;
    }
  };

  const startReplaceIssued = () => {
    const sourceRx =
      summary?.latestItems && summary.latestItems.length > 0
        ? summary
        : summary?.prescriptionHistory?.[0]
          ? {
              latestFulfillmentChoice: summary.prescriptionHistory[0].fulfillmentChoice,
              latestItems: summary.prescriptionHistory[0].items,
            }
          : null;

    const snapshot = buildPrescriptionSnapshotFromItems(
      sourceRx?.latestFulfillmentChoice ?? summary?.latestFulfillmentChoice,
      sourceRx?.latestItems,
    );
    setFulfillmentChoice(snapshot.fulfillmentChoice);
    setItems(snapshot.items);
    setBaselineSnapshot(clonePrescriptionSnapshot(snapshot));
    setReplaceReason('');
    setNotice(null);
    setIsReplacing(true);
  };

  const cancelReplaceMode = () => {
    setIsReplacing(false);
    setReplaceReason('');
    setHasBackgroundConflict(false);
  };

  const handleReplacePrescription = async (): Promise<boolean> => {
    const targetRxId = summary?.latestPrescriptionId;
    if (!targetRxId) {
      setNotice({ tone: 'error', message: 'Không xác định được đơn thuốc cần điều chỉnh.' });
      return false;
    }

    const trimmedReason = replaceReason.trim();
    if (
      !trimmedReason ||
      trimmedReason.length > 500 ||
      trimmedReason.includes('<') ||
      trimmedReason.includes('>')
    ) {
      setNotice({
        tone: 'error',
        message: 'Vui lòng nhập lý do điều chỉnh đơn thuốc (1–500 ký tự, không chứa < hoặc >).',
      });
      return false;
    }

    const submittedSnapshot = clonePrescriptionSnapshot({ fulfillmentChoice, items });
    const parsed = createPrescriptionFormSchema.safeParse(submittedSnapshot);
    if (!parsed.success) {
      setNotice({
        tone: 'error',
        message: parsed.error.issues[0]?.message ?? 'Thông tin đơn thuốc thay thế chưa hợp lệ.',
      });
      return false;
    }

    const baseRequest = toCreatePrescriptionRequest(parsed.data, {
      expectedStateVersion: data?.queue?.stateVersion ?? null,
      expectedRevisionNo: data?.clinicalContext.currentRevisionNo ?? null,
    });

    try {
      setPendingOwnSync(true);
      const updated = await replaceMutation.mutateAsync({
        idOrCode: visitIdOrCode,
        prescriptionId: targetRxId,
        payload: {
          items: baseRequest.items,
          fulfillmentChoice: baseRequest.fulfillmentChoice,
          reason: trimmedReason,
          expectedStateVersion: baseRequest.expectedStateVersion,
          expectedRevisionNo: baseRequest.expectedRevisionNo,
        },
      });
      setIsReplacing(false);
      setReplaceReason('');
      setBaselineSnapshot(submittedSnapshot);
      setHasBackgroundConflict(false);
      setNotice({
        tone: 'success',
        message: `Đã phát hành đơn thay thế ${updated.clinicalContext.prescriptionSummary.latestPrescriptionCode ?? ''} và hủy đơn cũ theo audit log.`,
      });
      return true;
    } catch (replaceError) {
      setPendingOwnSync(false);
      setNotice({
        tone: 'error',
        message: getErrorMessage(replaceError, 'Không thể điều chỉnh đơn thuốc. Vui lòng thử lại.'),
      });
      return false;
    }
  };

  const handleCancelPrescription = async (reason: string): Promise<boolean> => {
    const targetRxId = summary?.latestPrescriptionId;
    if (!targetRxId) {
      setNotice({ tone: 'error', message: 'Không xác định được đơn thuốc cần hủy.' });
      return false;
    }

    try {
      setPendingOwnSync(true);
      await cancelMutation.mutateAsync({
        idOrCode: visitIdOrCode,
        prescriptionId: targetRxId,
        payload: {
          reason: reason.trim(),
          expectedStateVersion: data?.queue?.stateVersion ?? null,
          expectedRevisionNo: data?.clinicalContext.currentRevisionNo ?? null,
        },
      });
      setIsReplacing(false);
      setHasBackgroundConflict(false);
      setNotice({
        tone: 'success',
        message: `Đã hủy đơn thuốc ${summary?.latestPrescriptionCode ?? ''} và ghi nhận lý do vào audit log.`,
      });
      return true;
    } catch (cancelError) {
      setPendingOwnSync(false);
      setNotice({
        tone: 'error',
        message: getErrorMessage(cancelError, 'Không thể hủy đơn thuốc. Vui lòng thử lại.'),
      });
      return false;
    }
  };

  return {
    data,
    isLoading,
    isError,
    error,
    refetch,
    save,
    deleteDraftMutation,
    replaceMutation,
    cancelMutation,
    canSave,
    hasSavedDraft,
    hasPostDraftPrescription,
    isDraftStatus,
    isRecordFinalized,
    canModifyOrCancelIssued,
    isReplacing,
    replaceReason,
    setReplaceReason,
    startReplaceIssued,
    cancelReplaceMode,
    fulfillmentChoice,
    setFulfillmentChoice,
    items,
    setItems,
    updateLine,
    readOnlyReason,
    primaryDiagnosis,
    summary,
    allergyText,
    hasBackgroundConflict,
    notice,
    handleSave,
    handleDeleteDraft,
    handleReplacePrescription,
    handleCancelPrescription,
    isBlocked,
    confirmNavigation,
    cancelNavigation,
  };
}

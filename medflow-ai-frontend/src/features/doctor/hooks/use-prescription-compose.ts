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
import { useConsultationWorkspace, useSavePrescription } from './use-consultation-workspace';
import type { PrescriptionFulfillmentChoice } from '../types/consultation-workspace.types';
import { hasSignificantAllergy } from '../utils/allergy-warning';
import {
  arePrescriptionSnapshotsEqual,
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

  const [syncedVisitId, setSyncedVisitId] = useState<number | null>(null);
  const [fulfillmentChoice, setFulfillmentChoice] =
    useState<PrescriptionFulfillmentChoice>('HOSPITAL');
  const [items, setItems] = useState<PrescriptionLineFormValues[]>(() => [blankPrescriptionLine()]);
  const [baselineSnapshot, setBaselineSnapshot] = useState<PrescriptionFormSnapshot>(() => ({
    fulfillmentChoice: 'HOSPITAL',
    items: [blankPrescriptionLine()],
  }));
  const [syncedRevisionKey, setSyncedRevisionKey] = useState('');
  const [hasBackgroundConflict, setHasBackgroundConflict] = useState(false);
  const [pendingOwnSync, setPendingOwnSync] = useState(false);
  const [notice, setNotice] = useState<{
    tone: 'error' | 'info' | 'success';
    message: string;
  } | null>(null);

  const prescriptionAction = data?.allowedActions.find(
    (action) => action.id === 'create-prescription' || action.ucCode === 'UC37',
  );
  const canSave = Boolean(data) && canIssuePrescription && Boolean(prescriptionAction?.enabled);

  if (data && data.visit.visitId !== syncedVisitId) {
    const initialLine = blankPrescriptionLine();
    setSyncedVisitId(data.visit.visitId);
    setItems([initialLine]);
    setFulfillmentChoice('HOSPITAL');
    setBaselineSnapshot({ fulfillmentChoice: 'HOSPITAL', items: [{ ...initialLine }] });
    setSyncedRevisionKey(
      `${data.clinicalContext.currentRevisionNo ?? 0}:${data.queue?.stateVersion ?? 0}`,
    );
    setHasBackgroundConflict(false);
    setNotice(null);
  } else if (data && data.visit.visitId === syncedVisitId) {
    const nextRevisionKey = `${data.clinicalContext.currentRevisionNo ?? 0}:${data.queue?.stateVersion ?? 0}`;
    if (nextRevisionKey !== syncedRevisionKey) {
      setSyncedRevisionKey(nextRevisionKey);
      if (pendingOwnSync) {
        setPendingOwnSync(false);
      } else if (
        canSave &&
        !arePrescriptionSnapshotsEqual({ fulfillmentChoice, items }, baselineSnapshot)
      ) {
        setHasBackgroundConflict(true);
      }
    }
  }

  const isDirty =
    canSave && !arePrescriptionSnapshotsEqual({ fulfillmentChoice, items }, baselineSnapshot);
  const { isBlocked, confirmNavigation, cancelNavigation } = useUnsavedChanges(isDirty);

  const readOnlyReason = !data
    ? null
    : !canIssuePrescription
      ? 'Tài khoản không có quyền kê đơn thuốc (PRESCRIPTION_ISSUE).'
      : !prescriptionAction?.enabled
        ? (prescriptionAction?.disabledReason ??
          data.readOnlyReason ??
          'Lượt khám hiện không cho phép kê đơn thuốc.')
        : null;

  const primaryDiagnosis =
    data?.clinicalContext.diagnoses.find((item) => item.isPrimary) ??
    data?.clinicalContext.diagnoses[0] ??
    null;
  const summary = data?.clinicalContext.prescriptionSummary;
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

  return {
    data,
    isLoading,
    isError,
    error,
    refetch,
    save,
    canSave,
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
    isBlocked,
    confirmNavigation,
    cancelNavigation,
  };
}

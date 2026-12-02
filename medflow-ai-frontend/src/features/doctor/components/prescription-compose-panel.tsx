import { Plus } from 'lucide-react';

import { UnsavedChangesModal } from '@/shared/hooks/use-unsaved-changes';
import { getErrorMessage } from '@/shared/lib/get-error-message';
import { Alert } from '@/shared/ui/alert';
import { Button } from '@/shared/ui/button';
import { Spinner } from '@/shared/ui/spinner';

import { PrescriptionLineCard } from './prescription-line-card';
import { PrescriptionSummarySection } from './prescription-summary-section';
import { usePrescriptionCompose } from '../hooks/use-prescription-compose';
import { blankPrescriptionLine } from '../schemas/create-prescription.schema';
import type { PrescriptionFulfillmentChoice } from '../types/consultation-workspace.types';

const FULFILLMENT_OPTIONS: { value: PrescriptionFulfillmentChoice; label: string }[] = [
  { value: 'HOSPITAL', label: 'Cấp thuốc tại bệnh viện' },
  { value: 'HOSPITAL_PHARMACY', label: 'Nhà thuốc bệnh viện' },
  { value: 'EXTERNAL_PHARMACY', label: 'Nhà thuốc ngoài' },
];

export interface PrescriptionComposePanelProps {
  visitIdOrCode: string;
  explicitPermissions?: readonly string[] | null;
}

/** Toàn bộ bước kê đơn nháp, tách khỏi vỏ trang để dùng lại trong bàn khám. */
export function PrescriptionComposePanel({
  visitIdOrCode,
  explicitPermissions,
}: PrescriptionComposePanelProps) {
  const compose = usePrescriptionCompose(visitIdOrCode, explicitPermissions);
  const {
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
  } = compose;

  if (!visitIdOrCode) return <Alert tone="info">Chưa chọn lượt khám để kê đơn.</Alert>;
  if (isLoading) {
    return (
      <div
        role="status"
        className="flex items-center gap-3 rounded-2xl border border-border bg-white p-6 text-sm text-sub"
      >
        <Spinner />
        <span>Đang tải lượt khám để kê đơn…</span>
      </div>
    );
  }
  if (isError || !data || !summary) {
    return (
      <div className="space-y-3" data-testid="create-prescription-error">
        <Alert tone="error">{getErrorMessage(error, 'Không thể tải lượt khám để kê đơn.')}</Alert>
        <Button type="button" variant="secondary" size="sm" onClick={() => void refetch()}>
          Thử lại
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <PrescriptionSummarySection
        workspace={data}
        primaryDiagnosis={primaryDiagnosis}
        summary={summary}
        allergyText={allergyText}
        readOnlyReason={readOnlyReason}
        backgroundConflict={hasBackgroundConflict}
        notice={notice}
      />

      <section aria-label="Dòng thuốc" className="space-y-3">
        <div className="flex items-end justify-between gap-3">
          <label className="flex flex-col gap-1 text-xs font-semibold text-navy">
            Nơi cấp thuốc
            <select
              value={fulfillmentChoice}
              disabled={!canSave || save.isPending}
              onChange={(event) =>
                setFulfillmentChoice(event.target.value as PrescriptionFulfillmentChoice)
              }
              className="rounded-lg border border-border bg-white px-3 py-2 text-sm text-ink disabled:opacity-60"
            >
              {FULFILLMENT_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={!canSave || save.isPending || items.length >= 20}
            onClick={() => setItems((prev) => [...prev, blankPrescriptionLine()])}
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            Thêm dòng thuốc
          </Button>
        </div>

        {items.map((line, index) => (
          <PrescriptionLineCard
            key={`line-${index}`}
            line={line}
            index={index}
            disabled={!canSave || save.isPending}
            canRemove={items.length > 1}
            onChange={(patch) => updateLine(index, patch)}
            onRemove={() => setItems((prev) => prev.filter((_, lineIndex) => lineIndex !== index))}
          />
        ))}

        {canSave ? (
          <Button
            type="button"
            variant="primary"
            disabled={save.isPending}
            onClick={() => void handleSave()}
          >
            Lưu đơn nháp
          </Button>
        ) : null}
      </section>

      <UnsavedChangesModal open={isBlocked} onStay={cancelNavigation} onLeave={confirmNavigation} />
    </div>
  );
}

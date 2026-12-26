import { FileEdit, History, Plus, Printer, RotateCcw, Trash2, XCircle } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';

import { UnsavedChangesModal } from '@/shared/hooks/use-unsaved-changes';
import { getErrorMessage } from '@/shared/lib/get-error-message';
import { prescriptionStatusLabel } from '@/shared/lib/status-label';
import { Alert } from '@/shared/ui/alert';
import { Badge } from '@/shared/ui/badge';
import { Button } from '@/shared/ui/button';
import { Modal } from '@/shared/ui/modal';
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

const PAYMENT_STATUS_LABEL: Record<string, string> = {
  UNPAID: 'Chưa thanh toán',
  PAID: 'Đã thanh toán',
  PARTIAL: 'Thanh toán một phần',
  UNPRICED: 'Chưa niêm yết giá',
  EXTERNAL: 'Mua ngoài viện',
  CANCELLED: 'Đã hủy phí',
  NOT_COLLECTED: 'Không lĩnh thuốc',
};

function formatFulfillmentLabel(value?: string | null): string {
  const normalized = (value ?? '').trim().toUpperCase();
  const match = FULFILLMENT_OPTIONS.find((opt) => opt.value === normalized);
  return match?.label ?? 'Cấp thuốc tại bệnh viện';
}

export interface PrescriptionComposePanelProps {
  visitIdOrCode: string;
  explicitPermissions?: readonly string[] | null;
}

/** Toàn bộ bước kê đơn nháp + CRUD đơn đã phát hành & lịch sử đơn thuốc. */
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
    deleteDraftMutation,
    replaceMutation,
    cancelMutation,
    canSave,
    hasSavedDraft,
    hasPostDraftPrescription,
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
  } = compose;

  const [isDeleteDraftModalOpen, setDeleteDraftModalOpen] = useState(false);
  const [isCancelModalOpen, setCancelModalOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelError, setCancelError] = useState<string | null>(null);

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

  const latestStatus = (summary.latestPrescriptionStatus ?? '').trim().toUpperCase();
  const isBusy =
    save.isPending ||
    deleteDraftMutation.isPending ||
    replaceMutation.isPending ||
    cancelMutation.isPending;
  const showComposeEditor = canSave || (canModifyOrCancelIssued && isReplacing);
  const isFormEditable = showComposeEditor;
  const activePrintAvailable =
    isRecordFinalized && Boolean(summary.latestPrescriptionId) && latestStatus !== 'CANCELLED';

  const onConfirmDeleteDraft = async () => {
    const ok = await handleDeleteDraft();
    if (ok) setDeleteDraftModalOpen(false);
  };

  const onConfirmCancelIssued = async () => {
    const trimmed = cancelReason.trim();
    if (!trimmed || trimmed.length > 500 || trimmed.includes('<') || trimmed.includes('>')) {
      setCancelError('Vui lòng nhập lý do hủy đơn thuốc (1–500 ký tự, không chứa < hoặc >).');
      return;
    }
    setCancelError(null);
    const ok = await handleCancelPrescription(trimmed);
    if (ok) {
      setCancelModalOpen(false);
      setCancelReason('');
    }
  };

  return (
    <div className="space-y-4">
      <PrescriptionSummarySection
        workspace={data}
        primaryDiagnosis={primaryDiagnosis}
        summary={summary}
        allergyText={allergyText}
        readOnlyReason={readOnlyReason}
        backgroundConflict={hasBackgroundConflict}
        notice={notice}
      />

      {hasPostDraftPrescription && !isReplacing ? (
        <section
          aria-label="Chi tiết đơn thuốc hiện hành"
          className="space-y-3 rounded-2xl border border-border bg-white p-5 shadow-2xs"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h4 className="text-sm font-bold text-navy">
                  Đơn thuốc{' '}
                  <span className="font-mono">{summary.latestPrescriptionCode ?? '—'}</span>
                </h4>
                <Badge tone={latestStatus === 'CANCELLED' ? 'rose' : 'emerald'}>
                  {prescriptionStatusLabel(summary.latestPrescriptionStatus)}
                </Badge>
                {summary.latestPrescriptionPaymentStatus ? (
                  <Badge
                    tone={
                      summary.latestPrescriptionPaymentStatus === 'PAID'
                        ? 'emerald'
                        : summary.latestPrescriptionPaymentStatus === 'CANCELLED'
                          ? 'slate'
                          : 'amber'
                    }
                  >
                    {PAYMENT_STATUS_LABEL[summary.latestPrescriptionPaymentStatus] ??
                      summary.latestPrescriptionPaymentStatus}
                  </Badge>
                ) : null}
                {summary.latestReplacesPrescriptionId ? (
                  <Badge tone="sky">Đơn thay thế</Badge>
                ) : null}
              </div>
              <p className="mt-1 text-xs text-sub">
                Nơi cấp thuốc: {formatFulfillmentLabel(summary.latestFulfillmentChoice)}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {activePrintAvailable ? (
                <>
                  <Link
                    to={`/doctor/emr/${encodeURIComponent(data.visit.visitCode)}/print?doc=rx`}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-primary-dark"
                  >
                    <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>In đơn thuốc</span>
                  </Link>
                  <Link
                    to={`/doctor/emr/${encodeURIComponent(data.visit.visitCode)}/print?doc=all`}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-white px-3 py-1.5 text-xs font-semibold text-navy transition-colors hover:bg-canvas"
                  >
                    <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>In bệnh án &amp; đơn thuốc</span>
                  </Link>
                </>
              ) : null}

              {canModifyOrCancelIssued ? (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={isBusy}
                  onClick={startReplaceIssued}
                >
                  <FileEdit className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>
                    {latestStatus === 'CANCELLED'
                      ? 'Kê đơn thay thế mới'
                      : 'Điều chỉnh / Thay thế đơn'}
                  </span>
                </Button>
              ) : null}

              {canModifyOrCancelIssued && latestStatus === 'ISSUED' ? (
                <Button
                  type="button"
                  variant="danger"
                  size="sm"
                  disabled={isBusy}
                  onClick={() => {
                    setCancelReason('');
                    setCancelError(null);
                    setCancelModalOpen(true);
                  }}
                >
                  <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Hủy đơn thuốc</span>
                </Button>
              ) : null}
            </div>
          </div>

          {summary.latestItems && summary.latestItems.length > 0 ? (
            <div className="overflow-x-auto rounded-xl border border-border">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-border bg-canvas text-[11px] font-bold uppercase text-sub">
                    <th className="px-3 py-2 text-center">STT</th>
                    <th className="px-3 py-2">Thuốc</th>
                    <th className="px-3 py-2 text-center">Số lượng</th>
                    <th className="px-3 py-2">Liều dùng &amp; hướng dẫn</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {summary.latestItems.map((item, idx) => (
                    <tr key={item.itemId}>
                      <td className="px-3 py-2 text-center font-mono text-sub">{idx + 1}</td>
                      <td className="px-3 py-2">
                        <p className="font-semibold text-navy">
                          {item.medicineName}
                          {item.strength ? ` (${item.strength})` : ''}
                        </p>
                      </td>
                      <td className="px-3 py-2 text-center font-mono font-semibold text-ink">
                        {item.prescribedQuantity} {item.dispensingUnit ?? ''}
                      </td>
                      <td className="px-3 py-2 text-ink">
                        {item.doseScheduleText || item.instructions || 'Theo chỉ định bác sĩ'}
                        {item.administrationRoute ? ` • ${item.administrationRoute}` : ''}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </section>
      ) : null}

      {showComposeEditor ? (
        <section aria-label="Dòng thuốc" className="space-y-3">
          {isReplacing ? (
            <div className="space-y-2 rounded-2xl border border-sky-200 bg-sky-50/70 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-bold text-navy">
                    Điều chỉnh / thay thế đơn{' '}
                    <span className="font-mono">{summary.latestPrescriptionCode ?? ''}</span>
                  </p>
                  <p className="text-[11px] text-sub">
                    Hệ thống sẽ tự động hủy đơn cũ và phát hành đơn thay thế mới kèm lưu audit log.
                  </p>
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={isBusy}
                  onClick={cancelReplaceMode}
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Hủy thao tác sửa</span>
                </Button>
              </div>
              <label className="block text-xs font-semibold text-navy">
                Lý do điều chỉnh đơn thuốc <span className="text-rose-600">*</span>
                <textarea
                  rows={2}
                  value={replaceReason}
                  disabled={isBusy}
                  onChange={(e) => setReplaceReason(e.target.value)}
                  placeholder="Ví dụ: Điều chỉnh liều dùng phù hợp kết quả xét nghiệm / đổi sang thuốc phù hợp hơn..."
                  className="mt-1 w-full rounded-lg border border-border bg-white px-3 py-2 text-sm text-ink focus:border-primary focus:outline-none disabled:opacity-60"
                />
              </label>
            </div>
          ) : null}

          <div className="flex flex-wrap items-end justify-between gap-3">
            <label className="flex flex-col gap-1 text-xs font-semibold text-navy">
              Nơi cấp thuốc
              <select
                value={fulfillmentChoice}
                disabled={!isFormEditable || isBusy}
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
              disabled={!isFormEditable || isBusy || items.length >= 20}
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
              disabled={!isFormEditable || isBusy}
              canRemove={items.length > 1}
              onChange={(patch) => updateLine(index, patch)}
              onRemove={() =>
                setItems((prev) => prev.filter((_, lineIndex) => lineIndex !== index))
              }
            />
          ))}

          <div className="flex flex-wrap items-center gap-2">
            {isReplacing ? (
              <Button
                type="button"
                variant="primary"
                disabled={isBusy}
                onClick={() => void handleReplacePrescription()}
              >
                {replaceMutation.isPending ? 'Đang thay thế đơn...' : 'Xác nhận thay thế đơn'}
              </Button>
            ) : canSave ? (
              <>
                <Button
                  type="button"
                  variant="primary"
                  disabled={isBusy}
                  onClick={() => void handleSave()}
                >
                  Lưu đơn nháp
                </Button>
                {hasSavedDraft ? (
                  <Button
                    type="button"
                    variant="danger"
                    disabled={isBusy}
                    onClick={() => setDeleteDraftModalOpen(true)}
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                    <span>Xóa đơn nháp</span>
                  </Button>
                ) : null}
              </>
            ) : null}
          </div>
        </section>
      ) : null}

      {summary.prescriptionHistory && summary.prescriptionHistory.length > 0 ? (
        <section
          aria-label="Lịch sử đơn thuốc của lượt khám"
          className="space-y-2 rounded-2xl border border-border bg-white p-4"
        >
          <div className="flex items-center gap-1.5 text-xs font-bold text-navy">
            <History className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
            <span>Lịch sử đơn thuốc ({summary.prescriptionHistory.length})</span>
          </div>
          <div className="space-y-1.5">
            {summary.prescriptionHistory.map((hist) => (
              <div
                key={hist.prescriptionId}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-canvas/50 px-3 py-2 text-xs"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono font-semibold text-navy">
                    {hist.prescriptionCode ?? `RX-${hist.prescriptionId}`}
                  </span>
                  <Badge
                    tone={
                      hist.status === 'CANCELLED'
                        ? 'rose'
                        : hist.status === 'DRAFT'
                          ? 'amber'
                          : 'emerald'
                    }
                  >
                    {prescriptionStatusLabel(hist.status)}
                  </Badge>
                </div>
                <span className="text-[11px] text-sub">
                  {hist.itemCount} thuốc • {formatFulfillmentLabel(hist.fulfillmentChoice)}
                </span>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      <Modal open={isDeleteDraftModalOpen} onClose={() => setDeleteDraftModalOpen(false)}>
        <div className="space-y-4 p-6">
          <h3 className="text-base font-bold text-navy">Xác nhận xóa đơn thuốc nháp</h3>
          <p className="text-xs text-sub">
            Bạn có chắc chắn muốn xóa đơn nháp{' '}
            <strong className="font-mono text-navy">{summary.latestPrescriptionCode ?? ''}</strong>?
            Thao tác này sẽ xóa toàn bộ danh sách thuốc nháp của lượt khám hiện tại.
          </p>
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={deleteDraftMutation.isPending}
              onClick={() => setDeleteDraftModalOpen(false)}
            >
              Đóng
            </Button>
            <Button
              type="button"
              variant="danger"
              size="sm"
              disabled={deleteDraftMutation.isPending}
              onClick={() => void onConfirmDeleteDraft()}
            >
              {deleteDraftMutation.isPending ? 'Đang xóa...' : 'Xác nhận xóa nháp'}
            </Button>
          </div>
        </div>
      </Modal>

      <Modal open={isCancelModalOpen} onClose={() => setCancelModalOpen(false)}>
        <div className="space-y-4 p-6">
          <h3 className="text-base font-bold text-navy">Xác nhận hủy đơn thuốc đã phát hành</h3>
          <p className="text-xs text-sub">
            Đơn{' '}
            <strong className="font-mono text-navy">{summary.latestPrescriptionCode ?? ''}</strong>{' '}
            sẽ được chuyển sang trạng thái <strong>Đã hủy</strong>, hủy khoản phí thuốc chưa thanh
            toán và lưu đầy đủ lý do vào audit log.
          </p>
          {cancelError ? <Alert tone="error">{cancelError}</Alert> : null}
          <label className="block text-xs font-semibold text-navy">
            Lý do hủy đơn thuốc <span className="text-rose-600">*</span>
            <textarea
              rows={3}
              value={cancelReason}
              disabled={cancelMutation.isPending}
              onChange={(e) => setCancelReason(e.target.value)}
              placeholder="Nhập lý do hủy đơn thuốc..."
              className="mt-1 w-full rounded-lg border border-border bg-white px-3 py-2 text-sm text-ink focus:border-primary focus:outline-none"
            />
          </label>
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={cancelMutation.isPending}
              onClick={() => setCancelModalOpen(false)}
            >
              Đóng
            </Button>
            <Button
              type="button"
              variant="danger"
              size="sm"
              disabled={cancelMutation.isPending}
              onClick={() => void onConfirmCancelIssued()}
            >
              {cancelMutation.isPending ? 'Đang hủy đơn...' : 'Xác nhận hủy đơn'}
            </Button>
          </div>
        </div>
      </Modal>

      <UnsavedChangesModal open={isBlocked} onStay={cancelNavigation} onLeave={confirmNavigation} />
    </div>
  );
}

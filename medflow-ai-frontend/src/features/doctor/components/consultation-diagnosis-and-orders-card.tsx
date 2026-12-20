import { FlaskConical, Pill, Stethoscope } from 'lucide-react';

import { prescriptionStatusLabel } from '@/shared/lib/status-label';
import { Badge } from '@/shared/ui/badge';
import { Card, CardContent, CardHeader } from '@/shared/ui/card';

import { ConsultationDiagnosticOrderPanel } from './consultation-diagnostic-order-panel';
import type {
  CompleteClinicalReviewRequest,
  ConsultationDiagnosisItemDto,
  ConsultationDiagnosticOrderDto,
  ConsultationDiagnosticSummaryDto,
  ConsultationPrescriptionSummaryDto,
  CreateDiagnosticOrderRequest,
  DiagnosticServiceCatalogItemDto,
  RevalidateDiagnosticOrderRequest,
} from '../types/consultation-workspace.types';

export interface ConsultationDiagnosisAndOrdersCardProps {
  diagnoses: ConsultationDiagnosisItemDto[];
  diagnosticSummary: ConsultationDiagnosticSummaryDto;
  prescriptionSummary: ConsultationPrescriptionSummaryDto;
  diagnosticOrders?: ConsultationDiagnosticOrderDto[];
  catalogServices?: DiagnosticServiceCatalogItemDto[];
  isCatalogLoading?: boolean;
  catalogError?: string | null;
  onRetryCatalog?: () => void;
  canCreateDiagnosticOrder?: boolean;
  hasDiagnosticOrderPermission?: boolean;
  diagnosticDisabledReason?: string | null;
  expectedStateVersion?: number | null;
  isCreatingDiagnosticOrder?: boolean;
  diagnosticOrderSubmitError?: string | null;
  isDiagnosticOrderFormOpen?: boolean;
  onToggleDiagnosticOrderForm?: (open: boolean) => void;
  onSubmitDiagnosticOrder?: (
    payload: CreateDiagnosticOrderRequest,
  ) => Promise<boolean | void> | boolean | void;
  onClearDiagnosticOrderSubmitError?: () => void;
  onOpenVietQrModal?: () => void;
  onPrintDiagnosticOrders?: () => void;
  onRevalidateDiagnosticOrder?: (
    orderIdOrCode: number | string,
    payload: RevalidateDiagnosticOrderRequest,
  ) => Promise<boolean | void> | boolean | void;
  isRevalidatingDiagnosticOrder?: boolean;
  coordinationPurpose?: string | null;
  queueStatus?: string | null;
  onCompleteClinicalReview?: (
    payload: CompleteClinicalReviewRequest,
  ) => Promise<boolean | void> | boolean | void;
  isCompletingClinicalReview?: boolean;
  workspaceState?: string | null;
  canHandoffToDiagnostic?: boolean;
  onHandoffToDiagnostic?: () => Promise<boolean | void> | boolean | void;
  isHandingOffToDiagnostic?: boolean;
}

export function ConsultationDiagnosisAndOrdersCard({
  diagnoses,
  diagnosticSummary,
  prescriptionSummary,
  diagnosticOrders = [],
  catalogServices = [],
  isCatalogLoading = false,
  catalogError = null,
  onRetryCatalog,
  canCreateDiagnosticOrder = false,
  hasDiagnosticOrderPermission = true,
  diagnosticDisabledReason = null,
  expectedStateVersion = null,
  isCreatingDiagnosticOrder = false,
  diagnosticOrderSubmitError = null,
  isDiagnosticOrderFormOpen,
  onToggleDiagnosticOrderForm,
  onSubmitDiagnosticOrder,
  onClearDiagnosticOrderSubmitError,
  onOpenVietQrModal,
  onPrintDiagnosticOrders,
  onRevalidateDiagnosticOrder,
  isRevalidatingDiagnosticOrder = false,
  coordinationPurpose = null,
  queueStatus = null,
  onCompleteClinicalReview,
  isCompletingClinicalReview = false,
  workspaceState = null,
  canHandoffToDiagnostic = true,
  onHandoffToDiagnostic,
  isHandingOffToDiagnostic = false,
}: ConsultationDiagnosisAndOrdersCardProps) {
  return (
    <Card>
      <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Stethoscope className="h-4 w-4 text-primary" aria-hidden="true" />
          <div>
            <h3 className="text-sm font-bold text-navy">
              Chẩn đoán ICD-10, Cận lâm sàng & Đơn thuốc
            </h3>
            <p className="text-[11px] text-sub">
              Tổng hợp chẩn đoán hiện tại, trạng thái hàng đợi CLS và đơn thuốc ngoại trú
            </p>
          </div>
        </div>
        <Badge tone={diagnosticSummary.allMandatoryResultsReady ? 'emerald' : 'amber'}>
          {diagnosticSummary.allMandatoryResultsReady
            ? 'Đủ điều kiện kết luận CLS'
            : `Chờ ${diagnosticSummary.openQueueEntries} kết quả CLS`}
        </Badge>
      </CardHeader>

      <CardContent className="space-y-5">
        <div>
          <div className="text-xs font-bold text-navy mb-2">Danh sách chẩn đoán ICD-10</div>
          {diagnoses.length === 0 ? (
            <div className="rounded-xl bg-canvas border border-border px-4 py-5 text-center text-xs text-sub">
              Chưa ghi nhận chẩn đoán ICD-10 cho lượt khám này.
            </div>
          ) : (
            <div className="space-y-2">
              {diagnoses.map((diag) => (
                <div
                  key={diag.id}
                  className="rounded-xl bg-canvas border border-border p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                >
                  <div className="space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-md bg-primary/10 text-primary px-2 py-0.5 font-mono font-extrabold">
                        {diag.code}
                      </span>
                      <span className="font-bold text-navy">{diag.name}</span>
                      <Badge tone={diag.isPrimary ? 'sky' : 'slate'}>
                        {diag.isPrimary ? 'Bệnh chính' : 'Bệnh kèm theo'}
                      </Badge>
                    </div>
                    {diag.clinicalDiagnosis && (
                      <div className="text-sub">Chẩn đoán lâm sàng: {diag.clinicalDiagnosis}</div>
                    )}
                  </div>
                  <Badge tone={diag.status === 'CONFIRMED' ? 'emerald' : 'amber'}>
                    {diag.status === 'CONFIRMED' ? 'Chẩn đoán xác định' : 'Chẩn đoán sơ bộ'}
                  </Badge>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          <div className="rounded-xl bg-canvas border border-border p-3.5 space-y-2">
            <div className="flex items-center justify-between">
              <div className="font-bold text-navy flex items-center gap-1.5">
                <FlaskConical className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                <span>Tóm tắt Cận lâm sàng (CLS)</span>
              </div>
              <Badge tone={diagnosticSummary.openQueueEntries > 0 ? 'amber' : 'emerald'}>
                {diagnosticSummary.completedQueueEntries}/{diagnosticSummary.totalQueueEntries} hoàn
                tất
              </Badge>
            </div>
            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="rounded-lg bg-white border border-border p-2">
                <div className="text-[10px] text-sub">Tổng phiếu</div>
                <div className="font-mono text-sm font-extrabold text-navy">
                  {diagnosticSummary.totalDiagnosticOrders}
                </div>
              </div>
              <div className="rounded-lg bg-white border border-border p-2">
                <div className="text-[10px] text-sub">Đang chờ</div>
                <div className="font-mono text-sm font-extrabold text-amber-700">
                  {diagnosticSummary.openQueueEntries}
                </div>
              </div>
              <div className="rounded-lg bg-white border border-border p-2">
                <div className="text-[10px] text-sub">Đã có KQ</div>
                <div className="font-mono text-sm font-extrabold text-emerald-700">
                  {diagnosticSummary.completedQueueEntries}
                </div>
              </div>
            </div>
          </div>

          <div className="rounded-xl bg-canvas border border-border p-3.5 space-y-2">
            <div className="flex items-center justify-between">
              <div className="font-bold text-navy flex items-center gap-1.5">
                <Pill className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                <span>Đơn thuốc ngoại trú</span>
              </div>
              <Badge tone={prescriptionSummary.totalPrescriptions > 0 ? 'emerald' : 'slate'}>
                {prescriptionSummary.totalPrescriptions > 0
                  ? `${prescriptionSummary.totalPrescriptions} đơn thuốc`
                  : 'Chưa kê đơn'}
              </Badge>
            </div>
            {prescriptionSummary.latestPrescriptionCode ? (
              <div className="rounded-lg bg-white border border-border p-2.5 space-y-1">
                <div className="flex items-center justify-between">
                  <span className="font-mono font-bold text-navy">
                    {prescriptionSummary.latestPrescriptionCode}
                  </span>
                  <span className="font-mono text-[11px] text-sub">
                    {prescriptionSummary.itemCount} khoản thuốc
                  </span>
                </div>
                <div className="text-[11px] text-sub">
                  Trạng thái:{' '}
                  <strong>
                    {prescriptionStatusLabel(prescriptionSummary.latestPrescriptionStatus)}
                  </strong>
                </div>
              </div>
            ) : (
              <div className="rounded-lg bg-white border border-border p-3 text-sub">
                Chưa có đơn thuốc nào được phát hành cho lượt khám này.
              </div>
            )}
          </div>
        </div>

        {(diagnosticSummary.reviewRequiredCount ?? 0) > 0 && (
          <div className="rounded-xl border border-rose-200 bg-rose-50/70 px-3.5 py-2.5 text-xs text-rose-900">
            <strong>Cần bác sĩ xem xét lại:</strong> Có {diagnosticSummary.reviewRequiredCount} chỉ
            định cận lâm sàng bắt buộc bị gián đoạn kỹ thuật hoặc bệnh nhân đề nghị xem xét lại. Vui
            lòng hủy lâm sàng hoặc chỉ định thay thế trước khi kết luận.
          </div>
        )}

        <ConsultationDiagnosticOrderPanel
          existingOrders={diagnosticOrders}
          catalogServices={catalogServices}
          isCatalogLoading={isCatalogLoading}
          catalogError={catalogError}
          onRetryCatalog={onRetryCatalog}
          canCreateOrder={canCreateDiagnosticOrder}
          hasOrderPermission={hasDiagnosticOrderPermission}
          disabledReason={diagnosticDisabledReason}
          expectedStateVersion={expectedStateVersion}
          isSubmitting={isCreatingDiagnosticOrder}
          submitError={diagnosticOrderSubmitError}
          isFormOpen={isDiagnosticOrderFormOpen}
          onToggleForm={onToggleDiagnosticOrderForm}
          onSubmitOrder={onSubmitDiagnosticOrder}
          onClearSubmitError={onClearDiagnosticOrderSubmitError}
          onOpenVietQrModal={onOpenVietQrModal}
          onPrintDiagnosticOrders={onPrintDiagnosticOrders}
          onRevalidateOrder={onRevalidateDiagnosticOrder}
          isRevalidatingOrder={isRevalidatingDiagnosticOrder}
          coordinationPurpose={coordinationPurpose}
          queueStatus={queueStatus}
          onCompleteClinicalReview={onCompleteClinicalReview}
          isCompletingClinicalReview={isCompletingClinicalReview}
          workspaceState={workspaceState}
          canHandoffToDiagnostic={canHandoffToDiagnostic}
          onHandoffToDiagnostic={onHandoffToDiagnostic}
          isHandingOffToDiagnostic={isHandingOffToDiagnostic}
        />
      </CardContent>
    </Card>
  );
}

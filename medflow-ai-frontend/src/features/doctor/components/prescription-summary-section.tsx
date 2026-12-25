import { prescriptionStatusLabel } from '@/shared/lib/status-label';
import { Alert } from '@/shared/ui/alert';
import { Badge } from '@/shared/ui/badge';

import type {
  ConsultationDiagnosisItemDto,
  ConsultationPrescriptionSummaryDto,
  ConsultationWorkspaceResponseDto,
} from '../types/consultation-workspace.types';

export interface PrescriptionSummarySectionProps {
  workspace: ConsultationWorkspaceResponseDto;
  primaryDiagnosis: ConsultationDiagnosisItemDto | null;
  summary: ConsultationPrescriptionSummaryDto;
  allergyText: string | null;
  readOnlyReason: string | null;
  backgroundConflict: boolean;
  notice: { tone: 'error' | 'info' | 'success'; message: string } | null;
}

/** Phần đầu màn kê đơn: định danh bệnh nhân, chẩn đoán chính, đơn hiện có và cảnh báo. */
export function PrescriptionSummarySection({
  workspace,
  primaryDiagnosis,
  summary,
  allergyText,
  readOnlyReason,
  backgroundConflict,
  notice,
}: PrescriptionSummarySectionProps) {
  return (
    <>
      <section
        aria-label="Thông tin bệnh nhân và đơn hiện có"
        className="space-y-3 rounded-2xl border border-border bg-white p-5 shadow-2xs"
      >
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-base font-bold text-navy">{workspace.patient.fullName}</p>
          <span className="text-xs text-sub">
            {workspace.patient.patientCode} • {workspace.patient.genderLabel}
            {workspace.patient.age !== null ? ` • ${workspace.patient.age} tuổi` : ''}
          </span>
          <Badge tone={summary.itemCount > 0 ? 'sky' : 'slate'}>
            {summary.latestPrescriptionStatus
              ? prescriptionStatusLabel(summary.latestPrescriptionStatus)
              : 'Chưa có đơn'}
          </Badge>
        </div>
        <p className="text-xs text-sub">
          Chẩn đoán chính:{' '}
          <strong className="text-navy">
            {primaryDiagnosis
              ? `${primaryDiagnosis.code} — ${primaryDiagnosis.name}`
              : 'Chưa ghi nhận'}
          </strong>
        </p>
        {allergyText ? <Alert tone="warning">Cảnh báo dị ứng: {allergyText}</Alert> : null}
        {summary.itemCount > 0 ? (
          <Alert tone="info">
            Đơn{' '}
            <span className="font-mono font-semibold">{summary.latestPrescriptionCode ?? ''}</span>{' '}
            đang ở trạng thái {prescriptionStatusLabel(summary.latestPrescriptionStatus)} với{' '}
            {summary.itemCount} khoản thuốc.
            {(summary.latestPrescriptionStatus ?? '').toUpperCase() === 'DRAFT'
              ? ' Lưu lại sẽ cập nhật các dòng của đơn nháp này.'
              : ''}
          </Alert>
        ) : (
          <p className="text-xs text-sub">
            {summary.latestPrescriptionStatus?.toUpperCase() === 'CANCELLED'
              ? `Đơn thuốc gần nhất (${summary.latestPrescriptionCode ?? ''}) đã được hủy.`
              : 'Kê đơn tạo hoặc thay đơn nháp DRAFT. Phát hành ISSUED khi hoàn tất lượt khám.'}
          </p>
        )}
      </section>

      {backgroundConflict ? (
        <Alert tone="warning">
          Hồ sơ lượt khám vừa được cập nhật trên máy chủ. Nội dung đơn thuốc bạn đang nhập vẫn được
          giữ nguyên; vui lòng kiểm tra lại trước khi lưu.
        </Alert>
      ) : null}
      {readOnlyReason ? <Alert tone="info">{readOnlyReason}</Alert> : null}
      {notice ? <Alert tone={notice.tone}>{notice.message}</Alert> : null}
    </>
  );
}

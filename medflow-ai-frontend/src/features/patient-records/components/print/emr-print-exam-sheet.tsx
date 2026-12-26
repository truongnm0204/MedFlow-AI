import type { PatientMedicalRecordDetail } from '../../types/patient-records.types';
import { formatEmrDateVn, getGenderLabelVi } from '../../utils/emr-format';
import { buildPrintVitalCells, calcAgeYears } from '../../utils/emr-print-format';

import {
  EmrPrintSectionTitle,
  EmrPrintSheetFrame,
  type EmrPaperSize,
} from './emr-print-sheet-frame';

interface EmrPrintExamSheetProps {
  detail: PatientMedicalRecordDetail;
  paper: EmrPaperSize;
  zoom: number;
  pageLabel: string;
}

function Row({ label, value }: { label: string; value: string | null | undefined }) {
  if (!value || !value.trim()) return null;
  return (
    <p>
      <span className="font-semibold text-slate-800">{label}:</span>{' '}
      <span className="whitespace-pre-line text-slate-900">{value}</span>
    </p>
  );
}

/** Tờ 1 — Phiếu kết quả khám bệnh ngoại trú (dữ liệu thật của hồ sơ, không bịa). */
export function EmrPrintExamSheet({ detail, paper, zoom, pageLabel }: EmrPrintExamSheetProps) {
  const age = calcAgeYears(detail.dateOfBirth, detail.visitDate);
  const dobText = detail.dateOfBirth
    ? `${formatEmrDateVn(detail.dateOfBirth)}${age !== null ? ` (${age} tuổi)` : ''}`
    : '—';
  const primary = detail.diagnoses.filter((d) => d.isPrimary);
  const secondary = detail.diagnoses.filter((d) => !d.isPrimary);
  const advice = detail.dischargeInstructions ?? detail.followUpInstructions ?? null;
  const place = [detail.departmentName, detail.roomName].filter(Boolean).join(' • ');

  return (
    <EmrPrintSheetFrame
      paper={paper}
      zoom={zoom}
      hospitalName={detail.hospitalName ?? 'Hệ thống Y tế MedFlow'}
      hospitalSubline={place || null}
      codeLines={[
        { label: 'Mã ca khám', value: detail.visitCode ?? `VIS-${detail.visitId}` },
        { label: 'Mã BN', value: detail.patientCode ?? '—' },
      ]}
      codeCaption="Tra cứu EMR"
      qrValue={detail.recordCode}
      title="PHIẾU KẾT QUẢ KHÁM BỆNH NGOẠI TRÚ"
      subtitle="(Chế độ Khám Ngoại trú Tự nguyện - Không áp dụng BHYT)"
      footerNote="In từ hệ thống MedFlowAI EMR"
      pageLabel={`Mã hồ sơ: ${detail.recordCode} • ${pageLabel}`}
      signDate={`Ngày ${formatEmrDateVn(detail.finalizedAt ?? detail.visitDate)}`}
      signRole="Bác sĩ khám bệnh"
      signName={detail.doctorName ?? '—'}
      verifiedLabel={detail.finalizedAt ? 'Hồ sơ đã khóa xác thực' : null}
    >
      <section className="mb-4">
        <EmrPrintSectionTitle>I. Thông tin hành chính người bệnh</EmrPrintSectionTitle>
        <div className="grid grid-cols-2 gap-x-6 gap-y-1.5 px-1 text-sm">
          <div>
            <span className="text-slate-600">Họ và tên:</span>{' '}
            <span className="font-bold uppercase text-slate-900">{detail.patientName}</span>
          </div>
          <div>
            <span className="text-slate-600">Ngày sinh:</span>{' '}
            <span className="font-medium text-slate-900">
              {dobText} • {getGenderLabelVi(detail.gender)}
            </span>
          </div>
          <div>
            <span className="text-slate-600">Mã bệnh nhân:</span>{' '}
            <span className="font-mono font-medium text-slate-900">
              {detail.patientCode ?? '—'}
            </span>
          </div>
          <div>
            <span className="text-slate-600">Ngày khám:</span>{' '}
            <span className="font-medium text-slate-900">{formatEmrDateVn(detail.visitDate)}</span>
          </div>
          <div>
            <span className="text-slate-600">Số CCCD/Định danh:</span>{' '}
            <span className="font-mono font-medium text-slate-900">
              {detail.identificationMasked ?? '—'}
            </span>
          </div>
          <div>
            <span className="text-slate-600">Số điện thoại:</span>{' '}
            <span className="font-mono font-medium text-slate-900">
              {detail.patientPhone ?? '—'}
            </span>
          </div>
          {detail.bloodType && (
            <div>
              <span className="text-slate-600">Nhóm máu:</span>{' '}
              <span className="font-medium text-slate-900">{detail.bloodType}</span>
            </div>
          )}
          {detail.specialtyName && (
            <div>
              <span className="text-slate-600">Chuyên khoa:</span>{' '}
              <span className="font-medium text-slate-900">{detail.specialtyName}</span>
            </div>
          )}
          <div className="col-span-2">
            <span className="text-slate-600">Địa chỉ cư trú:</span>{' '}
            <span className="font-medium text-slate-900">{detail.patientAddress ?? '—'}</span>
          </div>
        </div>
      </section>

      <section className="mb-4">
        <EmrPrintSectionTitle>II. Chỉ số sinh hiệu &amp; khám lâm sàng</EmrPrintSectionTitle>
        <div className="mb-3 grid grid-cols-5 gap-2">
          {buildPrintVitalCells(detail.vitalSigns).map((cell) => (
            <div
              key={cell.label}
              className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5"
            >
              <p className="text-[11px] text-slate-600">{cell.label}</p>
              <p className="mt-0.5 font-mono text-xs font-bold text-slate-900">{cell.value}</p>
            </div>
          ))}
        </div>
        <div className="space-y-1.5 px-1 text-sm">
          <Row label="Lý do khám" value={detail.reasonForVisit ?? detail.presentingComplaint} />
          <Row label="Bệnh sử" value={detail.symptomHistory} />
          <Row label="Tiền sử & dị ứng" value={detail.relevantHistoryAllergies} />
          <Row label="Kết quả khám lâm sàng" value={detail.clinicalFindings} />
        </div>
      </section>

      <section className="mb-4">
        <EmrPrintSectionTitle>III. Kết quả cận lâm sàng (tóm tắt)</EmrPrintSectionTitle>
        {detail.diagnosticOrders.length === 0 ? (
          <p className="px-1 text-sm text-slate-600">Không có chỉ định cận lâm sàng.</p>
        ) : (
          <ul className="list-inside list-disc space-y-1.5 px-1 text-sm text-slate-900">
            {detail.diagnosticOrders.map((o) => (
              <li key={o.orderId}>
                <span className="font-semibold">{o.serviceName}:</span>{' '}
                {o.conclusionSummary ?? (o.isResultPublished ? 'Đã có kết quả' : 'Chưa có kết quả')}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="mb-2">
        <EmrPrintSectionTitle>
          IV. Chẩn đoán xác định (ICD-10) &amp; hướng điều trị
        </EmrPrintSectionTitle>
        <div className="space-y-1.5 px-1 text-sm">
          {primary.map((d) => (
            <p key={d.diagnosisId}>
              <span className="font-semibold text-slate-800">Bệnh chính: </span>
              <span className="rounded border border-sky-200 bg-sky-50 px-1.5 py-0.5 font-mono text-xs font-bold text-primary">
                {d.icd10Code}
              </span>
              <span className="font-semibold text-slate-900">
                {' '}
                - {d.clinicalDiagnosis ?? d.icd10NameVi}
              </span>
            </p>
          ))}
          {secondary.map((d) => (
            <p key={d.diagnosisId}>
              <span className="font-semibold text-slate-800">Bệnh kèm theo: </span>
              <span className="rounded border border-slate-200 bg-slate-100 px-1.5 py-0.5 font-mono text-xs font-bold text-slate-800">
                {d.icd10Code}
              </span>
              <span className="text-slate-900"> - {d.clinicalDiagnosis ?? d.icd10NameVi}</span>
            </p>
          ))}
          {detail.diagnoses.length === 0 && <p className="text-slate-600">Chưa có chẩn đoán.</p>}
          <Row label="Kết luận" value={detail.clinicalConclusion} />
          <Row label="Hướng điều trị" value={detail.treatmentPlan} />
          <Row label="Dấu hiệu cần quay lại ngay" value={detail.warningSigns} />
          {(advice || detail.followUpDate) && (
            <div className="mt-2 rounded-lg border border-slate-200 bg-slate-50 p-2.5">
              <p>
                <span className="font-semibold text-slate-900">Lời dặn của bác sĩ:</span>{' '}
                <span className="whitespace-pre-line">{advice ?? ''}</span>
                {detail.followUpDate && (
                  <span className="font-semibold">
                    {' '}
                    Tái khám: {formatEmrDateVn(detail.followUpDate)}.
                  </span>
                )}
              </p>
            </div>
          )}
        </div>
      </section>
    </EmrPrintSheetFrame>
  );
}

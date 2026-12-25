import { TriangleAlert } from 'lucide-react';

import type {
  PatientMedicalRecordDetail,
  PatientMedicalRecordPrescriptionSummary,
} from '../../types/patient-records.types';
import { formatEmrDateVn, getGenderLabelVi } from '../../utils/emr-format';
import { buildDoseText, calcAgeYears } from '../../utils/emr-print-format';

import { EmrPrintSheetFrame, type EmrPaperSize } from './emr-print-sheet-frame';

interface EmrPrintPrescriptionSheetProps {
  detail: PatientMedicalRecordDetail;
  prescription: PatientMedicalRecordPrescriptionSummary;
  paper: EmrPaperSize;
  zoom: number;
  pageLabel: string;
}

/** Tờ 2 — Đơn thuốc ngoại trú cho một đơn thuốc của lượt khám. */
export function EmrPrintPrescriptionSheet({
  detail,
  prescription: rx,
  paper,
  zoom,
  pageLabel,
}: EmrPrintPrescriptionSheetProps) {
  const age = calcAgeYears(detail.dateOfBirth, detail.visitDate);
  const icdCodes = detail.diagnoses.map((d) => d.icd10Code).join(', ');
  const rxCode = rx.prescriptionCode ?? `RX-${rx.prescriptionId}`;
  const advice = detail.dischargeInstructions ?? detail.followUpInstructions ?? null;
  const hospital = detail.hospitalName ?? 'Hệ thống Y tế MedFlow';

  return (
    <EmrPrintSheetFrame
      paper={paper}
      zoom={zoom}
      hospitalName={hospital}
      hospitalSubline={[detail.departmentName, detail.roomName].filter(Boolean).join(' • ') || null}
      codeLines={[{ label: 'Mã đơn thuốc', value: rxCode }]}
      codeCaption="Đơn thuốc điện tử"
      qrValue={rxCode}
      title="ĐƠN THUỐC NGOẠI TRÚ"
      subtitle={
        rx.replacesPrescriptionId
          ? '(Đơn điều chỉnh / thay thế • Khám Ngoại trú Tự nguyện - Không áp dụng BHYT)'
          : '(Khám Ngoại trú Tự nguyện - Không áp dụng BHYT)'
      }
      footerNote={`Đơn thuốc có giá trị mua tại nhà thuốc ${hospital}`}
      pageLabel={`Mã hồ sơ: ${detail.recordCode} • ${pageLabel}`}
      signDate={`Ngày ${formatEmrDateVn(rx.issuedAt ?? detail.visitDate)}`}
      signRole="Bác sĩ kê đơn"
      signName={rx.prescribingDoctorName ?? detail.doctorName ?? '—'}
      verifiedLabel={
        rx.replacesPrescriptionId
          ? 'Đơn thay thế hiệu lực'
          : rx.issuedAt
            ? 'Đơn đã phát hành'
            : null
      }
    >
      {detail.relevantHistoryAllergies && detail.relevantHistoryAllergies.trim() && (
        <div className="mb-4 flex items-center gap-2.5 rounded-lg border border-red-300 bg-red-50 px-3.5 py-2.5 text-red-900">
          <TriangleAlert className="h-5 w-5 shrink-0 text-red-600" aria-hidden="true" />
          <p className="text-sm font-bold">
            Tiền sử &amp; dị ứng: {detail.relevantHistoryAllergies}
          </p>
        </div>
      )}

      <div className="mb-5 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm">
        <div>
          <span className="font-bold text-slate-900">{detail.patientName}</span>
          <span className="text-slate-700">
            {' '}
            ({age !== null ? `${age} tuổi - ` : ''}
            {getGenderLabelVi(detail.gender)})
          </span>
        </div>
        <div>
          <span className="text-slate-600">PID: </span>
          <span className="font-mono font-semibold text-slate-900">
            {detail.patientCode ?? '—'}
          </span>
        </div>
        <div>
          <span className="text-slate-600">Chẩn đoán: </span>
          <span className="font-mono font-semibold text-primary">{icdCodes || '—'}</span>
        </div>
      </div>

      <div className="mb-5 overflow-hidden rounded-lg border border-slate-300">
        <table className="w-full border-collapse text-left text-sm">
          <thead>
            <tr className="border-b border-slate-300 bg-slate-100 text-xs font-bold uppercase text-slate-800">
              <th className="w-10 px-3 py-2.5 text-center">STT</th>
              <th className="px-3 py-2.5">Tên thuốc / Hàm lượng</th>
              <th className="w-24 px-3 py-2.5 text-center">Số lượng</th>
              <th className="px-3 py-2.5">Liều dùng &amp; cách dùng</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {rx.items.map((item, idx) => (
              <tr key={item.itemId}>
                <td className="px-3 py-3 text-center align-top font-mono font-semibold text-slate-700">
                  {idx + 1}
                </td>
                <td className="px-3 py-3 align-top">
                  <p className="font-bold text-slate-900">
                    {item.medicineName}
                    {item.strength ? ` ${item.strength}` : ''}
                  </p>
                  {item.dosageForm && <p className="text-xs text-slate-600">{item.dosageForm}</p>}
                </td>
                <td className="px-3 py-3 text-center align-top font-mono font-semibold text-slate-900">
                  {item.prescribedQuantity} {item.dispensingUnit ?? ''}
                </td>
                <td className="px-3 py-3 align-top text-slate-800">{buildDoseText(item)}</td>
              </tr>
            ))}
            {rx.items.length === 0 && (
              <tr>
                <td colSpan={4} className="px-3 py-4 text-center text-slate-600">
                  Đơn thuốc chưa có dòng thuốc.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {(advice || detail.followUpDate) && (
        <div className="space-y-1 rounded-lg border border-sky-200 bg-sky-50 p-3.5 text-sm">
          <p className="font-bold text-slate-900">Lời dặn &amp; hẹn tái khám:</p>
          <p className="whitespace-pre-line text-slate-800">
            {advice ?? ''}
            {detail.followUpDate && (
              <>
                {' '}
                Tái khám:{' '}
                <span className="font-mono font-bold text-primary">
                  {formatEmrDateVn(detail.followUpDate)}
                </span>
                .
              </>
            )}
          </p>
        </div>
      )}
    </EmrPrintSheetFrame>
  );
}

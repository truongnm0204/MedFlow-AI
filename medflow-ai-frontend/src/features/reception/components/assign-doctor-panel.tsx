import { AlertTriangle, BadgeCheck, CheckCircle2 } from 'lucide-react';
import type {
  DoctorChangeSource,
  DoctorWorkloadItem,
  VisitPatientSummary,
} from '../types/assign-doctor.types';
import { DoctorWorkloadCard } from './doctor-workload-card';

interface AssignDoctorPanelProps {
  patient: VisitPatientSummary;
  doctors: DoctorWorkloadItem[];
  selectedDoctorId: string | null;
  onSelectDoctor: (doctorId: string) => void;
  onConfirm: () => void;
  isSubmitting?: boolean;
  /** Chỉ hiện khi lượt khám đã có bác sĩ phụ trách (đổi bác sĩ). */
  isReassign?: boolean;
  changeSource: DoctorChangeSource;
  onChangeSource: (source: DoctorChangeSource) => void;
  reason: string;
  onReasonChange: (reason: string) => void;
  patientPriceConfirmed: boolean;
  onPatientPriceConfirmedChange: (confirmed: boolean) => void;
  hasPendingQr: boolean;
}

export function AssignDoctorPanel({
  patient,
  doctors,
  selectedDoctorId,
  onSelectDoctor,
  onConfirm,
  isSubmitting = false,
  isReassign = false,
  changeSource,
  onChangeSource,
  reason,
  onReasonChange,
  patientPriceConfirmed,
  onPatientPriceConfirmedChange,
  hasPendingQr,
}: AssignDoctorPanelProps) {
  const selected = doctors.find((d) => d.id === selectedDoctorId) ?? null;
  const needsPatientConfirmation = isReassign && changeSource === 'PATIENT';
  const canConfirm = Boolean(selected) && (!needsPatientConfirmation || patientPriceConfirmed);

  return (
    <div className="space-y-6">
      <section
        aria-label="Thông tin bệnh nhân"
        className="rounded-2xl border border-border bg-white p-5 flex flex-wrap items-center justify-between gap-4"
      >
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-lg font-bold text-navy">{patient.fullName}</h2>
            <span className="text-sm text-sub">
              {patient.gender}, {patient.age} tuổi
            </span>
            {patient.cccdVerified && (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-xs font-semibold text-emerald-700">
                <BadgeCheck className="h-3.5 w-3.5" aria-hidden="true" />
                CCCD đã xác thực
              </span>
            )}
          </div>
          <div className="text-sm text-sub">Mã BN: {patient.patientCode}</div>
        </div>
        <div className="text-right space-y-1">
          <div className="text-sm text-ink">
            Dịch vụ: {patient.serviceName} ({patient.serviceCode})
          </div>
          <div className="text-sm font-bold text-navy">
            Giá dịch vụ niêm yết: {patient.price.toLocaleString('vi-VN')} VNĐ
          </div>
        </div>
      </section>

      {isReassign ? (
        <section
          aria-label="Nguồn đổi bác sĩ"
          className="space-y-2 rounded-2xl border border-border bg-white p-5"
        >
          <h3 className="text-sm font-bold text-navy">Nguồn đổi bác sĩ</h3>
          <div
            role="radiogroup"
            aria-label="Nguồn đổi bác sĩ"
            className="grid gap-2 sm:grid-cols-2"
          >
            <label
              className={`flex cursor-pointer items-start gap-2 rounded-xl border p-3 text-xs ${
                changeSource === 'HOSPITAL'
                  ? 'border-primary bg-primary/5'
                  : 'border-border bg-white'
              }`}
            >
              <input
                type="radio"
                name="changeSource"
                value="HOSPITAL"
                checked={changeSource === 'HOSPITAL'}
                onChange={() => onChangeSource('HOSPITAL')}
                className="mt-0.5 h-4 w-4 shrink-0 accent-primary"
              />
              <span>
                <span className="block font-bold text-ink">Bệnh viện điều phối</span>
                <span className="text-sub">
                  Không thu thêm; nếu bác sĩ mới rẻ hơn thì giảm theo giá mới.
                </span>
              </span>
            </label>
            <label
              className={`flex cursor-pointer items-start gap-2 rounded-xl border p-3 text-xs ${
                changeSource === 'PATIENT'
                  ? 'border-primary bg-primary/5'
                  : 'border-border bg-white'
              }`}
            >
              <input
                type="radio"
                name="changeSource"
                value="PATIENT"
                checked={changeSource === 'PATIENT'}
                onChange={() => onChangeSource('PATIENT')}
                className="mt-0.5 h-4 w-4 shrink-0 accent-primary"
              />
              <span>
                <span className="block font-bold text-ink">Bệnh nhân yêu cầu</span>
                <span className="text-sub">
                  Áp dụng giá của bác sĩ mới; phải xác nhận mức giá với bệnh nhân.
                </span>
              </span>
            </label>
          </div>

          {needsPatientConfirmation ? (
            <label className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs font-semibold text-amber-900">
              <input
                type="checkbox"
                checked={patientPriceConfirmed}
                onChange={(event) => onPatientPriceConfirmedChange(event.target.checked)}
                className="mt-0.5 h-4 w-4 shrink-0 accent-primary"
                aria-label="Xác nhận giá khám mới với bệnh nhân"
              />
              <span>
                Tôi đã thông báo và bệnh nhân đồng ý mức giá khám của bác sĩ mới. Nếu giao dịch đã
                thanh toán và giá thay đổi, hệ thống sẽ chặn (chưa hỗ trợ hoàn tiền).
              </span>
            </label>
          ) : null}

          {hasPendingQr ? (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>
                Lượt khám đang có QR chờ thanh toán. Nếu giá khám thay đổi, QR này sẽ bị huỷ — vui
                lòng tạo lại QR sau khi đổi giá.
              </span>
            </div>
          ) : null}
        </section>
      ) : null}

      <section aria-label="Chọn bác sĩ" className="space-y-3">
        <h3 className="text-sm font-bold text-navy">Chọn bác sĩ theo tải công việc</h3>
        <div role="radiogroup" aria-label="Danh sách bác sĩ" className="space-y-3">
          {doctors.map((doctor) => (
            <DoctorWorkloadCard
              key={doctor.id}
              doctor={doctor}
              selected={doctor.id === selectedDoctorId}
              onSelect={onSelectDoctor}
            />
          ))}
        </div>
      </section>

      {isReassign ? (
        <section
          aria-label="Lý do đổi bác sĩ"
          className="rounded-2xl border border-border bg-white p-4"
        >
          <label htmlFor="reassign-doctor-reason" className="text-xs font-semibold text-navy">
            Lý do đổi bác sĩ (tùy chọn)
          </label>
          <textarea
            id="reassign-doctor-reason"
            rows={2}
            maxLength={500}
            value={reason}
            onChange={(event) => onReasonChange(event.target.value)}
            placeholder="Ví dụ: Bác sĩ nghỉ trực, bệnh nhân yêu cầu đổi bác sĩ..."
            className="mt-1 w-full rounded-lg border border-border bg-canvas px-3 py-2 text-xs text-ink outline-none focus:border-primary focus:bg-white"
          />
        </section>
      ) : null}

      <div className="rounded-2xl border border-border bg-white p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="text-sm text-sub" data-testid="selected-summary">
          {selected ? (
            <>
              Đã chọn: <strong className="text-navy">{selected.fullName}</strong> —{' '}
              {selected.roomName}
            </>
          ) : (
            'Chưa chọn bác sĩ'
          )}
        </div>
        <button
          type="button"
          disabled={!canConfirm || isSubmitting}
          onClick={onConfirm}
          className="inline-flex items-center gap-2 rounded-xl bg-primary px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-primary-dark disabled:cursor-not-allowed disabled:opacity-50"
        >
          <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
          {isReassign ? 'Xác nhận đổi bác sĩ' : 'Xác nhận phân bổ bác sĩ'}
        </button>
      </div>
    </div>
  );
}

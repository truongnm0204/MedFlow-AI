import { AlertTriangle, ArrowLeft, ArrowRight, RefreshCw, Stethoscope } from 'lucide-react';
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';

import { getPriceSourceLabel } from '@/features/appointment/utils/price-presentation';
import { resolveDoctorCapacityError } from '@/shared/lib/doctor-capacity-error';
import { getErrorMessage } from '@/shared/lib/get-error-message';
import { Alert } from '@/shared/ui/alert';
import { Button } from '@/shared/ui/button';
import { Spinner } from '@/shared/ui/spinner';

import { resolveAssignDoctorError } from '../api/reception.api';
import { AssignDoctorPanel } from '../components/assign-doctor-panel';
import { ReceptionSidebar } from '../components/reception-sidebar';
import {
  useAssignableDoctors,
  useAssignDoctorMutation,
  useReceptionVisitCharges,
} from '../hooks/use-reception-api';
import type { DoctorChangeSource } from '../types/assign-doctor.types';

function formatVnd(value: number): string {
  return `${value.toLocaleString('vi-VN')} đ`;
}

export function VisitRoutingPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const visitId = searchParams.get('visitId')?.trim() ?? '';

  const doctorsQuery = useAssignableDoctors(visitId);
  const chargesQuery = useReceptionVisitCharges(visitId);
  const assignDoctor = useAssignDoctorMutation(visitId);

  const [selectedDoctorId, setSelectedDoctorId] = useState<string | null>(null);
  const [changeSource, setChangeSource] = useState<DoctorChangeSource>('HOSPITAL');
  const [reason, setReason] = useState('');
  const [patientPriceConfirmed, setPatientPriceConfirmed] = useState(false);
  const [priceBeforeAssignment, setPriceBeforeAssignment] = useState<number | null>(null);

  const doctors = doctorsQuery.data?.doctors ?? [];
  const patient = doctorsQuery.data?.patient ?? null;
  const isReassign = Boolean(doctorsQuery.data?.currentDoctorId);
  const hasPendingQr = (chargesQuery.data?.activePendingQrPaymentId ?? null) != null;
  const confirmedExamCharge = chargesQuery.data?.charges?.find(
    (charge) =>
      (charge.chargeType ?? 'EXAMINATION') === 'EXAMINATION' &&
      (charge.chargeStatus ?? 'ACTIVE') === 'ACTIVE',
  );
  const currentConfirmedPrice =
    confirmedExamCharge?.unitPrice ?? (patient?.price != null ? patient.price : null);
  const assigned = assignDoctor.data;
  const priceDelta =
    assigned?.confirmedPriceAmount != null && priceBeforeAssignment != null
      ? assigned.confirmedPriceAmount - priceBeforeAssignment
      : null;
  const priceChanged = priceDelta != null && priceDelta !== 0;

  const handleConfirm = () => {
    const doctor = doctors.find((item) => item.id === selectedDoctorId);
    if (!doctor || !visitId) return;
    if (isReassign && changeSource === 'PATIENT' && !patientPriceConfirmed) return;
    setPriceBeforeAssignment(currentConfirmedPrice);
    assignDoctor.mutate({
      visitId,
      doctorId: doctor.id,
      roomName: doctor.roomName,
      changeSource: isReassign ? changeSource : 'HOSPITAL',
      reason: isReassign ? reason.trim() || undefined : undefined,
    });
  };

  return (
    <div className="flex min-h-screen bg-canvas font-sans text-ink antialiased">
      <ReceptionSidebar />

      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-16 bg-white border-b border-border px-6 flex items-center gap-3">
          <button
            type="button"
            onClick={() => navigate('/reception')}
            aria-label="Quay lại dashboard tiếp đón"
            className="p-2 rounded-xl text-sub hover:text-navy hover:bg-canvas transition-colors"
          >
            <ArrowLeft className="w-5 h-5" aria-hidden="true" />
          </button>
          <div>
            <div className="text-sm font-bold text-navy">
              Điều phối ca khám &amp; Phân bổ bác sĩ
            </div>
            <div className="text-[11px] text-sub">Receptionist Workbench</div>
          </div>
          {visitId ? (
            <Button
              variant="secondary"
              size="sm"
              className="ml-auto"
              onClick={() => navigate(`/reception/dispatch?visitId=${encodeURIComponent(visitId)}`)}
            >
              <Stethoscope className="h-3.5 w-3.5" aria-hidden="true" />
              Điều phối theo công suất
            </Button>
          ) : null}
        </header>

        <main className="p-6 flex-1 max-w-4xl w-full mx-auto space-y-4">
          {!visitId ? (
            <Alert tone="warning">
              Thiếu mã lượt khám. Hãy check-in bệnh nhân hoặc tạo lượt vãng lai trước khi điều phối.
            </Alert>
          ) : null}

          {doctorsQuery.isPending && visitId ? (
            <div className="flex items-center justify-center gap-2 py-16 text-xs text-sub">
              <Spinner className="h-4 w-4" />
              Đang tải danh sách bác sĩ khả dụng...
            </div>
          ) : null}

          {doctorsQuery.isError ? (
            <div className="space-y-3">
              <Alert tone="error">{getErrorMessage(doctorsQuery.error)}</Alert>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void doctorsQuery.refetch()}
                loading={doctorsQuery.isFetching}
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                Thử lại
              </Button>
            </div>
          ) : null}

          {assigned ? (
            <div
              role="status"
              className="space-y-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span>
                  Đã {assigned.previousDoctorId ? 'đổi' : 'phân bổ'} {assigned.assignedDoctorName} —{' '}
                  {assigned.roomName}
                </span>
                <Button
                  size="sm"
                  onClick={() =>
                    navigate(`/reception/assign-room?visitId=${encodeURIComponent(visitId)}`)
                  }
                >
                  Gán buồng khám
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Button>
              </div>
              {priceDelta != null && priceBeforeAssignment != null ? (
                <p className="text-xs">
                  Giá khám: {formatVnd(priceBeforeAssignment)} →{' '}
                  <strong>{formatVnd(assigned.confirmedPriceAmount ?? 0)}</strong>
                  {priceChanged ? (
                    <span className="ml-1 font-semibold">
                      (chênh {priceDelta > 0 ? '+' : ''}
                      {formatVnd(priceDelta)})
                    </span>
                  ) : (
                    <span className="ml-1">(không đổi)</span>
                  )}
                  {getPriceSourceLabel(assigned.priceSource)
                    ? ` • ${getPriceSourceLabel(assigned.priceSource)}`
                    : ''}
                </p>
              ) : null}
            </div>
          ) : null}

          {assigned && priceChanged ? (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>
                Giá khám đã thay đổi sau khi đổi bác sĩ. Mọi QR thanh toán đang chờ của lượt khám đã
                bị huỷ — vui lòng tạo lại QR theo giá mới trước khi bệnh nhân thanh toán.
              </span>
            </div>
          ) : null}

          {assignDoctor.isError ? (
            <Alert tone="error">
              {resolveDoctorCapacityError(assignDoctor.error) ??
                resolveAssignDoctorError(assignDoctor.error)}
            </Alert>
          ) : null}

          {patient && doctors.length > 0 ? (
            <AssignDoctorPanel
              patient={patient}
              doctors={doctors}
              selectedDoctorId={selectedDoctorId}
              onSelectDoctor={(doctorId) => {
                setSelectedDoctorId(doctorId);
                setPatientPriceConfirmed(false);
              }}
              onConfirm={handleConfirm}
              isSubmitting={assignDoctor.isPending}
              isReassign={isReassign}
              changeSource={changeSource}
              onChangeSource={(source) => {
                setChangeSource(source);
                if (source === 'HOSPITAL') setPatientPriceConfirmed(false);
              }}
              reason={reason}
              onReasonChange={setReason}
              patientPriceConfirmed={patientPriceConfirmed}
              onPatientPriceConfirmedChange={setPatientPriceConfirmed}
              hasPendingQr={hasPendingQr}
            />
          ) : null}

          {doctorsQuery.isSuccess && doctors.length === 0 ? (
            <Alert tone="info">Chưa có bác sĩ khả dụng cho lượt khám này.</Alert>
          ) : null}

          {assignDoctor.isPending ? (
            <div className="flex items-center gap-2 text-xs text-sub">
              <Spinner className="h-4 w-4" />
              Đang phân bổ bác sĩ...
            </div>
          ) : null}
        </main>
      </div>
    </div>
  );
}

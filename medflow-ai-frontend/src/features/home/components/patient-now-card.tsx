import { useQueryClient } from '@tanstack/react-query';
import { BellRing, MapPin, QrCode, Route, Wallet } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';

import { AppointmentJourneyPaymentBlock } from '@/features/appointment/components/appointment-journey-payment';
import { useAppointmentListQuery } from '@/features/appointment/hooks/use-appointment-list';
import { useVisitTimelineQuery } from '@/features/appointment/hooks/use-visit-timeline';
import type { AppointmentListFilterParams } from '@/features/appointment/types/appointment-list.types';
import { normalizeAppointmentJourney } from '@/features/appointment/utils/appointment-journey-normalize';
import { useVisitChargesQuery } from '@/features/payment/hooks/use-visit-charges';
import { formatVnd } from '@/features/payment/utils/payment-format';
import { resolveExaminationFee } from '@/features/reception/utils/examination-fee';
import { NextActionButton, PatientJourneyStrip, PaymentQrModal } from '@/shared/components/journey';

import { pickRunningAppointment, WAITING_STEPS } from './patient-now-card-model';

const NOW_QUERY: AppointmentListFilterParams = { tab: 'UPCOMING', pageSize: 10 };

/**
 * Thẻ "Bây giờ bạn cần" trên cổng bệnh nhân.
 *
 * Nguồn dữ liệu: `GET /appointments/me` (journey + scanCode + queueNumber) và timeline BE.
 * Không suy luận bước ở FE; field thiếu thì hiện "—" hoặc ẩn, không bịa STT/số người chờ.
 */
export function PatientNowCard() {
  const queryClient = useQueryClient();
  const appointmentsQuery = useAppointmentListQuery(NOW_QUERY);
  const [paymentOpen, setPaymentOpen] = useState(false);

  const appointment = pickRunningAppointment(appointmentsQuery.data?.items);
  const journey = appointment?.journey ? normalizeAppointmentJourney(appointment.journey) : null;
  // payment có dữ liệu -> khối thanh toán mới sở hữu CTA; bỏ suy số tiền từ charges.
  const payment = journey?.payment ?? null;
  const visitCode =
    appointment?.visitCode?.trim() ||
    (appointment?.visitId != null ? String(appointment.visitId) : '');

  const timelineQuery = useVisitTimelineQuery(visitCode, 'patient');
  const chargesQuery = useVisitChargesQuery(visitCode);

  if (appointmentsQuery.isPending) {
    return (
      <div
        role="status"
        data-testid="patient-now-card-skeleton"
        className="rounded-2xl border border-border bg-white p-5 shadow-xs"
      >
        <div className="h-4 w-40 animate-pulse rounded bg-slate-200" />
        <div className="mt-3 h-10 w-full animate-pulse rounded bg-slate-100" />
      </div>
    );
  }

  if (appointmentsQuery.isError || !appointment || !journey) return null;

  const step = journey.currentStep?.trim().toUpperCase() ?? '';
  const currentStage = timelineQuery.data?.stages.find((stage) => stage.state === 'CURRENT');
  const instruction = journey.nextAction?.instruction?.trim() || currentStage?.label?.trim() || '—';

  const nextActionParts = [
    journey.nextAction?.destinationName,
    journey.nextAction?.roomLocation,
    journey.nextAction?.roomCode,
  ]
    .map((part) => part?.trim())
    .filter((part): part is string => Boolean(part));
  const room =
    nextActionParts.length > 0
      ? nextActionParts.join(' • ')
      : currentStage?.location?.trim() || '—';

  // STT chỉ lấy từ BE: lượt quay lại có returnQueue.ticketNo; lượt chờ khám dùng queueNumber.
  // queuePosition.ticketNo là nguồn hợp lệ cuối cùng khi 2 nguồn trên chưa cấp.
  // Các bước CLS/nhà thuốc chưa có STT trong payload → "—", không suy từ id.
  const examTicket =
    step === 'WAITING_CONSULTATION' || step === 'IN_CONSULTATION'
      ? appointment.queueNumber?.trim()
      : '';
  const ticket =
    journey.returnQueue?.ticketNo?.trim() ||
    examTicket ||
    journey.queuePosition?.ticketNo?.trim() ||
    '—';

  // waitingAhead là số nguyên do BE tính; null/thiếu thì ẩn, không tự đoán.
  const waitingAhead = journey.queuePosition?.waitingAhead;
  const waitingAheadText =
    typeof waitingAhead === 'number' && Number.isFinite(waitingAhead)
      ? waitingAhead > 0
        ? `Còn ${waitingAhead} người trước bạn`
        : 'Đến lượt bạn'
      : null;

  const charges = chargesQuery.data;
  const outstanding =
    charges && charges.settlementStatus !== 'PAID'
      ? Math.max(0, charges.amountDue ?? charges.payableTotal ?? 0)
      : 0;
  const examFee = resolveExaminationFee(charges, chargesQuery.isError);
  // Bước chờ phí khám: số CÒN THIẾU (amountDue) trước, thiếu mới dùng tiền phí khám.
  const payableAmount =
    step === 'EXAM_PAYMENT_PENDING' && examFee.kind === 'unpaid'
      ? outstanding > 0
        ? outstanding
        : examFee.amount
      : outstanding;
  // Thiếu dữ liệu phí khám thì báo rõ, không mở khoá/không bịa số tiền.
  const examFeeUnknown =
    !payment &&
    step === 'EXAM_PAYMENT_PENDING' &&
    (chargesQuery.isError || (charges != null && examFee.kind === 'unknown'));
  const isWaiting = Boolean(WAITING_STEPS[step]);
  const scanHref = appointment.scanCode?.trim()
    ? `/s/${encodeURIComponent(appointment.scanCode.trim())}`
    : null;
  const timelineHref = visitCode
    ? `/patient/visits/${encodeURIComponent(visitCode)}/timeline`
    : `/appointments/${encodeURIComponent(appointment.id)}`;

  return (
    <section
      aria-label="Bây giờ bạn cần"
      data-testid="patient-now-card"
      className="rounded-2xl border border-sky-200 bg-gradient-to-r from-sky-50/90 via-white to-white p-5 shadow-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-sm font-extrabold text-ink">
          <Route className="h-4 w-4 text-primary" aria-hidden="true" />
          Bây giờ bạn cần
        </h2>
        <span className="font-mono text-[11px] font-bold text-primary">
          {appointment.appointmentCode}
        </span>
      </div>

      <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-[1fr_auto] sm:items-start">
        <div className="min-w-0 space-y-1.5">
          <p data-testid="now-instruction" className="text-lg font-extrabold leading-snug text-ink">
            {instruction}
          </p>
          <p className="flex items-start gap-1.5 text-xs text-sub">
            <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
            <span data-testid="now-room">{room}</span>
          </p>
          {waitingAheadText ? (
            <p
              data-testid="now-waiting-ahead"
              className="flex items-center gap-1.5 text-xs font-semibold text-ink"
            >
              <BellRing className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
              {waitingAheadText}
            </p>
          ) : null}
          {examFeeUnknown ? (
            <p
              data-testid="now-exam-fee-unknown"
              className="flex items-center gap-1.5 text-xs font-semibold text-amber-700"
            >
              <BellRing className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              Chưa có dữ liệu phí khám — vui lòng liên hệ quầy lễ tân
            </p>
          ) : null}
          {isWaiting ? (
            <p
              data-testid="now-wait-note"
              className="flex items-center gap-1.5 text-xs font-medium text-sub"
            >
              <BellRing className="h-3.5 w-3.5 shrink-0 text-amber-600" aria-hidden="true" />
              Hệ thống tự báo khi tới lượt
            </p>
          ) : null}
        </div>

        <div className="rounded-xl border border-sky-100 bg-white px-4 py-2 text-center">
          <p className="text-[10px] font-bold uppercase tracking-wide text-sub">Số thứ tự</p>
          <p
            data-testid="now-ticket"
            className="font-mono text-3xl font-extrabold leading-tight text-ink"
          >
            {ticket}
          </p>
        </div>
      </div>

      {payment ? <AppointmentJourneyPaymentBlock payment={payment} visitCode={visitCode} /> : null}

      <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        {scanHref ? (
          <NextActionButton label="Quét mã QR" href={scanHref} size="lg" tone="primary" />
        ) : null}
        {!payment && payableAmount > 0 ? (
          <NextActionButton
            label="Thanh toán QR"
            description={`Còn ${formatVnd(payableAmount)} chưa thanh toán`}
            tone="warning"
            size="lg"
            onClick={() => setPaymentOpen(true)}
          />
        ) : null}
        <Link
          to={timelineHref}
          className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-border bg-white px-4 py-3 text-sm font-semibold text-ink transition-colors hover:bg-canvas"
        >
          <Wallet className="h-4 w-4 text-primary" aria-hidden="true" />
          Xem lộ trình
        </Link>
      </div>

      <div className="mt-4">
        <PatientJourneyStrip visitIdOrCode={visitCode} audience="patient" compact />
      </div>

      <p className="mt-2 flex items-center gap-1 text-[11px] text-sub">
        <QrCode className="h-3.5 w-3.5" aria-hidden="true" />
        Quét mã QR in trên phiếu khi đến phòng khám để được gọi đúng lượt.
      </p>

      {!payment ? (
        <PaymentQrModal
          open={paymentOpen}
          amount={payableAmount}
          visitIdOrCode={visitCode || null}
          onClose={() => setPaymentOpen(false)}
          onPaid={() => {
            void queryClient.invalidateQueries({ queryKey: ['visit-charges', visitCode] });
            void queryClient.invalidateQueries({ queryKey: ['appointments'] });
          }}
        />
      ) : null}
    </section>
  );
}

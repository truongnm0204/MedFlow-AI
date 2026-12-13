import { FileText, MapPin, QrCode, Wallet } from 'lucide-react';

import { Badge } from '@/shared/ui/badge';
import { isQueueTicketClosed, isQueueTicketLive } from '@/shared/lib/queue-ticket';
import { queueStatusLabelOrNull } from '@/shared/lib/status-label';

import {
  formatVnd,
  paymentStatusLabel as paymentStatusLabelFromCode,
} from '@/features/payment/utils/payment-format';

import type { AppointmentJourneyPendingDiagnosticDto } from '../types/appointment-journey.types';
import {
  hasDiagnosticResult,
  normalizeDiagnosticStatus,
} from '../utils/appointment-journey-diagnostics';

const PAYMENT_TONE_BY_STATUS: Record<string, { tone: 'emerald' | 'amber' | 'rose' | 'slate' }> = {
  PAID: { tone: 'emerald' },
  WAIVED: { tone: 'emerald' },
  PENDING: { tone: 'amber' },
  UNPAID: { tone: 'amber' },
  MISMATCH: { tone: 'rose' },
  PAID_NOT_PERFORMED: { tone: 'slate' },
  CANCELLED: { tone: 'slate' },
};

interface DiagnosticRowProps {
  diagnostic: AppointmentJourneyPendingDiagnosticDto;
  visitCode: string;
}

export function DiagnosticRow({ diagnostic, visitCode }: DiagnosticRowProps) {
  const paymentLabel =
    diagnostic.paymentStatusLabel?.trim() || paymentStatusLabelFromCode(diagnostic.paymentStatus);
  const tone = PAYMENT_TONE_BY_STATUS[normalizeDiagnosticStatus(diagnostic.paymentStatus)] ?? {
    tone: 'slate' as const,
  };
  const orderCode = diagnostic.orderCode?.trim();
  const resultHref =
    orderCode && hasDiagnosticResult(diagnostic.orderStatus)
      ? `/patient/diagnostic-results/${encodeURIComponent(orderCode)}`
      : null;
  const rawSlipUrl = diagnostic.slipUrl?.trim();
  // Chỉ nhận đường dẫn nội bộ ('/' nhưng không phải '//host'); giá trị lạ thì bỏ.
  const slipHref =
    rawSlipUrl && rawSlipUrl.startsWith('/') && !rawSlipUrl.startsWith('//') ? rawSlipUrl : null;
  // Vé CLS đã đóng (job đóng ngày / hủy) hoặc qua ngày -> không bảo bệnh nhân chờ số đã đóng.
  const ticketLive = isQueueTicketLive(diagnostic);
  const ticketClosed = isQueueTicketClosed(diagnostic);
  const hasTicketNumber = Boolean(diagnostic.ticketNo?.trim());
  const showTicketNumber = hasTicketNumber && ticketLive;
  const showWaitingState = ticketLive;
  const ticketNo = showTicketNumber ? (diagnostic.ticketNo?.trim() ?? null) : null;
  const queueLabel = ticketClosed ? null : queueStatusLabelOrNull(diagnostic.queueStatus);
  const waitingAhead =
    showWaitingState &&
    typeof diagnostic.waitingAhead === 'number' &&
    Number.isInteger(diagnostic.waitingAhead) &&
    diagnostic.waitingAhead > 0
      ? diagnostic.waitingAhead
      : null;

  return (
    <li className="flex flex-col gap-1.5 rounded-lg border border-sky-100 bg-white px-3 py-2 text-[11px] sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <p className="font-bold text-ink">{diagnostic.serviceName ?? 'Chỉ định cận lâm sàng'}</p>
        {orderCode || diagnostic.serviceCode ? (
          <p className="font-mono text-[10px] text-sub">{orderCode ?? diagnostic.serviceCode}</p>
        ) : null}
        <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1">
          {ticketClosed && hasTicketNumber ? (
            <Badge tone="slate">Vé hàng đợi đã đóng — cần xếp lại lượt</Badge>
          ) : (
            <span
              data-testid="journey-diagnostic-ticket"
              className="font-mono text-[11px] font-bold text-navy"
            >
              STT {ticketNo ?? '—'}
            </span>
          )}
          {queueLabel ? <Badge tone="sky">{queueLabel}</Badge> : null}
          {waitingAhead !== null ? (
            <span className="text-sub">Còn {waitingAhead} người trước</span>
          ) : null}
        </p>
        {diagnostic.requiresFasting === true ? (
          <p className="mt-0.5">
            <Badge tone="amber">Cần nhịn ăn</Badge>
          </p>
        ) : null}
        <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sub">
          {ticketLive && diagnostic.roomName ? (
            <span className="inline-flex items-center gap-1">
              <MapPin className="h-3 w-3 shrink-0 text-primary" aria-hidden="true" />
              {diagnostic.roomName}
            </span>
          ) : null}
          {ticketLive && diagnostic.roomLocation ? (
            <span className="inline-flex items-center gap-1">
              <MapPin className="h-3 w-3 shrink-0 text-primary" aria-hidden="true" />
              {diagnostic.roomLocation}
            </span>
          ) : null}
          {ticketLive && diagnostic.roomCode ? (
            <span className="font-mono text-[10px] text-sub">{diagnostic.roomCode}</span>
          ) : null}
          <span className="inline-flex items-center gap-1">
            <Wallet className="h-3 w-3 shrink-0 text-primary" aria-hidden="true" />
            {formatVnd(diagnostic.amount)}
          </span>
        </p>
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-1.5">
        {slipHref ? (
          <a
            href={slipHref}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 rounded-md border border-sky-200 bg-sky-50 px-1.5 py-0.5 font-semibold text-primary hover:bg-sky-100"
          >
            <FileText className="h-3 w-3" aria-hidden="true" />
            <span>Xem phiếu chỉ định</span>
          </a>
        ) : null}
        {resultHref ? (
          <a
            href={resultHref}
            className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 font-semibold text-emerald-700 hover:bg-emerald-100"
          >
            <FileText className="h-3 w-3" aria-hidden="true" />
            <span>Xem kết quả</span>
          </a>
        ) : null}
        <Badge tone={tone.tone}>{paymentLabel}</Badge>
        {diagnostic.hasQr ? (
          <a
            href={`/patient/payments/visits/${encodeURIComponent(visitCode)}`}
            className="inline-flex items-center gap-1 rounded-md border border-sky-200 bg-sky-50 px-1.5 py-0.5 font-semibold text-primary hover:bg-sky-100"
          >
            <QrCode className="h-3 w-3" aria-hidden="true" />
            <span>Xem QR thanh toán</span>
          </a>
        ) : null}
      </div>
    </li>
  );
}

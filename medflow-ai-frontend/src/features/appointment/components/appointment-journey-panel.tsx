import { ArrowRight, ClipboardList, MapPin, QrCode, Route, Wallet } from 'lucide-react';

import { visitStatusLabel } from '@/shared/lib/status-label';
import { Badge } from '@/shared/ui/badge';

import {
  formatVnd,
  paymentStatusLabel as paymentStatusLabelFromCode,
} from '@/features/payment/utils/payment-format';

import type { AppointmentJourneyDto } from '../types/appointment-journey.types';
import { appointmentJourneyStepLabel } from '../utils/appointment-journey-label';
import { normalizeAppointmentJourney } from '../utils/appointment-journey-normalize';
import { AppointmentJourneyPharmacy } from './appointment-journey-pharmacy';
import { AppointmentJourneyResults } from './appointment-journey-results';
import { AppointmentPharmacyNotCollected } from './appointment-pharmacy-not-collected';

const PAYMENT_TONE_BY_STATUS: Record<string, { tone: 'emerald' | 'amber' | 'rose' | 'slate' }> = {
  PAID: { tone: 'emerald' },
  WAIVED: { tone: 'emerald' },
  PENDING: { tone: 'amber' },
  UNPAID: { tone: 'amber' },
  MISMATCH: { tone: 'rose' },
  PAID_NOT_PERFORMED: { tone: 'slate' },
  CANCELLED: { tone: 'slate' },
};

interface AppointmentJourneyPanelProps {
  journey?: AppointmentJourneyDto | null;
  className?: string;
  onViewJourney?: () => void;
}

/**
 * Chỉ render khi BE trả `journey`. Không có dữ liệu → không render gì để giữ nguyên UI hiện tại.
 */
export function AppointmentJourneyPanel({
  journey,
  className = '',
  onViewJourney,
}: AppointmentJourneyPanelProps) {
  if (!journey) return null;

  const normalizedJourney = normalizeAppointmentJourney(journey);
  const { visitCode, visitStatus, nextAction, currentStep } = normalizedJourney;
  const pendingDiagnostics = normalizedJourney.pendingDiagnostics ?? [];
  const pharmacyQueue = normalizedJourney.pharmacyQueue ?? null;
  const canDeclinePharmacy =
    pharmacyQueue?.state === 'PREPARING' || pharmacyQueue?.state === 'READY';
  const pendingResults = (normalizedJourney.pendingResults ?? []).filter(
    (item) => item.isFinalized !== true,
  );
  const stepLabel = appointmentJourneyStepLabel(currentStep) ?? currentStep;
  const paymentHref = `/payments/visits/${encodeURIComponent(visitCode)}`;

  return (
    <section
      aria-label="Lộ trình lượt khám"
      data-testid="appointment-journey"
      className={`rounded-2xl border border-sky-200 bg-sky-50/40 p-4 shadow-xs ${className}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Route className="h-4 w-4 text-primary" aria-hidden="true" />
          <h2 className="text-sm font-extrabold text-ink">Lộ trình lượt khám</h2>
          <span className="font-mono text-xs font-bold text-primary">{visitCode}</span>
        </div>
        <Badge tone="sky">{visitStatusLabel(visitStatus)}</Badge>
      </div>

      <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
        <div className="rounded-xl border border-sky-100 bg-white p-3">
          <p className="text-[10px] font-bold uppercase tracking-wider text-sub">Bước hiện tại</p>
          <p className="mt-0.5 text-xs font-bold text-ink">{stepLabel}</p>
        </div>
        {nextAction ? (
          <div className="rounded-xl border border-sky-100 bg-white p-3">
            <p className="text-[10px] font-bold uppercase tracking-wider text-sub">
              Bước tiếp theo
            </p>
            <p className="mt-0.5 flex items-center gap-1 text-xs font-bold text-primary">
              <ArrowRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{nextAction.instruction}</span>
            </p>
            {nextAction.destinationName || nextAction.roomLocation || nextAction.roomCode ? (
              <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[11px] text-sub">
                <MapPin className="h-3 w-3 shrink-0 text-primary" aria-hidden="true" />
                {nextAction.destinationName ? <span>{nextAction.destinationName}</span> : null}
                {nextAction.roomLocation ? <span>{nextAction.roomLocation}</span> : null}
                {nextAction.roomCode ? (
                  <span className="font-mono">{nextAction.roomCode}</span>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>

      {pharmacyQueue ? <AppointmentJourneyPharmacy pharmacyQueue={pharmacyQueue} /> : null}
      {canDeclinePharmacy ? <AppointmentPharmacyNotCollected visitCode={visitCode} /> : null}

      <AppointmentJourneyResults
        pendingResults={pendingResults}
        returnQueue={normalizedJourney.returnQueue ?? null}
      />

      <div className="mt-3">
        <p className="flex items-center gap-1.5 text-[11px] font-bold text-ink">
          <ClipboardList className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
          <span>Chỉ định cận lâm sàng chưa hoàn tất</span>
        </p>
        {pendingDiagnostics.length === 0 ? (
          <p className="mt-1 text-[11px] text-sub">Không còn chỉ định cận lâm sàng chờ xử lý.</p>
        ) : (
          <ul className="mt-1.5 space-y-1.5">
            {pendingDiagnostics.map((diagnostic, index) => {
              const paymentLabel =
                diagnostic.paymentStatusLabel?.trim() ||
                paymentStatusLabelFromCode(diagnostic.paymentStatus);
              const tone = PAYMENT_TONE_BY_STATUS[
                diagnostic.paymentStatus?.trim().toUpperCase() ?? ''
              ] ?? { tone: 'slate' as const };
              return (
                <li
                  key={diagnostic.orderCode?.trim() || `${diagnostic.serviceName}-${index}`}
                  className="flex flex-col gap-1.5 rounded-lg border border-sky-100 bg-white px-3 py-2 text-[11px] sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0">
                    <p className="font-bold text-ink">
                      {diagnostic.serviceName ?? 'Chỉ định cận lâm sàng'}
                    </p>
                    {diagnostic.orderCode || diagnostic.serviceCode ? (
                      <p className="font-mono text-[10px] text-sub">
                        {diagnostic.orderCode ?? diagnostic.serviceCode}
                      </p>
                    ) : null}
                    <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sub">
                      {diagnostic.roomName ? (
                        <span className="inline-flex items-center gap-1">
                          <MapPin className="h-3 w-3 shrink-0 text-primary" aria-hidden="true" />
                          {diagnostic.roomName}
                        </span>
                      ) : null}
                      {diagnostic.roomLocation ? (
                        <span className="inline-flex items-center gap-1">
                          <MapPin className="h-3 w-3 shrink-0 text-primary" aria-hidden="true" />
                          {diagnostic.roomLocation}
                        </span>
                      ) : null}
                      {diagnostic.roomCode ? (
                        <span className="font-mono text-[10px] text-sub">
                          {diagnostic.roomCode}
                        </span>
                      ) : null}
                      <span className="inline-flex items-center gap-1">
                        <Wallet className="h-3 w-3 shrink-0 text-primary" aria-hidden="true" />
                        {formatVnd(diagnostic.amount)}
                      </span>
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <Badge tone={tone.tone}>{paymentLabel}</Badge>
                    {diagnostic.hasQr ? (
                      <a
                        href={paymentHref}
                        className="inline-flex items-center gap-1 rounded-md border border-sky-200 bg-sky-50 px-1.5 py-0.5 font-semibold text-primary hover:bg-sky-100"
                      >
                        <QrCode className="h-3 w-3" aria-hidden="true" />
                        <span>Xem QR thanh toán</span>
                      </a>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {onViewJourney ? (
        <div className="mt-3 flex justify-end border-t border-sky-100 pt-3">
          <button
            type="button"
            onClick={onViewJourney}
            className="inline-flex items-center gap-1.5 rounded-lg border border-sky-200 bg-white px-3 py-1.5 text-xs font-bold text-primary transition-colors hover:bg-sky-50"
          >
            <span>Xem lộ trình</span>
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      ) : null}
    </section>
  );
}

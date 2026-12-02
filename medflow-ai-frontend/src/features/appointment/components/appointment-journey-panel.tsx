import { ArrowRight, MapPin, Route } from 'lucide-react';

import { visitStatusLabel } from '@/shared/lib/status-label';
import { Badge } from '@/shared/ui/badge';

import type { AppointmentJourneyDto } from '../types/appointment-journey.types';
import { appointmentJourneyStepLabel } from '../utils/appointment-journey-label';
import { normalizeAppointmentJourney } from '../utils/appointment-journey-normalize';
import { AppointmentJourneyPaymentBlock } from './appointment-journey-payment';
import { AppointmentJourneyPharmacy } from './appointment-journey-pharmacy';
import { AppointmentJourneyDiagnostics } from './appointment-journey-diagnostics';
import { AppointmentJourneyFollowUp } from './appointment-journey-follow-up';
import { AppointmentJourneyResults } from './appointment-journey-results';
import { AppointmentPharmacyNotCollected } from './appointment-pharmacy-not-collected';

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

      {normalizedJourney.payment ? (
        <AppointmentJourneyPaymentBlock payment={normalizedJourney.payment} visitCode={visitCode} />
      ) : null}

      {pharmacyQueue ? <AppointmentJourneyPharmacy pharmacyQueue={pharmacyQueue} /> : null}
      {canDeclinePharmacy ? <AppointmentPharmacyNotCollected visitCode={visitCode} /> : null}

      <AppointmentJourneyResults
        pendingResults={pendingResults}
        returnQueue={normalizedJourney.returnQueue ?? null}
        nextActionInstruction={nextAction?.instruction}
      />

      <AppointmentJourneyDiagnostics
        diagnostics={pendingDiagnostics}
        visitCode={visitCode}
        showPaymentTotal={!normalizedJourney.payment}
      />

      <AppointmentJourneyFollowUp
        followUp={normalizedJourney.followUp ?? null}
        medicalRecordId={normalizedJourney.medicalRecordId ?? null}
      />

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

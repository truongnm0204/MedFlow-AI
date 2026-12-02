import { MapPin } from 'lucide-react';

import { Badge } from '@/shared/ui/badge';

import type { VisitTimelineStageDto } from '../types/visit-timeline.types';

interface VisitTimelineDiagnosticsProps {
  stages: VisitTimelineStageDto[];
}

/** Mở rộng giai đoạn CLS thành từng chỉ định con cùng trạng thái thanh toán/kỹ thuật. */
export function VisitTimelineDiagnostics({ stages }: VisitTimelineDiagnosticsProps) {
  const groups = stages.filter((stage) => stage.diagnostics.length > 0);
  if (groups.length === 0) return null;

  return (
    <section
      data-testid="visit-timeline-diagnostics"
      aria-label="Chi tiết chỉ định cận lâm sàng"
      className="mt-6 rounded-2xl border border-border bg-white p-5 shadow-xs"
    >
      <h2 className="text-sm font-extrabold text-ink">Chỉ định cận lâm sàng</h2>
      <div className="mt-3 space-y-4">
        {groups.map((stage) => (
          <div key={stage.code}>
            <p className="text-[11px] font-bold uppercase tracking-wider text-sub">{stage.label}</p>
            <ul className="mt-2 space-y-2">
              {stage.diagnostics.map((diagnostic, index) => {
                const code = diagnostic.orderCode ?? diagnostic.serviceCode;
                return (
                  <li
                    key={diagnostic.orderId ?? `${stage.code}-${code ?? index}`}
                    data-testid="visit-timeline-diagnostic"
                    data-progress={diagnostic.progressLabel}
                    className="rounded-xl border border-border bg-canvas/60 px-4 py-3"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-ink">{diagnostic.serviceName}</p>
                        {code ? <p className="font-mono text-[10px] text-sub">{code}</p> : null}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {diagnostic.paymentLabel ? (
                          <Badge tone={diagnostic.paymentTone}>{diagnostic.paymentLabel}</Badge>
                        ) : null}
                        <Badge tone={diagnostic.progressTone}>{diagnostic.progressLabel}</Badge>
                      </div>
                    </div>
                    {diagnostic.roomName || diagnostic.roomLocation || diagnostic.roomCode ? (
                      <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-sub">
                        <MapPin className="h-3 w-3 shrink-0 text-primary" aria-hidden="true" />
                        {diagnostic.roomName ? <span>{diagnostic.roomName}</span> : null}
                        {diagnostic.roomLocation ? <span>{diagnostic.roomLocation}</span> : null}
                        {diagnostic.roomCode ? (
                          <span className="font-mono">{diagnostic.roomCode}</span>
                        ) : null}
                      </p>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}

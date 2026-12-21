import { CheckCircle2, ClipboardList, QrCode } from 'lucide-react';

import { formatVnd } from '@/features/payment/utils/payment-format';

import type { AppointmentJourneyPendingDiagnosticDto } from '../types/appointment-journey.types';
import { groupPendingDiagnostics } from '../utils/appointment-journey-diagnostics';
import { DiagnosticRow } from './appointment-journey-diagnostic-row';

interface AppointmentJourneyDiagnosticsProps {
  diagnostics: AppointmentJourneyPendingDiagnosticDto[];
  visitCode: string;
  /** false khi journey.payment đã có khối thanh toán riêng — tránh hiện 2 lần. */
  showPaymentTotal?: boolean;
}

/** Khối chỉ định CLS của lộ trình: nhóm theo trạng thái, link kết quả và tổng tiền cần trả. */
export function AppointmentJourneyDiagnostics({
  diagnostics,
  visitCode,
  showPaymentTotal = true,
}: AppointmentJourneyDiagnosticsProps) {
  const groups = groupPendingDiagnostics(diagnostics);
  const hasDiagnostics = diagnostics.length > 0;
  const totalAmount = diagnostics.reduce((sum, item) => {
    // totalAmount là tổng BE chốt cho chỉ định; chỉ ưu tiên khi có giá trị dương.
    if (
      typeof item.totalAmount === 'number' &&
      Number.isFinite(item.totalAmount) &&
      item.totalAmount > 0
    ) {
      return sum + item.totalAmount;
    }
    return typeof item.amount === 'number' && Number.isFinite(item.amount)
      ? sum + item.amount
      : sum;
  }, 0);

  return (
    <div className="mt-3">
      <p className="flex items-center gap-1.5 text-[11px] font-bold text-ink">
        {hasDiagnostics ? (
          <ClipboardList className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
        ) : (
          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
        )}
        <span>
          {hasDiagnostics
            ? 'Chỉ định cận lâm sàng chưa hoàn tất'
            : 'Chỉ định cận lâm sàng đã hoàn tất'}
        </span>
      </p>
      {!hasDiagnostics ? (
        <p className="mt-1 text-[11px] text-sub">Không còn chỉ định cận lâm sàng chờ xử lý.</p>
      ) : (
        <div className="mt-1.5 space-y-2">
          {groups.map((group) => (
            <div key={group.key} data-testid={`journey-diagnostics-${group.key}`}>
              <p className="text-[10px] font-bold tracking-wider text-sub uppercase">
                {group.label}
              </p>
              <ul className="mt-1 space-y-1.5">
                {group.items.map((diagnostic, index) => (
                  <DiagnosticRow
                    key={
                      diagnostic.orderCode?.trim() ||
                      `${diagnostic.serviceName}-${group.key}-${index}`
                    }
                    diagnostic={diagnostic}
                    visitCode={visitCode}
                  />
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}

      {showPaymentTotal && totalAmount > 0 ? (
        <div
          data-testid="journey-diagnostics-total"
          className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-sky-100 bg-white px-3 py-2 text-[11px]"
        >
          <span className="font-semibold text-sub">
            Tổng tiền cận lâm sàng:{' '}
            <span className="font-mono text-sm font-extrabold text-ink">
              {formatVnd(totalAmount)}
            </span>
          </span>
          <a
            href={`/patient/payments/visits/${encodeURIComponent(visitCode)}`}
            className="inline-flex items-center gap-1 rounded-md bg-primary px-2.5 py-1 font-bold text-white hover:bg-primary-dark"
          >
            <QrCode className="h-3 w-3" aria-hidden="true" />
            <span>Thanh toán QR</span>
          </a>
        </div>
      ) : null}
    </div>
  );
}

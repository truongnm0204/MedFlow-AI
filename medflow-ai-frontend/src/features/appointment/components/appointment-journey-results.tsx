import { ClipboardList, MapPin, UserCheck } from 'lucide-react';

import { formatDateTime } from '@/features/payment/utils/payment-format';
import { resultStatusLabel } from '@/shared/lib/status-label';

import type {
  AppointmentJourneyPendingResultDto,
  AppointmentJourneyReturnQueueDto,
} from '../types/appointment-journey.types';

interface AppointmentJourneyResultsProps {
  pendingResults: AppointmentJourneyPendingResultDto[];
  returnQueue: AppointmentJourneyReturnQueueDto | null;
  /** Instruction BE cấp cho bước kế tiếp; ưu tiên hiển thị thay hướng dẫn xác nhận có mặt mặc định. */
  nextActionInstruction?: string | null;
}

/**
 * Khối kết quả CLS + lượt quay lại. ADDITIVE: payload cũ không có 2 field này vẫn render note
 * "đã đủ kết quả" thay vì crash.
 */
export function AppointmentJourneyResults({
  pendingResults,
  returnQueue,
  nextActionInstruction,
}: AppointmentJourneyResultsProps) {
  const presenceConfirmed = returnQueue?.presenceConfirmed;
  const presenceInstruction = nextActionInstruction?.trim()
    ? nextActionInstruction
    : 'Báo điều dưỡng/lễ tân để xác nhận có mặt khi đến phòng.';

  return (
    <div className="mt-3 space-y-2" data-testid="journey-results-queue">
      {pendingResults.length > 0 ? (
        <div
          data-testid="journey-pending-results"
          className="rounded-xl border border-amber-200 bg-amber-50/60 p-3"
        >
          <p className="flex items-center gap-1.5 text-[11px] font-bold text-ink">
            <ClipboardList className="h-3.5 w-3.5 text-amber-600" aria-hidden="true" />
            <span>Còn thiếu kết quả:</span>
          </p>
          <ul className="mt-1 space-y-0.5 text-[11px] text-sub">
            {pendingResults.map((item, index) => {
              const serviceName =
                item.serviceName?.trim() || item.orderCode?.trim() || 'Chỉ định cận lâm sàng';
              const statusLabel = item.resultStatus?.trim()
                ? resultStatusLabel(item.resultStatus)
                : null;
              const showStatus = statusLabel && statusLabel !== 'Không xác định';
              const expectedLabel = formatDateTime(item.expectedAt) || 'Đang cập nhật';
              const room = [item.roomName?.trim(), item.roomLocation?.trim()]
                .filter((part): part is string => Boolean(part))
                .join(' • ');
              return (
                <li
                  key={item.orderCode?.trim() || `${serviceName}-${index}`}
                  className="space-y-0.5"
                >
                  <p>
                    <span className="font-semibold text-ink">{serviceName}</span>
                    {showStatus ? <span> • {statusLabel}</span> : null}
                  </p>
                  {room ? (
                    <p className="flex flex-wrap items-center gap-x-1 font-normal">
                      <MapPin className="h-3 w-3 shrink-0 text-primary" aria-hidden="true" />
                      <span>{room}</span>
                    </p>
                  ) : null}
                  <p className="text-[10px] font-normal text-sub">Dự kiến: {expectedLabel}</p>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}

      {returnQueue ? (
        <div
          data-testid="journey-return-queue"
          className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-3 text-[11px] font-semibold text-ink"
        >
          <span>Đã có lượt quay lại: STT </span>
          <span className="font-mono font-bold text-primary">
            {returnQueue.ticketNo?.trim() || '—'}
          </span>
          {returnQueue.roomName?.trim() ? <span> • {returnQueue.roomName.trim()}</span> : null}
          {returnQueue.roomLocation?.trim() ? (
            <span> ({returnQueue.roomLocation.trim()})</span>
          ) : null}
          {presenceConfirmed === false ? (
            <span
              data-testid="journey-return-presence-unconfirmed"
              className="ml-1.5 inline-flex items-center rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800"
            >
              Chưa xác nhận có mặt
            </span>
          ) : presenceConfirmed === true ? (
            <span
              data-testid="journey-return-presence-confirmed"
              className="ml-1.5 inline-flex items-center rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800"
            >
              Đã xác nhận có mặt
            </span>
          ) : null}
          {presenceConfirmed === false ? (
            <p
              data-testid="journey-return-presence-guidance"
              className="mt-1 flex items-start gap-1 text-[10px] font-normal text-amber-800"
            >
              <UserCheck className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />
              <span>{presenceInstruction}</span>
            </p>
          ) : null}
        </div>
      ) : null}

      {pendingResults.length === 0 && !returnQueue ? (
        <p
          data-testid="journey-results-complete-note"
          className="flex items-center gap-1.5 rounded-xl border border-sky-100 bg-white p-3 text-[11px] text-sub"
        >
          <MapPin className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
          <span>Đã đủ kết quả, lễ tân tạo lượt quay lại.</span>
        </p>
      ) : null}
    </div>
  );
}

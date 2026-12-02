import type { ReactNode } from 'react';
import { Pill } from 'lucide-react';

import { Badge } from '@/shared/ui/badge';

import type { AppointmentJourneyPharmacyQueueDto } from '../types/appointment-journey.types';
import { formatTimelineTime } from '../utils/visit-timeline-format';

interface AppointmentJourneyPharmacyProps {
  pharmacyQueue: AppointmentJourneyPharmacyQueueDto;
  className?: string;
}

/**
 * Khối nhà thuốc trong journey. Chỉ đọc `pharmacyQueue` đã chuẩn hoá; state lạ không render
 * để payload tương lai không làm vỡ UI.
 */
export function AppointmentJourneyPharmacy({
  pharmacyQueue,
  className = '',
}: AppointmentJourneyPharmacyProps) {
  const { state, ticketNo, roomLocation, readyAt, dispensedAt } = pharmacyQueue;
  const ticket = ticketNo?.trim() || '—';
  const readyTime = formatTimelineTime(readyAt);
  const dispensedTime = formatTimelineTime(dispensedAt);

  let content: ReactNode;
  if (state === 'WAITING_PAYMENT') {
    content = (
      <p className="text-[11px] font-semibold text-amber-800">
        Có đơn thuốc — đến quầy nhà thuốc{roomLocation ? ` ${roomLocation}` : ''} để thanh toán
      </p>
    );
  } else if (state === 'PREPARING') {
    content = (
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone="sky">STT {ticket}</Badge>
        <span className="text-[11px] font-semibold text-ink">Đang soạn thuốc</span>
      </div>
    );
  } else if (state === 'READY') {
    content = (
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone="emerald">STT {ticket}</Badge>
        <span className="text-[11px] font-semibold text-ink">
          Thuốc đã sẵn sàng — mời {ticket} đến quầy
        </span>
        {readyTime ? <span className="text-[11px] text-sub">Sẵn sàng lúc {readyTime}</span> : null}
      </div>
    );
  } else if (state === 'DISPENSED') {
    content = (
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone="slate">Đã nhận thuốc</Badge>
        {dispensedTime ? (
          <span className="text-[11px] text-sub">Nhận lúc {dispensedTime}</span>
        ) : null}
      </div>
    );
  } else if (state === 'NOT_COLLECTED') {
    content = <Badge tone="rose">Không lấy thuốc tại viện</Badge>;
  } else {
    return null;
  }

  return (
    <div
      data-testid="journey-pharmacy"
      data-state={state}
      className={`mt-2 rounded-xl border border-emerald-100 bg-emerald-50/40 p-3 ${className}`}
    >
      <p className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-sub">
        <Pill className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
        <span>Nhà thuốc</span>
        {pharmacyQueue.servicePointName?.trim() ? (
          <span className="font-medium normal-case tracking-normal">
            • {pharmacyQueue.servicePointName.trim()}
          </span>
        ) : null}
      </p>
      <div className="mt-1">{content}</div>
    </div>
  );
}

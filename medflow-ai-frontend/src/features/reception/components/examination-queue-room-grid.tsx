import { AlertTriangle, Clock3, Megaphone, Stethoscope, Users } from 'lucide-react';

import { Badge } from '@/shared/ui/badge';

import type { ServicePointQueueDto } from '../types/examination-queue.types';

/** Ngưỡng cảnh báo phòng đông: số lượt đang chờ tại phòng. */
export const QUEUE_ROOM_CROWDED_WAITING_THRESHOLD = 8;

export interface ExaminationQueueRoomGridProps {
  servicePoints: ServicePointQueueDto[];
  selectedServicePointId: string;
  onOpenRoom: (servicePoint: ServicePointQueueDto) => void;
}

export function ExaminationQueueRoomGrid({
  servicePoints,
  selectedServicePointId,
  onOpenRoom,
}: ExaminationQueueRoomGridProps) {
  if (servicePoints.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-border bg-white px-4 py-8 text-center text-xs text-sub">
        Không có phòng khám nào thuộc khoa đang chọn.
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {servicePoints.map((servicePoint) => {
        const isSelected = servicePoint.servicePointId === selectedServicePointId;
        const isCrowded = servicePoint.waitingCount >= QUEUE_ROOM_CROWDED_WAITING_THRESHOLD;

        return (
          <button
            key={servicePoint.servicePointId}
            type="button"
            onClick={() => onOpenRoom(servicePoint)}
            aria-pressed={isSelected}
            aria-label={`Mở hàng đợi phòng ${servicePoint.roomCode} — ${servicePoint.roomName}`}
            className={`rounded-2xl border bg-white p-4 text-left shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 ${
              isSelected
                ? 'border-primary ring-1 ring-primary/30'
                : 'border-border hover:border-primary/50 hover:bg-canvas/40'
            }`}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-lg bg-primary/10 px-2 py-1 font-mono text-[11px] font-extrabold text-primary">
                    {servicePoint.roomCode}
                  </span>
                  <span className="truncate text-sm font-bold text-navy">
                    {servicePoint.roomName}
                  </span>
                </div>
                <div className="mt-1.5 flex items-center gap-1.5 text-[11px] text-sub">
                  <Stethoscope className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
                  <span className="truncate">{servicePoint.doctorName}</span>
                </div>
              </div>
              <div className="flex shrink-0 flex-col items-end gap-1">
                {!servicePoint.isActive && (
                  <Badge tone="rose">
                    <AlertTriangle className="mr-1 h-3 w-3" aria-hidden="true" />
                    Tạm ngưng
                  </Badge>
                )}
                {isCrowded && (
                  <Badge tone="amber">
                    <Users className="mr-1 h-3 w-3" aria-hidden="true" />
                    Đông bệnh nhân
                  </Badge>
                )}
              </div>
            </div>

            <div className="mt-3 grid grid-cols-2 gap-2 rounded-xl border border-border bg-canvas/50 p-2.5">
              <div>
                <div className="flex items-center gap-1 text-[10px] font-semibold uppercase text-sub">
                  <Megaphone className="h-3 w-3" aria-hidden="true" />
                  Đang phục vụ
                </div>
                <div className="mt-0.5 font-mono text-sm font-extrabold text-emerald-700">
                  {servicePoint.currentServingTicketNo ?? 'Chưa gọi'}
                </div>
              </div>
              <div>
                <div className="flex items-center gap-1 text-[10px] font-semibold uppercase text-sub">
                  <Clock3 className="h-3 w-3" aria-hidden="true" />
                  Kế tiếp
                </div>
                <div className="mt-0.5 font-mono text-sm font-bold text-navy">
                  {servicePoint.nextTicketNo ?? '—'}
                </div>
              </div>
            </div>

            <div className="mt-2.5 text-[11px] font-medium text-sub">
              {servicePoint.waitingCount} chờ • {servicePoint.inProgressCount} đang khám •{' '}
              {servicePoint.completedCount} xong
            </div>
          </button>
        );
      })}
    </div>
  );
}

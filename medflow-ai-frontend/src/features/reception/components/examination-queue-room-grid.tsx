import { AlertTriangle, Clock3, Megaphone, Stethoscope, Users } from 'lucide-react';

import { Badge } from '@/shared/ui/badge';

import type { RoomSummaryItemDto } from '../types/examination-queue.types';

/** Ngưỡng cảnh báo phòng đông: số lượt đang chờ tại phòng. */
export const QUEUE_ROOM_CROWDED_WAITING_THRESHOLD = 8;

export interface ExaminationQueueRoomGridProps {
  rooms: RoomSummaryItemDto[];
  selectedServicePointId: string;
  onOpenRoom: (room: RoomSummaryItemDto) => void;
}

export function ExaminationQueueRoomGrid({
  rooms,
  selectedServicePointId,
  onOpenRoom,
}: ExaminationQueueRoomGridProps) {
  if (rooms.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-border bg-white px-4 py-8 text-center text-xs text-sub">
        Không có phòng khám nào thuộc khoa đang chọn.
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {rooms.map((room) => {
        const isSelected = room.servicePointId === selectedServicePointId;
        const isCrowded = room.waitingCount >= QUEUE_ROOM_CROWDED_WAITING_THRESHOLD;
        const hasActivity = room.waitingCount + room.inProgressCount + room.completedCount > 0;

        // Phòng trống: thẻ gọn, không lặp khối "Chưa gọi —" vô nghĩa.
        if (!hasActivity) {
          return (
            <button
              key={room.servicePointId}
              type="button"
              onClick={() => onOpenRoom(room)}
              aria-pressed={isSelected}
              aria-label={`Mở hàng đợi phòng ${room.roomCode} — ${room.roomName}`}
              className={`flex items-center justify-between gap-3 rounded-2xl border bg-white px-4 py-3 text-left shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 ${
                isSelected
                  ? 'border-primary ring-1 ring-primary/30'
                  : 'border-border hover:border-primary/50 hover:bg-canvas/40'
              }`}
            >
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <span className="rounded-lg bg-primary/10 px-2 py-1 font-mono text-[11px] font-extrabold text-primary">
                  {room.roomCode}
                </span>
                <span className="truncate text-sm font-bold text-navy">{room.roomName}</span>
                <span className="truncate text-[11px] text-sub">
                  {room.doctorName} • {room.departmentName}
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                {!room.isActive && (
                  <Badge tone="rose">
                    <AlertTriangle className="mr-1 h-3 w-3" aria-hidden="true" />
                    Tạm ngưng
                  </Badge>
                )}
                <span className="text-[11px] font-medium text-sub">Không có hoạt động</span>
              </div>
            </button>
          );
        }

        return (
          <button
            key={room.servicePointId}
            type="button"
            onClick={() => onOpenRoom(room)}
            aria-pressed={isSelected}
            aria-label={`Mở hàng đợi phòng ${room.roomCode} — ${room.roomName}`}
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
                    {room.roomCode}
                  </span>
                  <span className="truncate text-sm font-bold text-navy">{room.roomName}</span>
                </div>
                <div className="mt-1.5 flex items-center gap-1.5 text-[11px] text-sub">
                  <Stethoscope className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
                  <span className="truncate">
                    {room.doctorName} • {room.departmentName}
                  </span>
                </div>
              </div>
              <div className="flex shrink-0 flex-col items-end gap-1">
                {!room.isActive && (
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
                  {room.currentTicketNo ?? 'Chưa gọi'}
                </div>
                <div className="truncate text-[10px] text-sub">
                  {room.currentPatientName ?? '—'}
                </div>
              </div>
              <div>
                <div className="flex items-center gap-1 text-[10px] font-semibold uppercase text-sub">
                  <Clock3 className="h-3 w-3" aria-hidden="true" />
                  Kế tiếp
                </div>
                <div className="mt-0.5 font-mono text-sm font-bold text-navy">
                  {room.nextTicketNo ?? '—'}
                </div>
                <div className="truncate text-[10px] text-sub">{room.nextPatientName ?? '—'}</div>
              </div>
            </div>

            <div className="mt-2.5 text-[11px] font-medium text-sub">
              {room.waitingCount} chờ • {room.inProgressCount} đang khám • {room.completedCount}{' '}
              xong
            </div>
          </button>
        );
      })}
    </div>
  );
}

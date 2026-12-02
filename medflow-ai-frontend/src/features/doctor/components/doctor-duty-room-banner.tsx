import type { UseQueryResult } from '@tanstack/react-query';
import { Clock, Stethoscope } from 'lucide-react';

import { getErrorDetail } from '@/shared/lib/get-error-message';
import { Alert } from '@/shared/ui/alert';

import type { DoctorDutyRoom } from '../types/doctor-duty-room.types';
import { formatDutyRoomSlot } from '../utils/duty-room';

interface DoctorDutyRoomBannerProps {
  query: UseQueryResult<DoctorDutyRoom | null, Error>;
  className?: string;
}

/**
 * Header phòng đang trực. Contract đã merge ở backend (BE 3d32f40).
 * `null` = ngoài ca trực (không phải lỗi); lỗi mạng hiển thị lỗi thật.
 */
export function DoctorDutyRoomBanner({ query, className = '' }: DoctorDutyRoomBannerProps) {
  const { data, isPending, isError, error, refetch } = query;
  const errorDetail = getErrorDetail(error);

  if (isPending) {
    return (
      <div
        role="status"
        aria-live="polite"
        className={`rounded-xl border border-border bg-white px-4 py-3 text-xs text-sub ${className}`}
      >
        Đang tải phòng đang trực...
      </div>
    );
  }

  if (isError) {
    return (
      <div className={className}>
        <Alert tone="error">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="space-y-1">
              <div className="text-sm font-bold">Không tải được phòng đang trực</div>
              {errorDetail && <div>{errorDetail}</div>}
            </div>
            <button
              type="button"
              onClick={() => void refetch()}
              className="rounded-lg border border-rose-300 bg-white px-3 py-1 text-xs font-semibold text-rose-700 transition-colors hover:bg-rose-50"
            >
              Thử lại
            </button>
          </div>
        </Alert>
      </div>
    );
  }

  if (!data) {
    return (
      <div
        className={`flex flex-wrap items-center gap-2 rounded-xl border border-border bg-white px-4 py-3 text-xs text-sub ${className}`}
      >
        <Clock aria-hidden="true" className="h-4 w-4 shrink-0 text-slate-400" />
        <span className="font-semibold text-ink">Ngoài ca trực</span>
        <span>Chưa có phòng trực được gán cho ca hiện tại.</span>
      </div>
    );
  }

  const roomLabel = data.roomName || data.roomCode || data.servicePointName || 'Chưa có phòng trực';
  const slotLabel = formatDutyRoomSlot(data.slotStartsAt, data.slotEndsAt);

  return (
    <div
      className={`flex flex-wrap items-center gap-2 rounded-xl border border-sky-200 bg-sky-50 px-4 py-3 text-xs text-sky-900 ${className}`}
    >
      <Stethoscope aria-hidden="true" className="h-4 w-4 shrink-0 text-primary" />
      <span className="font-semibold">
        Phòng đang trực: {roomLabel}
        {slotLabel ? ` (${slotLabel})` : ''}
      </span>
      {data.roomCode && data.roomName ? (
        <span className="rounded-md border border-sky-200 bg-white px-2 py-0.5 font-mono text-[10px] font-semibold text-sky-700">
          {data.roomCode}
        </span>
      ) : null}
    </div>
  );
}

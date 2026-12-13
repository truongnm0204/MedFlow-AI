import { returnScheduleStatusLabel } from '@/shared/lib/status-label';
import { Badge } from '@/shared/ui/badge';

import {
  isIncompleteReturnSchedule,
  type VisitReturnScheduleDto,
} from '../types/return-schedule.types';

function formatDateTimeLabel(iso?: string | null): string {
  if (!iso) return '—';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return parsed.toLocaleString('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

const STATUS_BADGE_TONES: Record<string, 'sky' | 'emerald' | 'amber' | 'rose' | 'slate'> = {
  SCHEDULED: 'sky',
  RESCHEDULED: 'amber',
  ARRIVED: 'emerald',
  NO_SHOW: 'rose',
  INCOMPLETE: 'rose',
  CANCELLED: 'slate',
};

interface ReturnScheduleTableProps {
  items: VisitReturnScheduleDto[];
  selectedScheduleKey?: string | null;
  onSelectSchedule: (item: VisitReturnScheduleDto) => void;
}

export function ReturnScheduleTable({
  items,
  selectedScheduleKey,
  onSelectSchedule,
}: ReturnScheduleTableProps) {
  return (
    <div className="overflow-x-auto">
      <table
        className="w-full min-w-[760px] border-collapse text-xs"
        aria-label="Danh sách phiếu hẹn trả kết quả"
      >
        <thead>
          <tr className="border-b border-border bg-canvas text-left">
            <th className="px-3 py-2.5 font-bold uppercase tracking-wider text-sub">Mã phiếu</th>
            <th className="px-3 py-2.5 font-bold uppercase tracking-wider text-sub">Bệnh nhân</th>
            <th className="px-3 py-2.5 font-bold uppercase tracking-wider text-sub">
              Dự kiến đủ KQ
            </th>
            <th className="px-3 py-2.5 font-bold uppercase tracking-wider text-sub">
              Hẹn quay lại
            </th>
            <th className="px-3 py-2.5 font-bold uppercase tracking-wider text-sub">Trạng thái</th>
            <th className="px-3 py-2.5 font-bold uppercase tracking-wider text-sub">Đổi lịch</th>
          </tr>
        </thead>
        <tbody>
          {items.length === 0 ? (
            <tr>
              <td colSpan={6} className="px-3 py-8 text-center text-sm text-sub">
                Không có phiếu hẹn trả kết quả nào phù hợp bộ lọc hiện tại.
              </td>
            </tr>
          ) : (
            items.map((item) => {
              const isSelected =
                selectedScheduleKey !== null &&
                selectedScheduleKey !== undefined &&
                (selectedScheduleKey === item.scheduleCode ||
                  selectedScheduleKey === String(item.id));
              const incomplete = isIncompleteReturnSchedule(item);
              const tone = STATUS_BADGE_TONES[item.status?.trim().toUpperCase()] ?? 'slate';
              return (
                <tr
                  key={item.scheduleCode || item.id}
                  data-testid={`return-schedule-row-${item.scheduleCode}`}
                  onClick={() => onSelectSchedule(item)}
                  className={`cursor-pointer border-b border-border transition-colors hover:bg-sky-50/60 ${
                    isSelected ? 'bg-sky-50' : ''
                  }`}
                >
                  <td className="px-3 py-2.5">
                    <span className="font-mono font-bold text-primary">{item.scheduleCode}</span>
                    {item.visitCode && (
                      <span className="mt-0.5 block font-mono text-[10px] text-sub">
                        {item.visitCode}
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2.5">
                    <span className="font-semibold text-ink">{item.patientName ?? '—'}</span>
                    {item.patientCode && (
                      <span className="mt-0.5 block font-mono text-[10px] text-sub">
                        {item.patientCode}
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2.5 font-medium text-ink">
                    {formatDateTimeLabel(item.expectedResultAt)}
                  </td>
                  <td className="px-3 py-2.5 font-semibold text-navy">
                    {formatDateTimeLabel(item.scheduledReturnAt)}
                  </td>
                  <td className="px-3 py-2.5">
                    <Badge tone={tone}>
                      {item.statusLabel || returnScheduleStatusLabel(item.status)}
                    </Badge>
                    {incomplete && (
                      <span data-testid="incomplete-badge" className="ml-1">
                        <Badge tone="rose">Incomplete Visit</Badge>
                      </span>
                    )}
                    {item.cancelReason && (
                      <span
                        className="mt-0.5 block max-w-[220px] truncate text-[10px] text-sub"
                        title={`Lý do huỷ: ${item.cancelReason}`}
                      >
                        Lý do huỷ: {item.cancelReason}
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2.5 font-mono text-ink">{item.rescheduleCount}</td>
                </tr>
              );
            })
          )}
        </tbody>
      </table>
    </div>
  );
}

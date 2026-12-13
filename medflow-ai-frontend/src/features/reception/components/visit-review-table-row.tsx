import { Badge } from '@/shared/ui/badge';

import {
  type PendingVisitReviewItemDto,
  pendingVisitStatusLabel,
} from '../types/visit-review.types';
import { formatQueueDate } from '../utils/queue-datetime';

function formatDateTime(value: string | null): string {
  if (!value) return '—';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return formatQueueDate(value) ?? '—';
  return parsed.toLocaleString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

interface VisitReviewTableRowProps {
  item: PendingVisitReviewItemDto;
  thresholdDays: number | null;
}

/** Một dòng bảng rà soát visit — chỉ đọc, field thiếu hiển thị "—". */
export function VisitReviewTableRow({ item, thresholdDays }: VisitReviewTableRowProps) {
  const ticket = item.queueTicket;
  const overdue =
    item.daysPending !== null && thresholdDays !== null && item.daysPending > thresholdDays;

  return (
    <tr className="align-top hover:bg-canvas/60">
      <td className="px-4 py-3">
        <span className="font-mono font-bold text-primary">{item.visitCode ?? '—'}</span>
      </td>
      <td className="px-4 py-3">
        <div className="font-semibold text-ink">{item.patientName ?? '—'}</div>
        <div className="mt-0.5 font-mono text-[10px] text-sub">{item.patientCode ?? '—'}</div>
      </td>
      <td className="px-4 py-3">
        <Badge tone="amber">{pendingVisitStatusLabel(item)}</Badge>
      </td>
      <td className="px-4 py-3">
        <div className="text-ink">{item.examinationRoomName ?? '—'}</div>
        <div className="mt-0.5 text-[10px] text-sub">{item.assignedDoctorName ?? '—'}</div>
      </td>
      <td className="px-4 py-3 text-right">
        {item.daysPending !== null ? (
          <span className={`font-mono font-bold ${overdue ? 'text-rose-600' : 'text-amber-700'}`}>
            {item.daysPending} ngày
          </span>
        ) : (
          <span className="text-sub">—</span>
        )}
      </td>
      <td className="px-4 py-3">
        {ticket ? (
          <div>
            <span className="font-mono font-semibold text-ink">{ticket.ticketNo ?? '—'}</span>
            <div className="mt-0.5 text-[10px] text-sub">
              {ticket.roomName ?? '—'}
              {' · '}
              {formatQueueDate(ticket.queueDate) ?? '—'}
            </div>
          </div>
        ) : (
          <span className="text-sub">—</span>
        )}
      </td>
      <td className="px-4 py-3 font-mono text-sub">{formatDateTime(item.lastActivityAt)}</td>
    </tr>
  );
}

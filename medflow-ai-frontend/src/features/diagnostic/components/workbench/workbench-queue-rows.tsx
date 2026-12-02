import { MapPin } from 'lucide-react';

import { Badge } from '@/shared/ui/badge';
import { queueStatusLabel } from '@/shared/lib/status-label';

import { priorityLabel } from '../../lib/diagnostic-workbench';
import { queueStatusTone } from '../../lib/diagnostic-my-room-queue';
import type { DiagnosticQueueEntryItemDto } from '../../types/diagnostic.types';

interface WorkbenchQueueRowsProps {
  entries: DiagnosticQueueEntryItemDto[];
  selectedOrderCode: string | null;
  onSelect: (orderCode: string) => void;
}

export function WorkbenchQueueRows({
  entries,
  selectedOrderCode,
  onSelect,
}: WorkbenchQueueRowsProps) {
  if (entries.length === 0) return null;

  return (
    <ul data-testid="workbench-queue-rows" className="space-y-1.5">
      {entries.map((entry) => {
        const orderCode = entry.orderCode?.trim() ?? '';
        const isSelected =
          Boolean(orderCode) && orderCode.toUpperCase() === (selectedOrderCode ?? '').toUpperCase();
        return (
          <li key={entry.formattedQueueEntryId}>
            <button
              type="button"
              disabled={!orderCode}
              onClick={() => orderCode && onSelect(orderCode)}
              data-testid={`workbench-row-${entry.formattedQueueEntryId}`}
              title={!orderCode ? 'Lượt chưa có mã phiếu chỉ định để mở kết quả' : undefined}
              className={`w-full rounded-xl border px-3 py-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 disabled:cursor-not-allowed disabled:opacity-60 ${
                isSelected
                  ? 'border-primary bg-sky-50/80 shadow-sm'
                  : 'border-border bg-white hover:border-primary/40 hover:bg-canvas/70'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="inline-flex h-6 min-w-11 items-center justify-center rounded-md bg-navy px-1.5 font-mono text-[11px] font-bold text-white">
                    {entry.ticketNo || '—'}
                  </span>
                  <Badge tone={queueStatusTone(entry.status)}>
                    {entry.statusLabel || queueStatusLabel(entry.status)}
                  </Badge>
                  {priorityLabel(entry.priorityLabel || entry.priority) !== 'Bình thường' ? (
                    <Badge tone="rose">
                      {entry.priorityLabel || priorityLabel(entry.priority)}
                    </Badge>
                  ) : null}
                </div>
                <span className="font-mono text-[10px] font-semibold text-sub">
                  {orderCode || 'Thiếu mã phiếu'}
                </span>
              </div>

              <p className="mt-1 truncate text-xs font-bold text-ink">{entry.patientName}</p>
              <p className="truncate text-[11px] text-sub">{entry.serviceName}</p>
              <p className="mt-0.5 flex items-center gap-1 truncate text-[10px] text-sub">
                <MapPin className="h-3 w-3" aria-hidden="true" />
                {entry.roomName || entry.servicePointName || 'Chưa rõ phòng'}
              </p>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

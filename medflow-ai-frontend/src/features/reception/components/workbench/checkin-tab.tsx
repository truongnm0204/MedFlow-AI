import { RefreshCw } from 'lucide-react';

import { Alert } from '@/shared/ui/alert';
import { Badge } from '@/shared/ui/badge';
import { Button } from '@/shared/ui/button';
import { Spinner } from '@/shared/ui/spinner';

import type { WorkbenchAppointment } from '../../types/workbench.types';

interface CheckInTabProps {
  rows: WorkbenchAppointment[];
  loading: boolean;
  errorText?: string | null;
  onRetry: () => void;
  onOpen: (row: WorkbenchAppointment) => void;
}

function timingBadge(row: WorkbenchAppointment) {
  if (!row.timing) return null;
  if (row.timing.state === 'not-open') return <Badge tone="slate">Chưa tới giờ check-in</Badge>;
  if (row.timing.state === 'expired') return <Badge tone="rose">Quá hạn slot</Badge>;
  if (row.timing.state === 'late') {
    const minutes = row.lateMinutes ?? row.timing.minutesFromScheduled;
    return <Badge tone="amber">{minutes ? `Muộn ${minutes} phút` : 'Đến muộn'}</Badge>;
  }
  if (row.timing.state === 'early') return <Badge tone="sky">Đến sớm</Badge>;
  return <Badge tone="emerald">Đúng giờ</Badge>;
}

export function CheckInTab({ rows, loading, errorText, onRetry, onOpen }: CheckInTabProps) {
  if (loading) {
    return (
      <div
        role="status"
        className="flex items-center justify-center gap-2 rounded-xl border border-border bg-canvas px-4 py-10 text-xs font-medium text-sub"
      >
        <Spinner className="h-4 w-4" />
        Đang tải danh sách chờ check-in...
      </div>
    );
  }

  if (errorText) {
    return (
      <div className="space-y-3">
        <Alert tone="error">{errorText}</Alert>
        <Button variant="secondary" size="sm" type="button" onClick={onRetry}>
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          Thử lại
        </Button>
      </div>
    );
  }

  if (rows.length === 0) {
    return (
      <p
        data-testid="checkin-empty"
        className="rounded-xl border border-dashed border-border bg-canvas px-4 py-10 text-center text-xs text-sub"
      >
        Không có bệnh nhân chờ check-in hôm nay.
      </p>
    );
  }

  return (
    <div className="overflow-hidden rounded-xl border border-border">
      <div
        aria-hidden="true"
        className="hidden grid-cols-[64px_minmax(0,2fr)_minmax(0,2fr)_auto_72px] gap-3 border-b border-border bg-canvas px-4 py-2 text-[10px] font-bold uppercase tracking-wide text-sub md:grid"
      >
        <span>Giờ hẹn</span>
        <span>Bệnh nhân</span>
        <span>Bác sĩ / phòng</span>
        <span>Trạng thái</span>
        <span className="text-right">STT</span>
      </div>
      <ul className="divide-y divide-border">
        {rows.map((row) => (
          <li key={row.appointment.appointmentId}>
            <button
              type="button"
              onClick={() => onOpen(row)}
              aria-label={`Mở bệnh nhân ${row.appointment.patientName}`}
              className="grid w-full grid-cols-1 items-center gap-2 px-4 py-3 text-left transition-colors hover:bg-canvas focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/40 md:grid-cols-[64px_minmax(0,2fr)_minmax(0,2fr)_auto_72px] md:gap-3"
            >
              <div>
                <div className="font-mono text-sm font-bold text-navy">{row.timeLabel}</div>
                <div className="text-[10px] text-sub">{row.dateLabel}</div>
              </div>
              <div className="min-w-0">
                <div className="truncate text-sm font-semibold text-ink">
                  {row.appointment.patientName}
                </div>
                <div className="truncate text-[11px] text-sub">{row.appointment.patientCode}</div>
              </div>
              <div className="min-w-0 text-[11px] text-sub">
                <div className="truncate text-ink">{row.appointment.doctorName ?? '—'}</div>
                <div className="truncate">
                  {row.appointment.departmentName ?? '—'} • {row.appointment.roomName ?? '—'}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge tone={row.appointment.status === 'CHECKED_IN' ? 'emerald' : 'sky'}>
                  {row.appointment.status === 'CHECKED_IN' ? 'Đã check-in' : 'Chờ check-in'}
                </Badge>
                {timingBadge(row)}
              </div>
              <div className="font-mono text-xs font-bold text-navy md:text-right">
                {row.ticketNo ?? '—'}
              </div>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

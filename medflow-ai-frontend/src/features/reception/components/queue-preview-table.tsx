import { Banknote, FileX2, Printer, Route } from 'lucide-react';

import { getHospitalTodayIso } from '@/shared/lib/hospital-date';
import { formatLateQueueOrderNote } from '@/shared/lib/late-recovery';
import { Badge } from '@/shared/ui/badge';
import { Pagination } from '@/shared/ui/pagination';

import { PRIORITY_LABELS } from '@/shared/lib/priority';
import type { QueueEntry, QueueStatus } from '../types/reception.types';
import {
  formatQueueDate,
  isAppointmentLate,
  resolveAppointmentLateMinutes,
  resolveEntryDateLabel,
} from '../utils/queue-datetime';

interface QueuePreviewTableProps {
  /** Entries của trang hiện tại do server trả về. */
  entries: QueueEntry[];
  /** Ngày hàng đợi đang xem — fallback khi entry chưa có field ngày. */
  queueDate?: string;
  totalItems: number;
  currentPage: number;
  pageSize: number;
  onPageChange: (page: number) => void;
  onSelectPatient?: (patientCode: string) => void;
  onTransferRoom?: (entry: QueueEntry) => void;
  onPrintTicket?: (entry: QueueEntry) => void;
  onAssignRoom?: (entry: QueueEntry) => void;
  onCollectCash?: (entry: QueueEntry) => void;
  onRecordDiagnosticDecline?: (entry: QueueEntry) => void;
  onViewJourney?: (entry: QueueEntry) => void;
}

const STATUS_META: Record<
  QueueStatus,
  { label: string; tone: 'sky' | 'emerald' | 'amber' | 'slate' | 'rose' }
> = {
  WAITING: { label: 'Đang chờ', tone: 'amber' },
  CALLED: { label: 'Đã gọi', tone: 'sky' },
  IN_PROGRESS: { label: 'Đang khám', tone: 'emerald' },
  RESERVED_NOT_ARRIVED: { label: 'Đã hẹn – chưa đến quầy', tone: 'amber' },
  DONE: { label: 'Xong', tone: 'slate' },
  SKIPPED: { label: 'Bỏ lượt', tone: 'rose' },
};

const PRIORITY_LABEL: Record<QueueEntry['priority'], string> = {
  ...PRIORITY_LABELS,
  NORMAL: '',
};

export function QueuePreviewTable({
  entries,
  queueDate,
  totalItems,
  currentPage,
  pageSize,
  onPageChange,
  onSelectPatient,
  onTransferRoom,
  onPrintTicket,
  onAssignRoom,
  onCollectCash,
  onRecordDiagnosticDecline,
  onViewJourney,
}: QueuePreviewTableProps) {
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const safePage = Math.min(Math.max(currentPage, 1), totalPages);
  const fallbackDateLabel =
    formatQueueDate(queueDate) ?? formatQueueDate(getHospitalTodayIso()) ?? '—';
  // Server đã lọc activeOnly và sắp theo giờ check-in; FE giữ nguyên thứ tự trang.
  const visibleEntries = entries;

  return (
    <div>
      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead>
            <tr className="text-left text-[10px] font-bold uppercase tracking-wider text-slate-400 border-b border-slate-200">
              <th className="py-2 pr-3">Số</th>
              <th className="py-2 pr-3">Bệnh nhân</th>
              <th className="py-2 pr-3">Loại</th>
              <th className="py-2 pr-3">Phòng</th>
              <th className="py-2 pr-3">Check-in</th>
              <th className="py-2 pr-3">Ưu tiên</th>
              <th className="py-2 pr-3">Trạng thái</th>
              <th className="py-2 pr-3 text-right">Phiếu khám</th>
              {(onTransferRoom ||
                onAssignRoom ||
                onCollectCash ||
                onRecordDiagnosticDecline ||
                onViewJourney) && <th className="py-2 text-right">Điều phối</th>}
            </tr>
          </thead>
          <tbody>
            {visibleEntries.map((entry) => {
              const statusMeta = STATUS_META[entry.status] ?? {
                label: entry.status,
                tone: 'slate' as const,
              };
              const lateEntry = entry.arrivalClass === 'LATE' || isAppointmentLate(entry) === true;
              const lateMinutes = resolveAppointmentLateMinutes(entry);
              return (
                <tr
                  key={entry.id}
                  className="border-b border-slate-100 last:border-0 hover:bg-slate-50"
                >
                  <td className="py-2.5 pr-3 font-mono font-bold text-slate-800">
                    {entry.ticketNo}
                  </td>
                  <td className="py-2.5 pr-3">
                    <button
                      type="button"
                      onClick={() => onSelectPatient?.(entry.patientCode)}
                      aria-label={`Xem chi tiết bệnh nhân ${entry.patientName}`}
                      className="font-semibold text-navy hover:text-primary hover:underline text-left"
                    >
                      {entry.patientName}
                    </button>
                    <div className="text-[10px] text-slate-400 font-mono">{entry.patientCode}</div>
                  </td>
                  <td className="py-2.5 pr-3">
                    <Badge tone={entry.visitType === 'WALK_IN' ? 'rose' : 'sky'}>
                      {entry.visitType === 'WALK_IN' ? 'Walk-in' : 'Hẹn trước'}
                    </Badge>
                  </td>
                  <td className="py-2.5 pr-3 font-mono text-slate-600">{entry.room}</td>
                  <td className="py-2.5 pr-3 tabular-nums text-slate-600">
                    <div>{entry.checkedInAt}</div>
                    <div className="text-[10px] font-mono text-slate-400">
                      {resolveEntryDateLabel(entry, fallbackDateLabel)}
                    </div>
                  </td>
                  <td className="py-2.5 pr-3 text-slate-500">
                    {entry.priority === 'NORMAL'
                      ? ''
                      : (PRIORITY_LABEL[entry.priority] ?? entry.priority)}
                  </td>
                  <td className="py-2.5 pr-3">
                    <div className="flex flex-wrap items-center gap-1">
                      <Badge tone={statusMeta.tone}>{statusMeta.label}</Badge>
                      {lateEntry && <Badge tone="amber">Đến muộn</Badge>}
                      {lateEntry && (lateMinutes ?? 0) > 0 && (
                        <span className="text-[10px] font-semibold text-amber-700">
                          {lateMinutes} phút
                        </span>
                      )}
                    </div>
                    {lateEntry && (
                      <div className="mt-1 text-[10px] font-semibold text-amber-700">
                        {formatLateQueueOrderNote(entry.checkedInAt)}
                      </div>
                    )}
                  </td>
                  <td className="py-2.5 text-right">
                    <button
                      type="button"
                      onClick={() => onPrintTicket?.(entry)}
                      aria-label={`In phiếu khám cho ${entry.patientName}`}
                      className="inline-flex items-center gap-1 rounded-lg border border-border bg-white px-2.5 py-1 text-[11px] font-semibold text-navy transition-colors hover:border-primary hover:bg-canvas hover:text-primary"
                    >
                      <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>In phiếu</span>
                    </button>
                  </td>
                  {(onTransferRoom ||
                    onAssignRoom ||
                    onCollectCash ||
                    onRecordDiagnosticDecline ||
                    onViewJourney) && (
                    <td className="py-2.5 text-right">
                      <div className="inline-flex items-center justify-end gap-1.5">
                        {onViewJourney && entry.visitCode && (
                          <button
                            type="button"
                            onClick={() => onViewJourney(entry)}
                            aria-label={`Xem lộ trình lượt khám của ${entry.patientName}`}
                            className="inline-flex items-center gap-1 rounded-lg border border-border bg-white px-2.5 py-1 text-[11px] font-semibold text-primary hover:bg-canvas focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
                          >
                            <Route className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Xem lộ trình</span>
                          </button>
                        )}
                        {onCollectCash && (
                          <button
                            type="button"
                            onClick={() => onCollectCash(entry)}
                            aria-label={`Thu tiền cho ${entry.patientName}`}
                            className="inline-flex items-center gap-1 rounded-lg border border-border bg-white px-2.5 py-1 text-[11px] font-semibold text-emerald-700 hover:bg-canvas focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            <Banknote className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Thu tiền</span>
                          </button>
                        )}
                        {onAssignRoom && (
                          <button
                            type="button"
                            disabled={entry.status === 'IN_PROGRESS' || entry.status === 'DONE'}
                            onClick={() => onAssignRoom(entry)}
                            aria-label={`Phân buồng khám cho ${entry.patientName}`}
                            className="rounded-lg border border-border bg-white px-2.5 py-1 text-[11px] font-semibold text-primary hover:bg-canvas focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            Phân phòng
                          </button>
                        )}
                        {onTransferRoom && (
                          <button
                            type="button"
                            disabled={entry.status === 'IN_PROGRESS' || entry.status === 'DONE'}
                            onClick={() => onTransferRoom(entry)}
                            aria-label={`Chuyển phòng khám cho ${entry.patientName}`}
                            className="rounded-lg border border-border bg-white px-2.5 py-1 text-[11px] font-semibold text-primary hover:bg-canvas focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            Chuyển phòng
                          </button>
                        )}
                        {onRecordDiagnosticDecline && (
                          <button
                            type="button"
                            disabled={entry.status === 'DONE' || entry.status === 'SKIPPED'}
                            onClick={() => onRecordDiagnosticDecline(entry)}
                            aria-label={`Ghi nhận từ chối chỉ định CLS cho ${entry.patientName}`}
                            className="inline-flex items-center gap-1 rounded-lg border border-border bg-white px-2.5 py-1 text-[11px] font-semibold text-rose-700 hover:bg-canvas focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            <FileX2 className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Từ chối CLS</span>
                          </button>
                        )}
                      </div>
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {totalItems > 0 ? (
        <Pagination
          totalItems={totalItems}
          currentPage={safePage}
          pageSize={pageSize}
          onPageChange={onPageChange}
          itemLabel="lượt"
        />
      ) : null}
    </div>
  );
}

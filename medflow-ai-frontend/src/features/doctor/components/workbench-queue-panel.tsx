import { Search } from 'lucide-react';
import { useMemo, useState } from 'react';

import { RoleQueueList, type RoleQueueTab } from '@/shared/components/journey';
import { Badge } from '@/shared/ui/badge';

import type { DoctorAssignedQueueEntryDto } from '../types/doctor-assigned-queue.types';
import {
  entryStatusMeta,
  isEntryCheckedIn,
  resolveExaminationFeeBadge,
} from '../utils/doctor-assigned-queue-entry';
import { resolvePriorityMeta } from '../utils/doctor-assigned-queue-meta';
import { ManualCallQueueEntryControl } from './manual-call-queue-entry-control';

type QueueTabId = 'in-progress' | 'waiting' | 'done';

export interface WorkbenchQueuePanelProps {
  entries: DoctorAssignedQueueEntryDto[];
  selectedVisitCode: string;
  onSelect: (entry: DoctorAssignedQueueEntryDto) => void;
  loading?: boolean;
  errorText?: string | null;
  onRetry?: () => void;
}

function entryBelongsToTab(entry: DoctorAssignedQueueEntryDto, tab: QueueTabId): boolean {
  const group = entry.queueGroup;
  if (tab === 'in-progress') return group === 'IN_PROGRESS' || entry.status === 'IN_PROGRESS';
  if (tab === 'done') return group === 'COMPLETED' || group === 'SKIPPED';
  return group !== 'COMPLETED' && group !== 'SKIPPED' && group !== 'IN_PROGRESS';
}

function entryTime(entry: DoctorAssignedQueueEntryDto): string {
  if (!entry.scheduledAt) return '—';
  const parsed = new Date(entry.scheduledAt);
  return Number.isNaN(parsed.getTime())
    ? '—'
    : parsed.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
}

/**
 * Cột trái "Hàng đợi của tôi": tab theo trạng thái + số đếm lấy từ dữ liệu server.
 * Tìm kiếm chỉ lọc trong dữ liệu hàng đợi đã tải; API hiện không có tham số tìm.
 */
export function WorkbenchQueuePanel({
  entries,
  selectedVisitCode,
  onSelect,
  loading = false,
  errorText = null,
  onRetry,
}: WorkbenchQueuePanelProps) {
  const [activeTab, setActiveTab] = useState<QueueTabId>('waiting');
  const [keyword, setKeyword] = useState('');

  const normalizedKeyword = keyword.trim().toLowerCase();
  const counts = useMemo(() => {
    if (loading) return null;
    return {
      'in-progress': entries.filter((entry) => entryBelongsToTab(entry, 'in-progress')).length,
      waiting: entries.filter((entry) => entryBelongsToTab(entry, 'waiting')).length,
      done: entries.filter((entry) => entryBelongsToTab(entry, 'done')).length,
    };
  }, [entries, loading]);

  const tabs: RoleQueueTab[] = [
    { id: 'in-progress', label: 'Đang khám', count: counts?.['in-progress'] },
    { id: 'waiting', label: 'Chờ khám', count: counts?.waiting },
    { id: 'done', label: 'Đã xong', count: counts?.done },
  ];

  const visibleEntries = entries.filter((entry) => {
    if (!entryBelongsToTab(entry, activeTab)) return false;
    if (!normalizedKeyword) return true;
    return [entry.patientName, entry.patientCode, entry.visitCode, entry.ticketNo]
      .join(' ')
      .toLowerCase()
      .includes(normalizedKeyword);
  });

  return (
    <div className="space-y-3">
      <label className="relative block">
        <Search
          className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-sub"
          aria-hidden="true"
        />
        <input
          type="search"
          value={keyword}
          onChange={(event) => setKeyword(event.target.value)}
          aria-label="Tìm bệnh nhân theo tên hoặc mã"
          placeholder="Tìm tên, mã BN, số phiếu..."
          className="w-full rounded-xl border border-border bg-white py-2 pl-9 pr-3 text-xs text-ink focus:border-primary focus:outline-none"
        />
      </label>

      <RoleQueueList
        tabs={tabs}
        activeTab={activeTab}
        onTabChange={(id) => setActiveTab(id as QueueTabId)}
        loading={loading}
        errorText={errorText ?? undefined}
        onRetry={onRetry}
        emptyText="Không có lượt nào trong tab này."
      >
        {visibleEntries.length === 0 ? (
          <p className="rounded-xl border border-dashed border-border bg-canvas px-4 py-6 text-center text-xs text-sub">
            Không có bệnh nhân phù hợp bộ lọc.
          </p>
        ) : (
          <ul className="space-y-2">
            {visibleEntries.map((entry) => {
              const isSelected = entry.visitCode === selectedVisitCode;
              const status = entryStatusMeta(entry);
              const priority = resolvePriorityMeta(entry.priority);
              const checkedIn = isEntryCheckedIn(entry);
              const feeBadge = resolveExaminationFeeBadge(
                entry.isExaminationFeePaid,
                entry.unpaidAmount,
              );
              return (
                <li key={`${entry.servicePointId}:${entry.id}`}>
                  <div
                    className={`overflow-hidden rounded-xl border transition-colors ${
                      isSelected
                        ? 'border-primary bg-primary/5 ring-1 ring-primary/20'
                        : 'border-border bg-white'
                    }`}
                  >
                    <button
                      type="button"
                      aria-pressed={isSelected}
                      aria-label={`Chọn ca ${entry.ticketNo} của ${entry.patientName}`}
                      onClick={() => onSelect(entry)}
                      className="w-full px-3 py-2.5 text-left transition-colors hover:bg-canvas focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-sm font-bold text-navy">
                          {entry.ticketNo}
                        </span>
                        <Badge tone={status.tone}>{status.label}</Badge>
                      </div>
                      <p className="mt-1 truncate text-xs font-bold text-ink">
                        {entry.patientName}
                      </p>
                      <p className="truncate font-mono text-[11px] text-sub">
                        {entry.patientCode} • {entry.visitCode}
                      </p>
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[10px] text-sub">
                        <span className="font-semibold">{entry.roomCode || '—'}</span>
                        <span aria-hidden="true">•</span>
                        <span>{entryTime(entry)}</span>
                        {entry.priority !== 'NORMAL' ? (
                          <Badge tone={priority.tone}>{priority.label}</Badge>
                        ) : null}
                        {!checkedIn ? <Badge tone="amber">Chưa check-in</Badge> : null}
                        {feeBadge ? <Badge tone={feeBadge.tone}>{feeBadge.label}</Badge> : null}
                      </div>
                    </button>
                    <div className="flex justify-end border-t border-border/60 px-2 py-1">
                      <ManualCallQueueEntryControl entry={entry} />
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </RoleQueueList>
    </div>
  );
}

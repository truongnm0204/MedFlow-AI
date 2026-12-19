import { RefreshCw } from 'lucide-react';

import { Alert } from '@/shared/ui/alert';
import { Badge } from '@/shared/ui/badge';
import { Button } from '@/shared/ui/button';
import { HoldBadges } from '@/shared/ui/hold-badges';
import { Pagination } from '@/shared/ui/pagination';
import { Spinner } from '@/shared/ui/spinner';

import type {
  ExaminationQueueEntryDto,
  ExaminationQueueResponseDto,
  ExaminationQueueStatus,
  ServicePointQueueDto,
} from '../../types/examination-queue.types';
import type { QueueFilterState } from '../../types/workbench.types';
import { formatScheduledClock } from '../../utils/queue-datetime';
import { isReturnQueuePresencePending } from '../../utils/examination-queue-presence';

interface QueueTabProps {
  data: ExaminationQueueResponseDto | undefined;
  loading: boolean;
  errorText?: string | null;
  onRetry: () => void;
  filters: QueueFilterState;
  departmentOptions: Array<{ id: string; name: string }>;
  roomOptions: Array<{ id: string; label: string }>;
  onFilterChange: (patch: Partial<QueueFilterState>) => void;
  onPageChange: (page: number) => void;
  onOpen: (entry: ExaminationQueueEntryDto, servicePoint: ServicePointQueueDto | null) => void;
}

const STATUS_META: Record<
  ExaminationQueueStatus,
  { label: string; tone: 'amber' | 'sky' | 'emerald' | 'slate' | 'rose' }
> = {
  WAITING: { label: 'Đang chờ', tone: 'amber' },
  READY: { label: 'Sẵn sàng', tone: 'sky' },
  CALLED: { label: 'Đã gọi số', tone: 'sky' },
  IN_PROGRESS: { label: 'Đang khám', tone: 'emerald' },
  COMPLETED: { label: 'Hoàn tất', tone: 'slate' },
  SKIPPED: { label: 'Qua lượt', tone: 'rose' },
};

export function QueueTab({
  data,
  loading,
  errorText,
  onRetry,
  filters,
  departmentOptions,
  roomOptions,
  onFilterChange,
  onPageChange,
  onOpen,
}: QueueTabProps) {
  const unroutedEntries =
    filters.servicePointId === 'ALL'
      ? (data?.unroutedEntries ?? []).map((entry) => ({ entry, servicePoint: null }))
      : [];
  const entries = [
    ...unroutedEntries,
    ...(data?.servicePoints ?? []).flatMap((point) =>
      point.entries.map((entry) => ({ entry, servicePoint: point })),
    ),
  ];

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex flex-col gap-1 text-[10px] font-bold uppercase tracking-wide text-sub">
          Khoa
          <select
            aria-label="Khoa"
            value={filters.departmentId}
            onChange={(event) =>
              onFilterChange({
                departmentId: event.target.value,
                servicePointId: 'ALL',
                page: 1,
              })
            }
            className="h-9 min-w-44 rounded-lg border border-border bg-white px-2 text-xs font-medium text-ink focus:outline-none focus:ring-2 focus:ring-primary/40"
          >
            <option value="ALL">Tất cả khoa</option>
            {departmentOptions.map((department) => (
              <option key={department.id} value={department.id}>
                {department.name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-[10px] font-bold uppercase tracking-wide text-sub">
          Phòng khám
          <select
            aria-label="Phòng khám"
            value={filters.servicePointId}
            onChange={(event) => onFilterChange({ servicePointId: event.target.value, page: 1 })}
            className="h-9 min-w-52 rounded-lg border border-border bg-white px-2 text-xs font-medium text-ink focus:outline-none focus:ring-2 focus:ring-primary/40"
          >
            <option value="ALL">Tất cả phòng</option>
            {roomOptions.map((room) => (
              <option key={room.id} value={room.id}>
                {room.label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-[10px] font-bold uppercase tracking-wide text-sub">
          Trạng thái
          <select
            aria-label="Trạng thái lượt khám"
            value={filters.status}
            onChange={(event) => onFilterChange({ status: event.target.value, page: 1 })}
            className="h-9 min-w-40 rounded-lg border border-border bg-white px-2 text-xs font-medium text-ink focus:outline-none focus:ring-2 focus:ring-primary/40"
          >
            <option value="ACTIVE">Đang xử lý</option>
            <option value="COMPLETED">Hoàn tất</option>
            <option value="SKIPPED">Qua lượt</option>
          </select>
        </label>
        <Badge tone="sky">Trực tiếp</Badge>
        <Button variant="secondary" size="sm" type="button" onClick={onRetry} className="ml-auto">
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          Làm mới
        </Button>
      </div>

      {loading ? (
        <div
          role="status"
          className="flex items-center justify-center gap-2 rounded-xl border border-border bg-canvas px-4 py-10 text-xs font-medium text-sub"
        >
          <Spinner className="h-4 w-4" />
          Đang tải hàng đợi khám...
        </div>
      ) : errorText ? (
        <div className="space-y-3">
          <Alert tone="error">{errorText}</Alert>
          <Button variant="secondary" size="sm" type="button" onClick={onRetry}>
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Thử lại
          </Button>
        </div>
      ) : entries.length === 0 ? (
        <p
          data-testid="queue-empty"
          className="rounded-xl border border-dashed border-border bg-canvas px-4 py-10 text-center text-xs text-sub"
        >
          Không có lượt nào trong hàng đợi khớp bộ lọc.
        </p>
      ) : (
        <div className="overflow-hidden rounded-xl border border-border">
          <div
            aria-hidden="true"
            className="hidden grid-cols-[64px_minmax(0,2fr)_minmax(0,2fr)_72px_auto] gap-3 border-b border-border bg-canvas px-4 py-2 text-[10px] font-bold uppercase tracking-wide text-sub md:grid"
          >
            <span>STT</span>
            <span>Bệnh nhân</span>
            <span>Phòng / bác sĩ</span>
            <span>Giờ hẹn</span>
            <span>Trạng thái</span>
          </div>
          <ul className="divide-y divide-border">
            {entries.map(({ entry, servicePoint }) => (
              <li key={entry.id}>
                <button
                  type="button"
                  onClick={() => onOpen(entry, servicePoint)}
                  aria-label={`Mở lượt ${entry.ticketNo} của ${entry.patientName}`}
                  className="grid w-full grid-cols-1 items-center gap-2 px-4 py-3 text-left transition-colors hover:bg-canvas focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/40 md:grid-cols-[64px_minmax(0,2fr)_minmax(0,2fr)_72px_auto] md:gap-3"
                >
                  <div className="font-mono text-sm font-bold text-primary">{entry.ticketNo}</div>
                  <div className="min-w-0">
                    <div className="truncate text-sm font-semibold text-ink">
                      {entry.patientName}
                    </div>
                    <div className="truncate text-[11px] text-sub">{entry.patientCode}</div>
                  </div>
                  <div className="min-w-0 text-[11px] text-sub">
                    <div className="truncate text-ink">
                      {entry.servicePointId
                        ? `${entry.roomCode} • ${entry.roomName}`
                        : `${entry.departmentName} • Chưa phân buồng`}
                    </div>
                    <div className="truncate">{entry.doctorName}</div>
                  </div>
                  <div className="font-mono text-xs text-navy">
                    {formatScheduledClock(entry.scheduledAt) || entry.scheduledAt || '—'}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge tone={STATUS_META[entry.status].tone}>
                      {STATUS_META[entry.status].label}
                    </Badge>
                    {!entry.servicePointId ? <Badge tone="amber">Chưa phân buồng</Badge> : null}
                    {entry.unpaidCount && entry.unpaidCount > 0 ? (
                      <Badge tone="rose">{entry.unpaidCount} khoản chưa thu</Badge>
                    ) : null}
                    {entry.arrivalClass === 'EARLY' || entry.arrivalClass === 'LATE' ? (
                      <Badge tone={entry.arrivalClass === 'EARLY' ? 'sky' : 'amber'}>
                        {entry.arrivalClass === 'EARLY' ? 'Đến sớm' : 'Đến muộn'}
                      </Badge>
                    ) : null}
                    {isReturnQueuePresencePending(entry) ? (
                      <Badge tone="rose">Chưa xác nhận có mặt</Badge>
                    ) : null}
                    <HoldBadges
                      compact
                      estimatedCallAt={entry.estimatedCallAt}
                      holdExpiresAt={entry.holdExpiresAt}
                    />
                  </div>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {data && data.total > 0 ? (
        <Pagination
          totalItems={data.total}
          currentPage={data.page}
          pageSize={data.pageSize}
          onPageChange={onPageChange}
          itemLabel="lượt"
          pageSizeOptions={[20]}
        />
      ) : null}
    </div>
  );
}

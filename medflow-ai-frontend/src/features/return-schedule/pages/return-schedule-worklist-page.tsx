import { ArrowLeft, CalendarPlus, RefreshCw } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';

import { useLogout } from '@/features/auth/hooks/use-auth';
import { useAuthStore } from '@/features/auth/store/auth.store';
import { getErrorMessage } from '@/shared/lib/get-error-message';
import { Alert } from '@/shared/ui/alert';
import { Badge } from '@/shared/ui/badge';
import { Card, CardContent, CardHeader } from '@/shared/ui/card';

import { DiagnosticSidebar } from '@/features/diagnostic/components/diagnostic-sidebar';

import { CreateReturnScheduleModal } from '../components/create-return-schedule-modal';
import { ReturnScheduleDetailModal } from '../components/return-schedule-detail-modal';
import { ReturnSchedulePrintModal } from '../components/return-schedule-print-modal';
import { ReturnScheduleTable } from '../components/return-schedule-table';
import { useReturnScheduleDetail, useReturnSchedules } from '../hooks/use-return-schedules';
import {
  DEFAULT_RETURN_SCHEDULE_FILTERS,
  RETURN_SCHEDULE_STATUS_FILTERS,
  returnScheduleFilterSchema,
  toReturnScheduleQueryParams,
  type ReturnScheduleFilterFormValues,
} from '../schemas/return-schedule.schema';
import type { VisitReturnScheduleDto } from '../types/return-schedule.types';

const STATUS_FILTER_LABELS: Record<string, string> = {
  ALL: 'Tất cả trạng thái',
  SCHEDULED: 'Đã lập phiếu hẹn',
  RESCHEDULED: 'Đã đổi lịch hẹn',
  ARRIVED: 'Đã quay lại',
  NO_SHOW: 'Không quay lại',
  INCOMPLETE: 'Lượt khám chưa hoàn tất',
  CANCELLED: 'Đã hủy',
};

/**
 * Worklist phiếu hẹn trả kết quả cận lâm sàng (G5 — #873/#874).
 * Entry points: sidebar khối CLS (nav 'return-schedules') + nút lập phiếu từ màn nhập kết quả.
 */
export function ReturnScheduleWorklistPage() {
  const navigate = useNavigate();
  const params = useParams<{ scheduleIdOrCode?: string }>();
  const user = useAuthStore((s) => s.user);
  const logout = useLogout();

  const [formFilters, setFormFilters] = useState<ReturnScheduleFilterFormValues>(
    DEFAULT_RETURN_SCHEDULE_FILTERS,
  );
  const [validatedFilters, setValidatedFilters] = useState<ReturnScheduleFilterFormValues>(
    DEFAULT_RETURN_SCHEDULE_FILTERS,
  );
  const [validationError, setValidationError] = useState<string | null>(null);
  const [manualScheduleKey, setManualScheduleKey] = useState<string | null>(null);
  const [dismissedRouteKey, setDismissedRouteKey] = useState<string | null>(null);
  const [selectedSnapshot, setSelectedSnapshot] = useState<VisitReturnScheduleDto | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [printTargetKey, setPrintTargetKey] = useState<string | null>(null);

  const routeKey = params.scheduleIdOrCode?.trim() || null;
  const selectedKey =
    manualScheduleKey ?? (routeKey && routeKey !== dismissedRouteKey ? routeKey : null);

  const queryParams = useMemo(
    () => toReturnScheduleQueryParams(validatedFilters),
    [validatedFilters],
  );
  const listQuery = useReturnSchedules(queryParams, true);

  const items = useMemo(() => listQuery.data?.items ?? [], [listQuery.data?.items]);
  const total = listQuery.data?.total ?? items.length;

  const matchedItem = useMemo(() => {
    if (!selectedKey) return null;
    const normalized = selectedKey.trim().toLowerCase();
    return (
      items.find(
        (item) =>
          item.scheduleCode.toLowerCase() === normalized ||
          String(item.id).toLowerCase() === normalized,
      ) ?? null
    );
  }, [items, selectedKey]);

  // Luôn tải chi tiết khi có phiếu được chọn: sau mỗi mutation, react-query invalidate
  // refetch lại detail → modal hiển thị trạng thái mới nhất (không dùng snapshot cũ).
  const detailQuery = useReturnScheduleDetail(selectedKey, Boolean(selectedKey));

  // Ưu tiên detail mới nhất từ server, kế đến item trong danh sách, cuối cùng snapshot tức thời.
  const activeSchedule = detailQuery.data ?? matchedItem ?? selectedSnapshot ?? null;

  const staffDisplayName = user?.fullName?.trim() || 'KTV. Cận lâm sàng';
  const staffCode = user?.staffCode?.trim() || '—';

  const handleFilterChange = (patch: Partial<ReturnScheduleFilterFormValues>) => {
    const nextFilters = { ...formFilters, ...patch };
    setFormFilters(nextFilters);

    const parsed = returnScheduleFilterSchema.safeParse(nextFilters);
    if (!parsed.success) {
      setValidationError(
        parsed.error.issues[0]?.message ?? 'Tham số lọc phiếu hẹn trả kết quả không hợp lệ.',
      );
      return;
    }

    setValidationError(null);
    setValidatedFilters(parsed.data);
  };

  const handleResetFilters = () => {
    setFormFilters(DEFAULT_RETURN_SCHEDULE_FILTERS);
    setValidatedFilters(DEFAULT_RETURN_SCHEDULE_FILTERS);
    setValidationError(null);
  };

  const handleSelectSchedule = (item: VisitReturnScheduleDto) => {
    setSelectedSnapshot(item);
    setManualScheduleKey(item.scheduleCode);
  };

  const handleCloseDetail = () => {
    setSelectedSnapshot(null);
    setManualScheduleKey(null);
    if (routeKey) {
      setDismissedRouteKey(routeKey);
      navigate('/diagnostic/return-schedules', { replace: true });
    }
  };

  const handleOpenPrint = (schedule: VisitReturnScheduleDto) => {
    setPrintTargetKey(schedule.scheduleCode);
  };

  const handleSidebarNav = (navId: string) => {
    if (navId === 'dashboard') {
      navigate('/diagnostic');
    } else if (navId === 'orders') {
      navigate('/diagnostic/orders');
    } else if (navId === 'queue') {
      navigate('/diagnostic/queue');
    } else if (navId === 'execution') {
      navigate('/diagnostic/execution');
    } else if (navId === 'results') {
      navigate('/diagnostic/results');
    } else if (navId === 'return-schedules') {
      navigate('/diagnostic/return-schedules');
    }
  };

  return (
    <div className="flex min-h-screen bg-canvas font-sans text-ink antialiased">
      <DiagnosticSidebar
        activeItem="return-schedules"
        onItemSelect={handleSidebarNav}
        staffName={staffDisplayName}
        departmentName="Khối Cận lâm sàng"
      />

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-16 items-center justify-between gap-4 border-b border-border bg-white px-6">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => navigate('/diagnostic')}
              aria-label="Quay lại tổng quan cận lâm sàng"
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-border bg-white text-navy transition-colors hover:bg-canvas"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            </button>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="truncate text-sm font-bold text-navy">
                  Phiếu hẹn trả kết quả cận lâm sàng
                </h1>
                <Badge tone="sky">IX.4</Badge>
              </div>
              <div className="text-[11px] text-sub">
                Theo dõi lịch hẹn quay lại nhận kết quả CLS • Hiển thị {items.length}/{total} phiếu
              </div>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setCreateOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-primary-dark"
            >
              <CalendarPlus className="h-4 w-4" aria-hidden="true" />
              <span>Lập phiếu hẹn</span>
            </button>
            <div className="text-right">
              <div className="text-xs font-bold text-navy">{staffDisplayName}</div>
              <div className="font-mono text-[10px] text-sub">Mã NV: {staffCode}</div>
            </div>
            <button
              type="button"
              onClick={() => logout.mutate()}
              className="rounded-lg border border-border bg-white px-2.5 py-1.5 text-xs font-semibold text-sub transition-colors hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600"
            >
              Đăng xuất
            </button>
          </div>
        </header>

        <main className="flex-1 space-y-4 overflow-y-auto p-6">
          {listQuery.isError && (
            <Alert tone="error">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span>
                  {getErrorMessage(
                    listQuery.error,
                    'Không thể tải danh sách phiếu hẹn trả kết quả.',
                  )}
                </span>
                <button
                  type="button"
                  onClick={() => void listQuery.refetch()}
                  className="inline-flex items-center gap-1 rounded-lg border border-rose-300 bg-white px-3 py-1 text-xs font-semibold text-rose-700 transition-colors hover:bg-rose-50"
                >
                  Thử lại
                </button>
              </div>
            </Alert>
          )}

          {validationError && (
            <div role="alert">
              <Alert tone="warning">{validationError}</Alert>
            </div>
          )}

          <Card>
            <CardHeader className="space-y-3 border-b border-border pb-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-sm font-bold text-navy">Danh sách phiếu hẹn trả kết quả</div>
                  <div className="text-[11px] text-sub">
                    Chọn một phiếu để xem chi tiết, đổi lịch, ghi nhận đến / không đến hoặc in phiếu
                    theo mẫu IX.4
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void listQuery.refetch()}
                  aria-label="Làm mới danh sách phiếu hẹn"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-white px-2.5 py-1.5 text-xs font-semibold text-navy transition-colors hover:bg-canvas"
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Làm mới</span>
                </button>
              </div>

              {/* Filter row */}
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={formFilters.status}
                  onChange={(e) =>
                    handleFilterChange({
                      status: e.target.value as ReturnScheduleFilterFormValues['status'],
                    })
                  }
                  aria-label="Lọc trạng thái phiếu hẹn"
                  className="h-8 rounded-lg border border-border bg-canvas px-2 text-xs text-navy focus:border-primary focus:bg-white focus:outline-none"
                >
                  {RETURN_SCHEDULE_STATUS_FILTERS.map((status) => (
                    <option key={status} value={status}>
                      {STATUS_FILTER_LABELS[status] ?? status}
                    </option>
                  ))}
                </select>

                <label className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-canvas px-2 text-xs text-navy">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-sub">
                    Ngày hẹn
                  </span>
                  <input
                    type="date"
                    value={formFilters.date}
                    onChange={(e) => handleFilterChange({ date: e.target.value })}
                    aria-label="Lọc theo ngày hẹn quay lại"
                    className="h-6 bg-transparent text-xs text-navy focus:outline-none"
                  />
                </label>

                <label className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-canvas px-2 text-xs text-navy">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-sub">
                    Từ ngày
                  </span>
                  <input
                    type="date"
                    value={formFilters.fromDate}
                    onChange={(e) => handleFilterChange({ fromDate: e.target.value, date: '' })}
                    aria-label="Lọc từ ngày hẹn quay lại"
                    className="h-6 bg-transparent text-xs text-navy focus:outline-none"
                  />
                </label>

                <label className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-canvas px-2 text-xs text-navy">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-sub">
                    Đến ngày
                  </span>
                  <input
                    type="date"
                    value={formFilters.toDate}
                    onChange={(e) => handleFilterChange({ toDate: e.target.value, date: '' })}
                    aria-label="Lọc đến ngày hẹn quay lại"
                    className="h-6 bg-transparent text-xs text-navy focus:outline-none"
                  />
                </label>

                <input
                  type="search"
                  inputMode="numeric"
                  value={formFilters.visitId}
                  onChange={(e) => handleFilterChange({ visitId: e.target.value })}
                  placeholder="Mã lượt khám (số)..."
                  aria-label="Lọc theo mã lượt khám"
                  className="h-8 w-40 rounded-lg border border-border bg-canvas px-2.5 text-xs text-navy placeholder:text-sub focus:border-primary focus:bg-white focus:outline-none"
                />

                <button
                  type="button"
                  onClick={handleResetFilters}
                  className="h-8 rounded-lg border border-border bg-white px-3 text-xs font-semibold text-sub transition-colors hover:bg-canvas hover:text-navy"
                >
                  Đặt lại bộ lọc
                </button>
              </div>
            </CardHeader>

            <CardContent className="p-0 px-5 pb-4 pt-2">
              {listQuery.isLoading ? (
                <div className="py-10 text-center text-xs font-medium text-sub">
                  Đang tải danh sách phiếu hẹn trả kết quả...
                </div>
              ) : (
                <ReturnScheduleTable
                  items={items}
                  selectedScheduleKey={selectedKey}
                  onSelectSchedule={handleSelectSchedule}
                />
              )}
            </CardContent>
          </Card>
        </main>
      </div>

      <CreateReturnScheduleModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreated={(schedule) => {
          setSelectedSnapshot(schedule);
          setManualScheduleKey(schedule.scheduleCode);
        }}
      />

      <ReturnScheduleDetailModal
        open={Boolean(activeSchedule) && !printTargetKey}
        schedule={activeSchedule}
        onClose={handleCloseDetail}
        onOpenPrint={handleOpenPrint}
      />

      <ReturnSchedulePrintModal
        open={Boolean(printTargetKey)}
        scheduleIdOrCode={printTargetKey}
        onClose={() => setPrintTargetKey(null)}
      />
    </div>
  );
}

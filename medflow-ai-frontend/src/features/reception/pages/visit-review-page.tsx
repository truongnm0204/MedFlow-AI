import { ClipboardList, RefreshCw } from 'lucide-react';
import { useState } from 'react';

import { useLogout } from '@/features/auth/hooks/use-auth';
import { useAuthStore } from '@/features/auth/store/auth.store';
import { Alert } from '@/shared/ui/alert';
import { Badge } from '@/shared/ui/badge';
import { Button } from '@/shared/ui/button';
import { Pagination } from '@/shared/ui/pagination';
import { Spinner } from '@/shared/ui/spinner';

import { ReceptionSidebar } from '../components/reception-sidebar';
import { VisitReviewTableRow } from '../components/visit-review-table-row';
import { usePendingVisitReview } from '../hooks/use-visit-review';
import { PENDING_VISIT_STATUS_FILTERS } from '../types/visit-review.types';
import { resolveVisitReviewErrorMessage } from '../utils/visit-review-error';

const PAGE_SIZE = 20;

/** Màn rà soát lượt khám chưa hoàn tất (#1006) — CHỈ ĐỌC, không thao tác đóng/xử lý. */
export function VisitReviewPage() {
  const user = useAuthStore((s) => s.user);
  const logout = useLogout();

  const [statusFilter, setStatusFilter] = useState('');
  const [page, setPage] = useState(1);

  const query = usePendingVisitReview({
    page,
    pageSize: PAGE_SIZE,
    ...(statusFilter ? { status: statusFilter } : {}),
  });

  const items = query.data?.items ?? [];
  const total = query.data?.total ?? 0;
  const thresholdDays = query.data?.thresholdDays ?? null;

  return (
    <div className="flex min-h-screen bg-canvas font-sans text-ink antialiased">
      <ReceptionSidebar />

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-16 items-center justify-between border-b border-border bg-white px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-50 text-amber-600">
              <ClipboardList className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <div className="text-sm font-bold text-ink">Rà soát lượt chưa hoàn tất</div>
              <div className="text-[11px] text-sub">
                Màn chỉ đọc — lượt khám treo quá{' '}
                <strong className="font-mono text-amber-700">{thresholdDays ?? '…'}</strong> ngày
                cần được theo dõi
              </div>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void query.refetch()}
              disabled={query.isFetching}
              className="gap-2"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${query.isFetching ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              Làm mới
            </Button>
            <div className="flex items-center gap-2.5 border-l border-border pl-3">
              <div className="flex h-9 w-9 items-center justify-center rounded-full border border-emerald-200 bg-emerald-100 text-xs font-bold text-emerald-700">
                {(user?.fullName ?? 'LT').slice(0, 2).toUpperCase()}
              </div>
              <div className="text-right">
                <div className="text-xs font-bold text-ink">
                  {user?.fullName ?? 'Nhân viên tiếp đón'}
                </div>
                <button
                  type="button"
                  onClick={() => logout.mutate()}
                  className="text-[10px] text-slate-400 transition-colors hover:text-rose-600"
                >
                  Đăng xuất
                </button>
              </div>
            </div>
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1680px] flex-1 space-y-4 p-6">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-white p-4 shadow-sm">
            <div className="flex flex-wrap items-center gap-2">
              <label htmlFor="visit-review-status" className="text-xs font-semibold text-sub">
                Trạng thái:
              </label>
              <select
                id="visit-review-status"
                value={statusFilter}
                onChange={(event) => {
                  setStatusFilter(event.target.value);
                  setPage(1);
                }}
                className="rounded-lg border border-border bg-white px-3 py-1.5 text-xs font-medium text-ink shadow-2xs outline-none focus:border-primary"
              >
                <option value="">Tất cả trạng thái chưa kết thúc</option>
                {PENDING_VISIT_STATUS_FILTERS.map((filter) => (
                  <option key={filter.value} value={filter.value}>
                    {filter.label}
                  </option>
                ))}
              </select>
              <Badge tone="amber">Chỉ đọc — không thao tác xử lý</Badge>
            </div>
            <div className="text-xs text-sub">
              Tổng: <strong className="font-mono text-ink">{total}</strong> lượt chưa hoàn tất
            </div>
          </div>

          {query.isPending ? (
            <div
              role="status"
              className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-border bg-white py-16 text-xs text-sub shadow-sm"
            >
              <Spinner className="h-6 w-6 text-primary" />
              <span className="font-medium">Đang tải danh sách rà soát...</span>
            </div>
          ) : query.isError ? (
            <div role="alert">
              <Alert tone="error">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="font-bold">Không thể tải danh sách rà soát</div>
                    <div className="mt-0.5">{resolveVisitReviewErrorMessage(query.error)}</div>
                  </div>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => void query.refetch()}
                  >
                    Thử lại
                  </Button>
                </div>
              </Alert>
            </div>
          ) : (
            <div className="overflow-hidden rounded-2xl border border-border bg-white shadow-sm">
              <div className="overflow-x-auto">
                <table
                  className="w-full text-left text-xs"
                  aria-label="Danh sách lượt khám chưa hoàn tất"
                >
                  <thead className="border-b border-border bg-canvas text-[10px] font-bold tracking-wider text-sub uppercase">
                    <tr>
                      <th className="px-4 py-3">Mã lượt khám</th>
                      <th className="px-4 py-3">Bệnh nhân</th>
                      <th className="px-4 py-3">Trạng thái</th>
                      <th className="px-4 py-3">Phòng / Bác sĩ phụ trách</th>
                      <th className="px-4 py-3 text-right">Số ngày quá hạn</th>
                      <th className="px-4 py-3">Vé hàng đợi mới nhất</th>
                      <th className="px-4 py-3">Hoạt động cuối</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {items.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="px-4 py-10 text-center text-sub">
                          Không có lượt khám chưa hoàn tất nào trong bộ lọc hiện tại.
                        </td>
                      </tr>
                    ) : (
                      items.map((item, index) => (
                        <VisitReviewTableRow
                          key={item.visitId ?? item.visitCode ?? index}
                          item={item}
                          thresholdDays={thresholdDays}
                        />
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              <Pagination
                totalItems={total}
                currentPage={page}
                pageSize={PAGE_SIZE}
                onPageChange={setPage}
                itemLabel="lượt khám"
              />
            </div>
          )}
        </main>
      </div>
    </div>
  );
}

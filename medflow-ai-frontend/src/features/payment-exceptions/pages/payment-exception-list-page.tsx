import { RefreshCw, ShieldAlert } from 'lucide-react';
import { useState } from 'react';

import { formatPaidAt, formatVnd } from '@/features/payment/utils/payment-format';
import { AdminPortalShell } from '@/shared/components/layout/admin-portal-shell';
import { getErrorMessage } from '@/shared/lib/get-error-message';
import { Alert } from '@/shared/ui/alert';
import { Badge } from '@/shared/ui/badge';
import { Button } from '@/shared/ui/button';
import { Spinner } from '@/shared/ui/spinner';

import { PaymentExceptionDetailModal } from '../components/payment-exception-detail-modal';
import { ResolvePaymentExceptionModal } from '../components/resolve-payment-exception-modal';
import { usePaymentExceptions } from '../hooks/use-payment-exceptions';
import {
  type PaymentExceptionDto,
  type PaymentExceptionStatusFilter,
  paymentExceptionCategoryLabel,
  paymentExceptionStatusLabel,
} from '../types/payment-exception.types';

const STATUS_FILTERS: ReadonlyArray<{ value: PaymentExceptionStatusFilter; label: string }> = [
  { value: 'OPEN', label: 'Đang mở (OPEN)' },
  { value: 'RESOLVED', label: 'Đã xử lý (RESOLVED)' },
  { value: 'ALL', label: 'Tất cả' },
];

const PAGE_SIZE = 20;

export function PaymentExceptionListPage() {
  const [statusFilter, setStatusFilter] = useState<PaymentExceptionStatusFilter>('OPEN');
  const [page, setPage] = useState(1);
  const [selectedException, setSelectedException] = useState<PaymentExceptionDto | null>(null);
  const [resolvingException, setResolvingException] = useState<PaymentExceptionDto | null>(null);

  const query = usePaymentExceptions({ status: statusFilter, page, pageSize: PAGE_SIZE });

  const items = query.data?.items ?? [];
  const totalItems = query.data?.totalItems ?? 0;
  const totalPages = Math.max(1, Math.ceil(totalItems / PAGE_SIZE));

  const openCount = items.filter((item) => item.status === 'OPEN').length;

  return (
    <AdminPortalShell
      activeTab="Ngoại lệ thanh toán"
      breadcrumbs={[
        { label: 'Cấu hình Cơ sở', href: '/hospital-admin' },
        { label: 'Ngoại lệ thanh toán' },
      ]}
    >
      <main className="mx-auto max-w-[1680px] space-y-6 p-6">
        <div className="flex flex-col justify-between gap-4 rounded-2xl border border-border bg-white p-5 shadow-sm sm:flex-row sm:items-center">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="amber">
                <ShieldAlert className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                Ngoại lệ thanh toán (#872)
              </Badge>
              <Badge tone="emerald">Phạm vi: Cơ sở được phân công</Badge>
            </div>
            <h1 className="text-xl font-bold tracking-tight text-ink sm:text-2xl">
              Hàng đợi ngoại lệ thanh toán
            </h1>
            <p className="text-xs text-sub">
              Theo dõi và xử lý các ngoại lệ thanh toán bằng chứng từ hoàn tiền thủ công. Không xóa
              giao dịch gốc hoặc chứng từ cổng thanh toán.
            </p>
          </div>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => void query.refetch()}
            disabled={query.isFetching}
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${query.isFetching ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>Làm mới dữ liệu</span>
          </Button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-white p-4 shadow-sm">
          <div
            className="flex flex-wrap items-center gap-2"
            role="group"
            aria-label="Lọc trạng thái"
          >
            {STATUS_FILTERS.map((filter) => (
              <Button
                key={filter.value}
                type="button"
                size="sm"
                variant={statusFilter === filter.value ? 'primary' : 'secondary'}
                aria-pressed={statusFilter === filter.value}
                onClick={() => {
                  setStatusFilter(filter.value);
                  setPage(1);
                }}
              >
                {filter.label}
              </Button>
            ))}
          </div>
          <div className="flex items-center gap-3 text-xs text-sub">
            <span>
              Tổng: <strong className="font-mono text-ink">{totalItems}</strong> ngoại lệ
            </span>
            <span>
              Đang mở trên trang: <strong className="font-mono text-ink">{openCount}</strong>
            </span>
          </div>
        </div>

        {query.isPending ? (
          <div
            role="status"
            className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-border bg-white py-16 text-xs text-sub shadow-sm"
          >
            <Spinner className="h-6 w-6 text-primary" />
            <span className="font-medium">Đang tải danh sách ngoại lệ thanh toán...</span>
          </div>
        ) : query.isError ? (
          <div role="alert">
            <Alert tone="error">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="font-bold">Không thể tải ngoại lệ thanh toán</div>
                  <div className="mt-0.5">
                    {getErrorMessage(
                      query.error,
                      'Không thể kết nối máy chủ hoặc tài khoản chưa được cấp quyền quản trị cơ sở.',
                    )}
                  </div>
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
                aria-label="Danh sách ngoại lệ thanh toán"
              >
                <thead className="border-b border-border bg-canvas text-[10px] font-bold uppercase tracking-wider text-sub">
                  <tr>
                    <th className="px-4 py-3">Mã ngoại lệ</th>
                    <th className="px-4 py-3">Phân loại</th>
                    <th className="px-4 py-3">Lượt khám</th>
                    <th className="px-4 py-3">Số tiền</th>
                    <th className="px-4 py-3">Lý do</th>
                    <th className="px-4 py-3">Mở lúc</th>
                    <th className="px-4 py-3">Trạng thái</th>
                    <th className="px-4 py-3 text-right">Thao tác</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {items.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="px-4 py-10 text-center text-sub">
                        Không có ngoại lệ thanh toán nào trong bộ lọc hiện tại.
                      </td>
                    </tr>
                  ) : (
                    items.map((item) => (
                      <tr key={item.id} className="align-top hover:bg-canvas/60">
                        <td className="px-4 py-3">
                          <div className="font-mono font-bold text-primary">
                            {item.exceptionCode}
                          </div>
                          {item.paymentCode ? (
                            <div className="mt-0.5 text-[10px] text-sub">
                              TT: <span className="font-mono">{item.paymentCode}</span>
                            </div>
                          ) : null}
                        </td>
                        <td className="px-4 py-3 font-semibold text-ink">
                          {paymentExceptionCategoryLabel(item.category)}
                        </td>
                        <td className="px-4 py-3">
                          <span className="font-mono text-ink">{item.visitCode ?? '—'}</span>
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-mono font-bold text-ink">
                            {formatVnd(item.amount)}
                          </div>
                          <Badge tone="slate" className="mt-1">
                            {item.currency}
                          </Badge>
                        </td>
                        <td className="max-w-64 px-4 py-3 text-sub">{item.reason}</td>
                        <td className="px-4 py-3 font-mono text-sub">
                          {formatPaidAt(item.openedAt)}
                        </td>
                        <td className="px-4 py-3">
                          <Badge tone={item.status === 'OPEN' ? 'amber' : 'emerald'}>
                            {paymentExceptionStatusLabel(item.status)}
                          </Badge>
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex flex-wrap items-center justify-end gap-1.5">
                            <Button
                              type="button"
                              variant="secondary"
                              size="sm"
                              onClick={() => setSelectedException(item)}
                              aria-label={`Xem chi tiết ngoại lệ ${item.exceptionCode}`}
                            >
                              Chi tiết
                            </Button>
                            {item.status === 'OPEN' ? (
                              <Button
                                type="button"
                                variant="primary"
                                size="sm"
                                onClick={() => setResolvingException(item)}
                                aria-label={`Xử lý hoàn tiền ngoại lệ ${item.exceptionCode}`}
                              >
                                Xử lý
                              </Button>
                            ) : null}
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-4 py-3 text-xs text-sub">
              <span>
                Trang <strong className="font-mono text-ink">{page}</strong> / {totalPages}
              </span>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={page <= 1 || query.isFetching}
                  onClick={() => setPage((prev) => Math.max(1, prev - 1))}
                >
                  Trang trước
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={page >= totalPages || query.isFetching}
                  onClick={() => setPage((prev) => prev + 1)}
                >
                  Trang tiếp
                </Button>
              </div>
            </div>
          </div>
        )}

        <PaymentExceptionDetailModal
          open={selectedException !== null}
          exception={selectedException}
          onClose={() => setSelectedException(null)}
          onResolve={(exception) => {
            setSelectedException(null);
            setResolvingException(exception);
          }}
        />

        <ResolvePaymentExceptionModal
          open={resolvingException !== null}
          exception={resolvingException}
          onClose={() => setResolvingException(null)}
          onResolved={(updated) => {
            setSelectedException(updated);
            void query.refetch();
          }}
        />
      </main>
    </AdminPortalShell>
  );
}

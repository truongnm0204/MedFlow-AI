import { useState } from 'react';
import { AlertTriangle, Clock, PackageCheck, RefreshCw, Search } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';

import { getErrorMessage } from '@/shared/lib/get-error-message';
import { Badge } from '@/shared/ui/badge';
import { Button } from '@/shared/ui/button';
import { Card, CardContent, CardHeader } from '@/shared/ui/card';
import { Input } from '@/shared/ui/input';
import { Pagination } from '@/shared/ui/pagination';

import { InventoryBatchesTable } from '../components/inventory-batches-table';
import { InventoryReservationsTable } from '../components/inventory-reservations-table';
import { PharmacySidebar } from '../components/pharmacy-sidebar';
import { PharmacyWorkbenchHeader } from '../components/pharmacy-workbench-header';
import { totalPendingDispenseOrders, useDispenseQueue } from '../hooks/use-dispense-workbench';
import { usePharmacyDashboard } from '../hooks/use-pharmacy-dashboard';
import {
  usePharmacyInventoryBatches,
  usePharmacyInventoryReservations,
} from '../hooks/use-pharmacy-inventory';
import type { FefoBatchAlertStatus } from '../types/pharmacy.types';

const ALERT_META: Record<FefoBatchAlertStatus, { label: string; tone: 'amber' | 'sky' | 'rose' }> =
  {
    FEFO_PRIORITY: { label: 'Ưu tiên xuất', tone: 'amber' },
    LOW_STOCK: { label: 'Sắp chạm ngưỡng', tone: 'sky' },
    EXPIRED_LOCKED: { label: 'Khóa quá hạn', tone: 'rose' },
  };

const PAGE_SIZE = 20;

/**
 * Kho thuốc: tab "Lô thuốc & hạn dùng" từ GET /pharmacy/inventory/batches (FEFO),
 * tab "Tồn kho giữ chỗ" từ GET /pharmacy/inventory/reservations.
 * Giữ phần cảnh báo FEFO (fefoBatchAlerts) ở tab lô thuốc.
 */
export function PharmacyInventoryPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const view = searchParams.get('view') === 'reservations' ? 'reservations' : 'batches';
  const isBatches = view === 'batches';

  const [batchPage, setBatchPage] = useState(1);
  const [batchKeyword, setBatchKeyword] = useState('');
  const [reservationPage, setReservationPage] = useState(1);
  const [reservationKeyword, setReservationKeyword] = useState('');

  const dashboard = usePharmacyDashboard(true);
  // Chỉ dùng để lấy counts cho badge sidebar + không phụ thuộc tab.
  const dispenseQueue = useDispenseQueue({ tab: 'DANG_SOAN', page: 1, pageSize: 20 });

  const batches = usePharmacyInventoryBatches(
    { page: batchPage, pageSize: PAGE_SIZE, keyword: batchKeyword },
    isBatches,
  );
  const reservations = usePharmacyInventoryReservations(
    { page: reservationPage, pageSize: PAGE_SIZE, keyword: reservationKeyword },
    !isBatches,
  );

  const alerts = dashboard.data?.fefoBatchAlerts ?? [];
  const query = isBatches ? batches : reservations;

  const switchView = (next: 'batches' | 'reservations') => {
    setSearchParams({ view: next }, { replace: true });
  };

  return (
    <div className="flex min-h-screen bg-canvas font-sans text-ink antialiased">
      <PharmacySidebar
        activeItem={isBatches ? 'fefo-batches' : 'reservations'}
        pendingCount={totalPendingDispenseOrders(dispenseQueue.data?.counts)}
      />
      <div className="flex min-w-0 flex-1 flex-col">
        <PharmacyWorkbenchHeader
          title="Kho thuốc"
          subtitle="Kiểm soát lô FEFO, hạn dùng và tồn kho đang giữ chỗ"
        />
        <main className="flex-1 space-y-4 overflow-y-auto p-6">
          <div className="flex flex-wrap gap-2" role="group" aria-label="Chọn nhóm dữ liệu kho">
            <Button
              type="button"
              variant={isBatches ? 'primary' : 'secondary'}
              size="sm"
              onClick={() => switchView('batches')}
            >
              <PackageCheck className="h-4 w-4" aria-hidden="true" />
              Lô thuốc &amp; hạn dùng
            </Button>
            <Button
              type="button"
              variant={!isBatches ? 'primary' : 'secondary'}
              size="sm"
              onClick={() => switchView('reservations')}
            >
              <Clock className="h-4 w-4" aria-hidden="true" />
              Tồn kho giữ chỗ
            </Button>
          </div>

          {query.isError && (
            <div role="alert" className="space-y-3">
              <div className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-3 text-xs text-rose-700">
                {getErrorMessage(query.error, 'Không thể tải dữ liệu kho thuốc.')}
              </div>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => void query.refetch()}
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                Thử lại
              </Button>
            </div>
          )}

          {query.isPending && (
            <p
              role="status"
              className="rounded-2xl border border-border bg-white p-6 text-center text-xs text-sub"
            >
              Đang tải dữ liệu kho thuốc...
            </p>
          )}

          {isBatches && !query.isPending && !query.isError && (
            <>
              {/* Cảnh báo FEFO hiện có — giữ nguyên. */}
              <Card>
                <CardHeader className="flex items-center justify-between py-3.5">
                  <h2 className="flex items-center gap-2 text-sm font-bold text-ink">
                    <AlertTriangle className="h-4 w-4 text-amber-600" aria-hidden="true" />
                    Cảnh báo lô thuốc (FEFO)
                  </h2>
                  <Badge tone="amber">{alerts.length} lô</Badge>
                </CardHeader>
                <CardContent className="p-0">
                  {alerts.length === 0 ? (
                    <p className="px-6 py-6 text-center text-xs text-sub">
                      Chưa có cảnh báo lô thuốc nào từ kho.
                    </p>
                  ) : (
                    <ul className="divide-y divide-slate-100">
                      {alerts.map((batch) => (
                        <li
                          key={batch.id}
                          className="flex items-center justify-between gap-3 px-6 py-3"
                        >
                          <div className="min-w-0">
                            <div className="truncate text-xs font-bold text-ink">
                              {batch.medicineName}
                            </div>
                            <div className="font-mono text-[10px] text-sub">
                              {batch.batchCode} • HSD: {batch.expiryDate}
                            </div>
                            <div className="text-[10px] text-sub">
                              Tồn khả dụng: {batch.availableStock}
                            </div>
                          </div>
                          <Badge tone={ALERT_META[batch.status]?.tone ?? 'slate'}>
                            {ALERT_META[batch.status]?.label ?? batch.status}
                          </Badge>
                        </li>
                      ))}
                    </ul>
                  )}
                </CardContent>
              </Card>

              {/* Bảng lô thuốc đầy đủ. */}
              <Card>
                <CardHeader className="flex flex-wrap items-center justify-between gap-3 py-3.5">
                  <h2 className="flex items-center gap-2 text-sm font-bold text-ink">
                    <PackageCheck className="h-4 w-4 text-primary" aria-hidden="true" />
                    Danh sách lô thuốc &amp; hạn dùng
                  </h2>
                  <div className="w-64">
                    <Input
                      aria-label="Tìm kiếm lô thuốc"
                      placeholder="Tìm theo tên / mã thuốc, số lô..."
                      leftIcon={<Search className="h-4 w-4" aria-hidden="true" />}
                      value={batchKeyword}
                      onChange={(event) => {
                        setBatchKeyword(event.target.value);
                        setBatchPage(1);
                      }}
                      className="py-2 text-xs"
                    />
                  </div>
                </CardHeader>
                <CardContent className="p-0">
                  <InventoryBatchesTable items={batches.data?.items ?? []} />
                  <Pagination
                    totalItems={batches.data?.totalCount ?? 0}
                    currentPage={batchPage}
                    pageSize={PAGE_SIZE}
                    onPageChange={setBatchPage}
                    itemLabel="lô"
                  />
                </CardContent>
              </Card>
            </>
          )}

          {!isBatches && !query.isPending && !query.isError && (
            <Card>
              <CardHeader className="flex flex-wrap items-center justify-between gap-3 py-3.5">
                <h2 className="flex items-center gap-2 text-sm font-bold text-ink">
                  <Clock className="h-4 w-4 text-primary" aria-hidden="true" />
                  Tồn kho đang giữ chỗ
                </h2>
                <div className="w-64">
                  <Input
                    aria-label="Tìm kiếm đơn giữ chỗ"
                    placeholder="Tìm theo mã đơn, bệnh nhân, thuốc..."
                    leftIcon={<Search className="h-4 w-4" aria-hidden="true" />}
                    value={reservationKeyword}
                    onChange={(event) => {
                      setReservationKeyword(event.target.value);
                      setReservationPage(1);
                    }}
                    className="py-2 text-xs"
                  />
                </div>
              </CardHeader>
              <CardContent className="p-0">
                <InventoryReservationsTable items={reservations.data?.items ?? []} />
                <Pagination
                  totalItems={reservations.data?.totalCount ?? 0}
                  currentPage={reservationPage}
                  pageSize={PAGE_SIZE}
                  onPageChange={setReservationPage}
                  itemLabel="đơn giữ chỗ"
                />
              </CardContent>
            </Card>
          )}
        </main>
      </div>
    </div>
  );
}

import { AlertTriangle, Clock, PackageCheck, RefreshCw } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';

import { getErrorMessage } from '@/shared/lib/get-error-message';
import { Badge } from '@/shared/ui/badge';
import { Button } from '@/shared/ui/button';
import { Card, CardContent, CardHeader } from '@/shared/ui/card';

import { PharmacySidebar } from '../components/pharmacy-sidebar';
import { PharmacyWorkbenchHeader } from '../components/pharmacy-workbench-header';
import { paymentLabel, paymentTone } from '../dispense-workbench.logic';
import { totalPendingDispenseOrders, useDispenseQueue } from '../hooks/use-dispense-workbench';
import { usePharmacyDashboard } from '../hooks/use-pharmacy-dashboard';
import type { FefoBatchAlertStatus } from '../types/pharmacy.types';

const ALERT_META: Record<FefoBatchAlertStatus, { label: string; tone: 'amber' | 'sky' | 'rose' }> =
  {
    FEFO_PRIORITY: { label: 'Ưu tiên xuất', tone: 'amber' },
    LOW_STOCK: { label: 'Sắp chạm ngưỡng', tone: 'sky' },
    EXPIRED_LOCKED: { label: 'Khóa quá hạn', tone: 'rose' },
  };

/** Kho thuốc: lô FEFO & hạn dùng (từ dashboard) / đơn đang giữ chỗ (từ hàng đợi cấp phát). */
export function PharmacyInventoryPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const view = searchParams.get('view') === 'reservations' ? 'reservations' : 'batches';
  const dashboard = usePharmacyDashboard(true);
  const reservations = useDispenseQueue({ tab: 'DANG_SOAN', page: 1, pageSize: 20 });

  const alerts = dashboard.data?.fefoBatchAlerts ?? [];
  const reservedOrders = reservations.data?.items ?? [];
  const isBatches = view === 'batches';
  const query = isBatches ? dashboard : reservations;
  return (
    <div className="flex min-h-screen bg-canvas font-sans text-ink antialiased">
      <PharmacySidebar
        activeItem={isBatches ? 'fefo-batches' : 'reservations'}
        pendingCount={totalPendingDispenseOrders(reservations.data?.counts)}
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
              onClick={() => setSearchParams({ view: 'batches' }, { replace: true })}
            >
              <PackageCheck className="h-4 w-4" aria-hidden="true" />
              Lô thuốc &amp; hạn dùng
            </Button>
            <Button
              type="button"
              variant={!isBatches ? 'primary' : 'secondary'}
              size="sm"
              onClick={() => setSearchParams({ view: 'reservations' }, { replace: true })}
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
                onClick={() => (isBatches ? void dashboard.refetch() : void reservations.refetch())}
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
            <Card>
              <CardHeader className="flex items-center justify-between py-3.5">
                <h2 className="flex items-center gap-2 text-sm font-bold text-ink">
                  <AlertTriangle className="h-4 w-4 text-amber-600" aria-hidden="true" />
                  Kiểm soát lô thuốc (FEFO)
                </h2>
                <Badge tone="amber">{alerts.length} lô</Badge>
              </CardHeader>
              <CardContent className="p-0">
                {alerts.length === 0 ? (
                  <p className="px-6 py-8 text-center text-xs text-sub">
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
                        <Badge tone={ALERT_META[batch.status].tone}>
                          {ALERT_META[batch.status].label}
                        </Badge>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>
          )}

          {!isBatches && !query.isPending && !query.isError && (
            <Card>
              <CardHeader className="flex items-center justify-between py-3.5">
                <h2 className="flex items-center gap-2 text-sm font-bold text-ink">
                  <Clock className="h-4 w-4 text-primary" aria-hidden="true" />
                  Đơn đang giữ chỗ tồn kho
                </h2>
                <Badge tone="sky">{reservedOrders.length} đơn</Badge>
              </CardHeader>
              <CardContent className="p-0">
                {reservedOrders.length === 0 ? (
                  <p className="px-6 py-8 text-center text-xs text-sub">
                    Không có đơn nào đang giữ chỗ tồn kho.
                  </p>
                ) : (
                  <ul className="divide-y divide-slate-100">
                    {reservedOrders.map((order) => (
                      <li
                        key={order.id}
                        className="flex items-center justify-between gap-3 px-6 py-3"
                      >
                        <div className="min-w-0">
                          <div className="font-mono text-xs font-bold text-primary">
                            {order.prescriptionCode}
                          </div>
                          <div className="text-[11px] text-ink">{order.patientName}</div>
                          <div className="text-[10px] text-sub">
                            STT: {order.ticketNo} • {order.steps.length} bước cấp phát
                          </div>
                        </div>
                        <Badge tone={paymentTone(order.payment)}>
                          {paymentLabel(order.payment)}
                        </Badge>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>
          )}
        </main>
      </div>
    </div>
  );
}

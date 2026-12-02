import { LogOut } from 'lucide-react';
import { useState } from 'react';

import { useLogout } from '@/features/auth/hooks/use-auth';
import { useAuthStore } from '@/features/auth/store/auth.store';
import { ReceptionSidebar } from '@/features/reception/components/reception-sidebar';
import { useServerToday } from '@/shared/hooks/use-server-today';
import { getHospitalTodayIso } from '@/shared/lib/hospital-date';
import { Badge } from '@/shared/ui/badge';

import { KPI_DASHBOARD_ENDPOINTS } from '../api';
import { KpiErrorState, KpiLoadingState } from '../components/kpi-dashboard-state';
import { KpiHourlyChart } from '../components/kpi-hourly-chart';
import { KpiMetricGroupSection } from '../components/kpi-metric-group-section';
import { KpiPeriodControls } from '../components/kpi-period-controls';
import { KpiRangeSummary } from '../components/kpi-range-summary';
import { useReceptionKpiDashboard } from '../hooks/use-kpi-dashboard';
import { KPI_UNITS } from '../kpi-format';
import { buildReceptionKpiGroups } from '../kpi-metrics';
import type { KpiPeriod } from '../types';

export function ReceptionKpiDashboardPage() {
  const user = useAuthStore((state) => state.user);
  const logout = useLogout();
  const { todayLabel } = useServerToday();
  const todayIso = getHospitalTodayIso();

  const [period, setPeriod] = useState<KpiPeriod>('DAY');
  const [date, setDate] = useState(() => getHospitalTodayIso());

  const query = useReceptionKpiDashboard({ period, date });
  const data = query.data;
  const staffName = user?.fullName ?? 'Nhân viên tiếp đón';

  return (
    <div className="flex min-h-screen bg-canvas font-sans text-ink antialiased">
      <ReceptionSidebar />

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-16 items-center justify-between gap-4 border-b border-border bg-white px-6">
          <div>
            <h1 className="text-sm font-bold text-ink">KPI quầy tiếp đón</h1>
            <div className="text-[11px] text-sub">
              {staffName} • Hôm nay, {todayLabel}
            </div>
          </div>
          <div className="flex items-center gap-3">
            <Badge tone="amber">PROVISIONAL API</Badge>
            <div className="flex items-center gap-2.5 border-l border-border pl-3">
              <div className="flex h-9 w-9 items-center justify-center rounded-full border border-emerald-200 bg-emerald-100 text-xs font-bold text-emerald-700">
                {staffName.slice(0, 2).toUpperCase()}
              </div>
              <div className="text-right">
                <div className="text-xs font-bold text-ink">{staffName}</div>
                <button
                  type="button"
                  onClick={() => logout.mutate()}
                  className="inline-flex items-center gap-1 text-[10px] text-sub transition-colors hover:text-rose-600"
                >
                  <LogOut aria-hidden="true" className="h-3 w-3" />
                  Đăng xuất
                </button>
              </div>
            </div>
          </div>
        </header>

        <main className="flex-1 space-y-6 overflow-y-auto p-6">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 className="text-lg font-bold text-ink">Chỉ số vận hành quầy tiếp đón</h2>
              <p className="mt-0.5 text-xs text-sub">
                Lịch hẹn, công suất tiếp nhận, phân bổ giờ đến và thanh toán trong kỳ.
              </p>
            </div>
            <KpiPeriodControls
              period={period}
              date={date}
              todayIso={todayIso}
              todayLabel={todayLabel}
              isRefreshing={query.isFetching}
              onPeriodChange={setPeriod}
              onDateChange={setDate}
              onRefresh={() => void query.refetch()}
            />
          </div>

          {query.isError && (
            <KpiErrorState
              error={query.error}
              endpoint={KPI_DASHBOARD_ENDPOINTS.reception}
              onRetry={() => void query.refetch()}
            />
          )}

          {query.isPending && <KpiLoadingState />}

          {data && !query.isError && (
            <>
              <KpiRangeSummary
                range={data.range}
                details={
                  <>
                    {data.hospitalName} ({data.hospitalCode})
                  </>
                }
              />
              {buildReceptionKpiGroups(data.stats).map((group) => (
                <KpiMetricGroupSection key={group.key} group={group} />
              ))}
              <KpiHourlyChart
                title="Lượt check-in theo giờ"
                description="24 điểm giờ 00–23 theo giờ bệnh viện; mỗi điểm là số lượt check-in."
                points={data.stats.checkInsByHour}
                unitLabel={KPI_UNITS.visitPerHour}
              />
            </>
          )}
        </main>
      </div>
    </div>
  );
}

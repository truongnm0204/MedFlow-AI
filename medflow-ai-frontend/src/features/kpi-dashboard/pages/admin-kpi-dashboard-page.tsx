import { useState } from 'react';

import { useServerToday } from '@/shared/hooks/use-server-today';
import { AdminPortalShell } from '@/shared/components/layout/admin-portal-shell';
import { getHospitalTodayIso } from '@/shared/lib/hospital-date';
import { Badge } from '@/shared/ui/badge';

import { KPI_DASHBOARD_ENDPOINTS } from '../api';
import { KpiErrorState, KpiLoadingState } from '../components/kpi-dashboard-state';
import { KpiMetricGroupSection } from '../components/kpi-metric-group-section';
import { KpiPeriodControls } from '../components/kpi-period-controls';
import { KpiRangeSummary } from '../components/kpi-range-summary';
import { useAdminKpiDashboard } from '../hooks/use-kpi-dashboard';
import { buildAdminKpiGroups } from '../kpi-metrics';
import type { KpiPeriod } from '../types';

export function AdminKpiDashboardPage() {
  const { todayLabel } = useServerToday();
  const todayIso = getHospitalTodayIso();

  const [period, setPeriod] = useState<KpiPeriod>('DAY');
  const [date, setDate] = useState(() => getHospitalTodayIso());

  const query = useAdminKpiDashboard({ period, date });
  const data = query.data;

  return (
    <AdminPortalShell
      activeTab="KPI vận hành"
      breadcrumbText="KPI vận hành"
      breadcrumbLink="/admin/kpi"
    >
      <main className="mx-auto max-w-[1680px] space-y-6 p-6">
        <section className="flex flex-col justify-between gap-4 rounded-2xl border border-border bg-white p-5 shadow-2xs lg:flex-row lg:items-center">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="sky">Quản trị bệnh viện</Badge>
              <Badge tone="amber">PROVISIONAL API</Badge>
            </div>
            <h1 className="text-xl font-bold tracking-tight text-ink sm:text-2xl">
              KPI quản trị bệnh viện
            </h1>
            <p className="text-xs text-sub">
              {data ? `${data.hospitalName} (${data.hospitalCode})` : 'Cơ sở đang quản lý'} • Hôm
              nay, {todayLabel}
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
        </section>

        {query.isError && (
          <KpiErrorState
            error={query.error}
            endpoint={KPI_DASHBOARD_ENDPOINTS.admin}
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
            {buildAdminKpiGroups(data.stats).map((group) => (
              <KpiMetricGroupSection key={group.key} group={group} />
            ))}
          </>
        )}
      </main>
    </AdminPortalShell>
  );
}

import { useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { useLogout } from '@/features/auth/hooks/use-auth';
import { useAuthStore } from '@/features/auth/store/auth.store';
import { hasPermission } from '@/features/auth/utils/rbac';
import { useServerToday } from '@/shared/hooks/use-server-today';
import { getErrorMessage } from '@/shared/lib/get-error-message';
import { Alert } from '@/shared/ui/alert';

import { WorkbenchHeader } from '../components/workbench/workbench-header';
import { WorkbenchOverlays } from '../components/workbench/workbench-overlays';
import { WorkbenchTabsPanel } from '../components/workbench/workbench-tabs';
import { ReceptionSidebar } from '../components/reception-sidebar';
import { useReceptionWorkbench } from '../hooks/use-reception-workbench';
import { useWorkbenchCallNext } from '../hooks/use-workbench-call-next';
import { useWorkbenchPrimaryAction } from '../hooks/use-workbench-primary-action';
import { useWorkbenchSecondaryActions } from '../hooks/use-workbench-secondary-actions';
import { useWorkbenchTabs } from '../hooks/use-workbench-tabs';
import type { CheckInSuccessResult } from '../types/checkin.types';
import type { WorkbenchDialog, WorkbenchSelection } from '../types/workbench.types';
import { WORKBENCH_TABS } from '../types/workbench.types';

export function ReceptionWorkbenchPage() {
  const navigate = useNavigate();
  const user = useAuthStore((state) => state.user);
  const logout = useLogout();
  const { todayLabel, shift } = useServerToday();
  const [filters, setFilters] = useState({
    departmentId: 'ALL',
    servicePointId: 'ALL',
    status: 'ACTIVE',
    page: 1,
  });
  const [selected, setSelected] = useState<WorkbenchSelection | null>(null);
  const [dialog, setDialog] = useState<WorkbenchDialog | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);
  const workbench = useReceptionWorkbench(filters);

  const { activeTab, hasExplicitTab, changeTab, openSearch, closeSearch, searchOpen, searchTab } =
    useWorkbenchTabs(() => setSelected(null));
  const canManageQueue = hasPermission(user?.roles, 'QUEUE_MANAGE');
  const canCollectCash = hasPermission(user?.roles, 'PAYMENT_COLLECT');
  const canAssignVisit = hasPermission(user?.roles, 'VISIT_ASSIGN');

  const showNotice = (message: string) => {
    setNotice(message);
    setErrorText(null);
  };

  const callNext = useWorkbenchCallNext({
    onNotice: showNotice,
    onError: setErrorText,
    onDone: workbench.refresh,
  });

  const secondary = useWorkbenchSecondaryActions({
    selection: selected,
    canManageQueue,
    canCollectCash,
    canAssignVisit,
    openDialog: setDialog,
    onWalkIn: (patientCode) =>
      navigate(`/reception/walk-in?patientCode=${encodeURIComponent(patientCode)}`),
    onCallNext: (servicePoint) => void callNext(servicePoint),
  });

  const { primary, handlePrimary } = useWorkbenchPrimaryAction({
    selection: selected,
    todayLabel,
    openDialog: setDialog,
    onError: setErrorText,
  });

  const openCheckInResult = (result: CheckInSuccessResult, appointmentIdOrCode: string) => {
    setDialog({ kind: 'checkin-result', result, appointmentIdOrCode });
  };

  const goToRouting = (result: CheckInSuccessResult) => {
    const visitIdOrCode = result.visitCode ?? result.visitId;
    setDialog(null);
    if (visitIdOrCode) {
      navigate(`/reception/routing?visitId=${encodeURIComponent(visitIdOrCode)}`);
    }
  };

  const tabs = WORKBENCH_TABS.map((tab) => ({ ...tab, count: workbench.counts[tab.id] }));
  const overviewError = workbench.overviewQuery.isError
    ? getErrorMessage(workbench.overviewQuery.error)
    : null;

  return (
    <div className="flex min-h-screen bg-canvas font-sans text-ink antialiased">
      <ReceptionSidebar
        activeItem={
          searchOpen
            ? searchTab === 'HAS_APPOINTMENT'
              ? 'appointments'
              : 'patients'
            : activeTab === 'queue'
              ? 'queue'
              : hasExplicitTab && activeTab === 'checkin'
                ? 'check-in'
                : 'dashboard'
        }
      />
      <div className="flex min-w-0 flex-1 flex-col">
        <WorkbenchHeader
          userName={user?.fullName?.trim() || 'Nhân viên tiếp đón'}
          todayLabel={todayLabel}
          shiftLabel={shift.label}
          onSearch={() => openSearch()}
          onWalkIn={(patientCode) =>
            navigate(
              patientCode
                ? `/reception/walk-in?patientCode=${encodeURIComponent(patientCode)}`
                : '/reception/walk-in',
            )
          }
          onOpenDialog={setDialog}
          onRefresh={workbench.refresh}
          onLogout={() => logout.mutate()}
        />

        <main className="flex-1 space-y-4 overflow-y-auto p-6">
          {notice ? (
            <div
              role="status"
              className="flex items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-semibold text-emerald-800"
            >
              <span>{notice}</span>
              <button
                type="button"
                onClick={() => setNotice(null)}
                className="text-[11px] font-bold text-emerald-700 hover:underline"
              >
                Đóng
              </button>
            </div>
          ) : null}
          {errorText ? <Alert tone="error">{errorText}</Alert> : null}

          <WorkbenchTabsPanel
            tabs={tabs}
            activeTab={activeTab}
            onTabChange={changeTab}
            onRetry={workbench.refresh}
            checkInRows={workbench.checkInRows}
            checkInLoading={
              workbench.appointmentsQuery.isPending || workbench.patientRowsQuery.isPending
            }
            checkInError={
              workbench.appointmentsQuery.isError
                ? getErrorMessage(workbench.appointmentsQuery.error)
                : null
            }
            paymentRows={workbench.paymentRows}
            payableDataAvailable={workbench.payableDataAvailable}
            overviewLoading={workbench.overviewQuery.isPending}
            overviewError={overviewError}
            queueData={workbench.queueQuery.data}
            queueLoading={workbench.queueQuery.isPending}
            queueError={
              workbench.queueQuery.isError ? getErrorMessage(workbench.queueQuery.error) : null
            }
            exceptions={workbench.exceptionRows}
            filters={filters}
            departmentOptions={workbench.departmentOptions}
            roomOptions={workbench.roomOptions}
            onFilterChange={(patch) => setFilters((prev) => ({ ...prev, ...patch }))}
            onPageChange={(page) => setFilters((prev) => ({ ...prev, page }))}
            onOpenAppointment={(row) => setSelected({ kind: 'appointment', row })}
            onOpenPayment={(row) => setSelected({ kind: 'payment', ...row })}
            onOpenQueue={(entry, servicePoint) =>
              setSelected({ kind: 'queue', entry, servicePoint })
            }
            onOpenException={(row) => setSelected({ kind: 'exception', row })}
          />
        </main>
      </div>

      <WorkbenchOverlays
        selection={selected}
        primary={primary}
        secondary={secondary}
        onCloseSelection={() => setSelected(null)}
        onPrimary={handlePrimary}
        dialog={dialog}
        onCloseDialog={() => setDialog(null)}
        onRefresh={workbench.refresh}
        onNotice={showNotice}
        onError={setErrorText}
        onOpenRecovery={(visitCode) => setDialog({ kind: 'recovery', visitCode })}
        onOpenCheckInResult={openCheckInResult}
        onGoToRouting={goToRouting}
        searchOpen={searchOpen}
        searchTab={searchTab}
        onCloseSearch={closeSearch}
        onWalkIn={(patientCode) =>
          navigate(
            patientCode
              ? `/reception/walk-in?patientCode=${encodeURIComponent(patientCode)}`
              : '/reception/walk-in',
          )
        }
        onBookAppointment={() => navigate('/booking')}
      />
    </div>
  );
}

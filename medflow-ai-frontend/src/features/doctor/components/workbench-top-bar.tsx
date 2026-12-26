import { Menu, RefreshCw } from 'lucide-react';
import { useNavigate } from 'react-router-dom';

import { WorkbenchActionsMenu } from './workbench-actions-menu';
import { DOCTOR_WORKBENCH_META } from '../data/doctor-mock-data';
import type { WorkbenchCaseController } from '../hooks/use-workbench-case';

export interface WorkbenchTopBarProps {
  controller: WorkbenchCaseController;
  onOpenQueue: () => void;
  onPrintOrders: () => void;
  onOpenPaymentQr: () => void;
  onOpenRecovery: () => void;
}

/** Thanh đầu bàn khám: chọn hàng đợi, làm mới, việc phụ và tài khoản. */
export function WorkbenchTopBar({
  controller,
  onOpenQueue,
  onPrintOrders,
  onOpenPaymentQr,
  onOpenRecovery,
}: WorkbenchTopBarProps) {
  const navigate = useNavigate();
  const { workspace, doctorName, roomLabel } = controller;

  return (
    <header className="flex min-h-16 flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-border bg-white px-4 py-2 lg:px-6">
      <div className="flex min-w-0 items-center gap-2">
        <button
          type="button"
          onClick={onOpenQueue}
          aria-label="Mở hàng đợi của tôi"
          className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border bg-white px-2.5 text-xs font-semibold text-navy hover:bg-canvas xl:hidden"
        >
          <Menu className="h-4 w-4" aria-hidden="true" />
          Hàng đợi
        </button>
        <div className="min-w-0">
          <h1 className="truncate text-sm font-bold text-navy">Bàn khám bác sĩ</h1>
          <p className="truncate text-[11px] text-sub">
            {DOCTOR_WORKBENCH_META.facilityName} • {roomLabel}
          </p>
        </div>
      </div>

      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={controller.refreshAll}
          aria-label="Làm mới bàn khám"
          className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-white px-2.5 py-1.5 text-xs font-semibold text-navy hover:bg-canvas"
        >
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          <span className="hidden sm:inline">Làm mới</span>
        </button>
        {workspace ? (
          <WorkbenchActionsMenu
            onViewHistory={() =>
              navigate(
                `/doctor/visits/${encodeURIComponent(workspace.visit.visitCode)}/medical-history`,
              )
            }
            onPrintOrders={onPrintOrders}
            onOpenPaymentQr={onOpenPaymentQr}
            onCallNext={controller.callNext.run}
            onClinicalRecovery={onOpenRecovery}
            canCallNext={controller.callNext.enabled}
            callNextDisabledReason={controller.callNext.disabledReason}
            callNextBusy={controller.callNext.busy}
          />
        ) : null}
        <div className="flex items-center gap-2 border-l border-border pl-2">
          <div className="hidden text-right sm:block">
            <div className="text-xs font-bold text-navy">{doctorName}</div>
            <button
              type="button"
              onClick={controller.logout}
              className="text-[10px] text-sub transition-colors hover:text-rose-600"
            >
              Đăng xuất
            </button>
          </div>
        </div>
      </div>
    </header>
  );
}

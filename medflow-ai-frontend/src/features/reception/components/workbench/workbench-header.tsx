import {
  CalendarClock,
  ChevronDown,
  DoorOpen,
  RotateCcw,
  Search,
  Stethoscope,
  UserPlus,
} from 'lucide-react';

import { ScanPanel } from '@/features/scan/components/scan-panel';
import { Button } from '@/shared/ui/button';
import { Popover } from '@/shared/ui/popover';

import type { WorkbenchDialog } from '../../types/workbench.types';

interface WorkbenchHeaderProps {
  userName: string;
  todayLabel: string;
  shiftLabel: string;
  onSearch: () => void;
  onWalkIn: (patientCode?: string) => void;
  onOpenDialog: (dialog: WorkbenchDialog) => void;
  onRefresh: () => void;
  onLogout: () => void;
}

export function WorkbenchHeader({
  userName,
  todayLabel,
  shiftLabel,
  onSearch,
  onWalkIn,
  onOpenDialog,
  onRefresh,
  onLogout,
}: WorkbenchHeaderProps) {
  return (
    <header className="flex min-h-16 flex-wrap items-center justify-between gap-2 border-b border-border bg-white px-4 py-2 sm:px-6">
      <div className="min-w-0">
        <div className="truncate text-sm font-bold text-navy">Bàn làm việc lễ tân</div>
        <div className="truncate text-[11px] text-sub">
          {shiftLabel} • Hôm nay, {todayLabel}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button variant="primary" size="sm" type="button" onClick={onSearch}>
          <Search className="h-3.5 w-3.5" aria-hidden="true" />
          Tra cứu bệnh nhân
        </Button>
        <Popover
          className="shrink-0"
          trigger={() => (
            <span className="inline-flex cursor-pointer items-center gap-1 rounded-xl border border-border bg-white px-3 py-2 text-xs font-semibold text-navy shadow-sm transition-colors hover:bg-canvas">
              Thao tác khác
              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
          )}
        >
          <div className="flex flex-col">
            {[
              {
                label: 'Tạo bệnh nhân',
                icon: UserPlus,
                run: () => onOpenDialog({ kind: 'create-patient' }),
              },
              {
                label: 'Khám vãng lai',
                icon: UserPlus,
                run: () => onWalkIn(),
              },
              {
                label: 'Tiếp tục lượt khám (qua ngày)',
                icon: CalendarClock,
                run: () => onOpenDialog({ kind: 'resume' }),
              },
              {
                label: 'Điều phối khám kết luận',
                icon: Stethoscope,
                run: () => onOpenDialog({ kind: 'coordination' }),
              },
              {
                label: 'Check-out hành chính',
                icon: DoorOpen,
                run: () => onOpenDialog({ kind: 'checkout-manual' }),
              },
              {
                label: 'Phục hồi phiên khám',
                icon: RotateCcw,
                run: () => onOpenDialog({ kind: 'recovery', visitCode: null }),
              },
              {
                label: 'Phiếu hành trình',
                icon: CalendarClock,
                run: () => onOpenDialog({ kind: 'journey-slip' }),
              },
              {
                label: 'Làm mới dữ liệu',
                icon: RotateCcw,
                run: onRefresh,
              },
            ].map((item) => (
              <button
                key={item.label}
                type="button"
                onClick={item.run}
                className="flex items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-medium text-ink transition-colors hover:bg-canvas"
              >
                <item.icon className="h-3.5 w-3.5 text-sub" aria-hidden="true" />
                {item.label}
              </button>
            ))}
          </div>
        </Popover>
        <ScanPanel compact />
        <div className="flex items-center gap-2.5 border-l border-border pl-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-full border border-emerald-200 bg-emerald-100 text-xs font-bold text-emerald-700">
            {userName.slice(0, 2).toUpperCase()}
          </div>
          <div className="text-right">
            <div className="text-xs font-bold text-navy">{userName}</div>
            <button
              type="button"
              onClick={onLogout}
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

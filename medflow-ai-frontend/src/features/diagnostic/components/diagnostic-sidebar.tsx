import type { LucideIcon } from 'lucide-react';
import {
  CalendarClock,
  ChevronsLeft,
  ChevronsRight,
  ClipboardCheck,
  ClipboardList,
  FileText,
  Layers,
  UserCheck,
} from 'lucide-react';
import { useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';

import { useAuthStore } from '@/features/auth/store/auth.store';
import { useRoleAccess } from '@/features/auth/hooks/use-role-access';
import { MedflowLogo } from '@/shared/components/layout/medflow-logo';
import { resolveActiveSidebarNavId } from '@/shared/lib/sidebar-nav';

import { useDiagnosticNavBadges } from '../hooks/use-diagnostic-nav-badges';

interface DiagnosticSidebarProps {
  activeItem?: string;
  staffName?: string;
  departmentName?: string;
}

type DiagnosticNavBadgeKey = 'myRoomQueue' | 'orderReview' | 'resultEntry';

interface DiagnosticNavItem {
  id: string;
  label: string;
  href: string;
  badgeKey?: DiagnosticNavBadgeKey;
  icon: LucideIcon;
}

interface DiagnosticNavGroup {
  id: string;
  label: string;
  items: DiagnosticNavItem[];
  /** Nhóm chỉ hiển thị khi user có ít nhất một quyền trong danh sách. */
  requiredPermissions?: readonly string[];
}

const NAV_GROUPS: DiagnosticNavGroup[] = [
  {
    id: 'my-work',
    label: 'Việc của tôi',
    items: [
      {
        id: 'my-room-queue',
        label: 'Hàng đợi phòng tôi',
        href: '/diagnostic/my-room-queue',
        badgeKey: 'myRoomQueue',
        icon: ClipboardList,
      },
    ],
  },
  {
    id: 'intake',
    label: 'Tiếp nhận',
    items: [
      {
        id: 'orders',
        label: 'Chỉ định chờ xác nhận',
        href: '/diagnostic/orders',
        badgeKey: 'orderReview',
        icon: ClipboardCheck,
      },
      {
        id: 'receive',
        label: 'Tiếp nhận BN',
        href: '/diagnostic/orders/receive',
        icon: UserCheck,
      },
    ],
  },
  {
    id: 'results',
    label: 'Kết quả',
    items: [
      {
        id: 'results',
        label: 'Nhập & trả kết quả',
        href: '/diagnostic/results',
        badgeKey: 'resultEntry',
        icon: FileText,
      },
      {
        id: 'return-schedules',
        label: 'Phiếu hẹn trả',
        href: '/diagnostic/return-schedules',
        icon: CalendarClock,
      },
    ],
  },
  {
    id: 'coordination',
    label: 'Điều phối toàn khoa',
    requiredPermissions: ['QUEUE_MANAGE'],
    items: [
      {
        id: 'queue',
        label: 'Điều phối hàng đợi',
        href: '/diagnostic/queue',
        icon: Layers,
      },
    ],
  },
];

const ALL_NAV_ITEMS = NAV_GROUPS.flatMap((group) => group.items);

export function DiagnosticSidebar({
  activeItem,
  staffName,
  departmentName,
}: DiagnosticSidebarProps) {
  const [isCollapsed, setIsCollapsed] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();
  const user = useAuthStore((s) => s.user);
  const { hasAnyPermission } = useRoleAccess();
  const badges = useDiagnosticNavBadges();
  const resolvedStaffName = staffName?.trim() || user?.fullName?.trim() || 'KTV. Cận lâm sàng';
  const resolvedDepartmentName =
    departmentName?.trim() ||
    (user?.staffCode?.trim() ? `Mã NV: ${user.staffCode.trim()}` : 'Khối Cận lâm sàng');
  const activeNavId = resolveActiveSidebarNavId(ALL_NAV_ITEMS, location.pathname, {
    override: activeItem,
    preferredId: (location.state as { navId?: string } | null)?.navId,
  });
  const visibleGroups = NAV_GROUPS.filter(
    (group) => !group.requiredPermissions || hasAnyPermission(group.requiredPermissions),
  );

  return (
    <aside
      aria-label="Điều hướng cận lâm sàng"
      className={`flex flex-col border-r border-border bg-white transition-all duration-200 select-none ${
        isCollapsed ? 'w-[68px]' : 'w-[260px]'
      }`}
    >
      {/* Brand + collapse */}
      <div
        className={`relative flex h-16 items-center border-b border-border ${
          isCollapsed ? 'justify-center px-2' : 'justify-between px-4'
        }`}
      >
        <div className="flex items-center gap-2.5 overflow-hidden">
          <MedflowLogo variant="full" className="h-9 w-auto shrink-0" linkToHome={false} />
          {!isCollapsed && (
            <div className="truncate font-mono text-[9px] text-sub uppercase">Khối CLS</div>
          )}
        </div>
        <button
          type="button"
          onClick={() => setIsCollapsed(!isCollapsed)}
          aria-label={isCollapsed ? 'Mở rộng thanh bên' : 'Thu gọn thanh bên'}
          aria-expanded={!isCollapsed}
          className={
            isCollapsed
              ? 'absolute top-1/2 -right-3 z-20 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-full border border-border bg-white text-sub shadow-xs transition-colors hover:bg-slate-100 hover:text-ink focus-visible:ring-2 focus-visible:ring-primary focus-visible:outline-none'
              : 'rounded-md p-1 text-sub transition-colors hover:bg-slate-100 hover:text-ink focus-visible:ring-2 focus-visible:ring-primary focus-visible:outline-none'
          }
          title={isCollapsed ? 'Mở rộng' : 'Thu gọn'}
        >
          {isCollapsed ? (
            <ChevronsRight aria-hidden="true" className="h-4 w-4" />
          ) : (
            <ChevronsLeft aria-hidden="true" className="h-4 w-4" />
          )}
        </button>
      </div>

      {/* Role identity */}
      {!isCollapsed && (
        <div className="m-3 flex items-center gap-2.5 rounded-xl border border-sky-100 bg-sky-50 p-3">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-sky-200 bg-sky-100 text-xs font-bold text-primary">
            CL
          </div>
          <div className="min-w-0 flex-1">
            <div className="font-mono text-[9px] font-bold tracking-wider text-primary uppercase">
              Diagnostic Workbench
            </div>
            <div className="truncate text-xs font-bold text-ink">{resolvedStaffName}</div>
            <div className="truncate text-[10px] text-sub">{resolvedDepartmentName}</div>
          </div>
        </div>
      )}

      {/* Nav */}
      <nav aria-label="Menu nghiệp vụ cận lâm sàng" className="flex-1 space-y-1 px-3 py-2">
        {!isCollapsed && (
          <div className="mb-1 px-2 font-mono text-[10px] font-bold tracking-wider text-sub uppercase">
            Nghiệp vụ cận lâm sàng
          </div>
        )}
        {NAV_ITEMS.map((item) => {
          const isActive = activeNavId === item.id;
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => navigate(item.href, { state: { navId: item.id } })}
              aria-current={isActive ? 'page' : undefined}
              className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-xs font-semibold transition-all focus-visible:ring-2 focus-visible:ring-primary focus-visible:outline-none ${
                isActive
                  ? 'bg-primary text-white shadow-sm shadow-sky-600/30'
                  : 'text-sub hover:bg-slate-50 hover:text-ink'
              }`}
              title={item.label}
            >
              <div className="flex min-w-0 items-center gap-2.5">
                <Icon
                  aria-hidden="true"
                  className={`h-4 w-4 shrink-0 ${isActive ? 'text-white' : 'text-sub'}`}
                />
                {!isCollapsed && <span className="truncate">{item.label}</span>}
              </div>
            )}
            <div className="space-y-1">
              {group.items.map((item) => {
                const isActive = activeNavId === item.id;
                const Icon = item.icon;
                const badgeCount = item.badgeKey ? badges[item.badgeKey] : undefined;
                const showBadge = typeof badgeCount === 'number' && badgeCount > 0;

                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => navigate(item.href, { state: { navId: item.id } })}
                    aria-current={isActive ? 'page' : undefined}
                    aria-label={item.label}
                    className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-xs font-semibold transition-all focus-visible:ring-2 focus-visible:ring-primary focus-visible:outline-none ${
                      isActive
                        ? 'bg-primary text-white shadow-sm shadow-sky-600/30'
                        : 'text-sub hover:bg-slate-50 hover:text-ink'
                    }`}
                    title={item.label}
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <Icon
                        aria-hidden="true"
                        className={`h-4 w-4 shrink-0 ${isActive ? 'text-white' : 'text-sub'}`}
                      />
                      {!isCollapsed && <span className="truncate">{item.label}</span>}
                    </div>
                    {!isCollapsed && showBadge && (
                      <span
                        aria-hidden="true"
                        data-testid={`diagnostic-nav-badge-${item.id}`}
                        className={`rounded-full px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                          isActive
                            ? 'bg-white/20 text-white'
                            : 'border border-sky-200 bg-sky-50 text-primary'
                        }`}
                      >
                        {badgeCount}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      {/* Footer */}
      <div className="border-t border-border bg-canvas p-3">
        {!isCollapsed ? (
          <div className="space-y-1 rounded-lg border border-border bg-white p-2 text-[10px] shadow-2xs">
            <div className="flex items-center justify-between font-semibold text-ink">
              <span>Khối Cận lâm sàng</span>
            </div>
            <div className="flex items-center justify-between font-mono text-sub">
              <span>100% Non-BHYT</span>
              <span className="font-semibold text-primary">1900 6868</span>
            </div>
          </div>
        ) : (
          <div className="flex justify-center font-mono text-[9px] font-bold text-sub">CLS</div>
        )}
      </div>
    </aside>
  );
}

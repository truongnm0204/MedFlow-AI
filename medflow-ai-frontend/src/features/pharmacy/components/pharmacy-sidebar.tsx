import { ChevronsLeft, ChevronsRight } from 'lucide-react';
import { useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';

import { useAuthStore } from '@/features/auth/store/auth.store';
import { MedflowLogo } from '@/shared/components/layout/medflow-logo';
import { resolveActiveSidebarNavId } from '@/shared/lib/sidebar-nav';

import { PHARMACY_NAV_GROUPS, PHARMACY_NAV_ITEMS } from './pharmacy-sidebar-nav';

interface PharmacySidebarProps {
  activeItem?: string;
  pharmacistName?: string;
  counterLabel?: string;
  /** Badge "Cấp phát thuốc"; truyền từ workbench để không phát sinh query thứ hai. */
  pendingCount?: number;
}

export function PharmacySidebar({
  activeItem,
  pharmacistName,
  counterLabel,
  pendingCount,
}: PharmacySidebarProps) {
  const [isCollapsed, setIsCollapsed] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();
  const user = useAuthStore((state) => state.user);
  const resolvedPharmacistName =
    pharmacistName?.trim() || user?.fullName?.trim() || 'Dược sĩ nhà thuốc';
  const resolvedCounterLabel =
    counterLabel?.trim() ||
    (user?.staffCode?.trim() ? `Mã NV: ${user.staffCode.trim()}` : 'Quầy Dược ngoại trú');
  const activeNavId = resolveActiveSidebarNavId(PHARMACY_NAV_ITEMS, location.pathname, {
    override: activeItem,
    preferredId: (location.state as { navId?: string } | null)?.navId,
  });

  return (
    <aside
      aria-label="Điều hướng nhà thuốc"
      className={`flex flex-col border-r border-border bg-white transition-all duration-200 select-none ${
        isCollapsed ? 'w-[68px]' : 'w-[260px]'
      }`}
    >
      <div
        className={`relative flex h-16 items-center border-b border-border ${
          isCollapsed ? 'justify-center px-2' : 'justify-between px-4'
        }`}
      >
        <div className="flex items-center gap-2.5 overflow-hidden">
          <MedflowLogo variant="full" className="h-9 w-auto shrink-0" linkToHome={false} />
          {!isCollapsed && (
            <div className="truncate font-mono text-[9px] text-sub uppercase">Khối Dược</div>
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

      {!isCollapsed && (
        <div className="m-3 flex items-center gap-2.5 rounded-xl border border-sky-100 bg-sky-50 p-3">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-sky-200 bg-sky-100 text-xs font-bold text-primary">
            DS
          </div>
          <div className="min-w-0 flex-1">
            <div className="font-mono text-[9px] font-bold tracking-wider text-primary uppercase">
              Pharmacy Workbench
            </div>
            <div className="truncate text-xs font-bold text-ink">{resolvedPharmacistName}</div>
            <div className="truncate text-[10px] text-sub">{resolvedCounterLabel}</div>
          </div>
        </div>
      )}

      <nav
        aria-label="Menu nghiệp vụ nhà thuốc"
        className="flex-1 space-y-3 overflow-y-auto px-3 py-2"
      >
        {PHARMACY_NAV_GROUPS.map((group) => (
          <div key={group.id} className="space-y-1">
            {!isCollapsed && (
              <div className="px-2 font-mono text-[10px] font-bold tracking-wider text-sub uppercase">
                {group.title}
              </div>
            )}
            {group.items.map((item) => {
              const isActive = activeNavId === item.id;
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() =>
                    navigate(`${item.href}${item.query ?? ''}`, { state: { navId: item.id } })
                  }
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
                  {!isCollapsed &&
                    item.id === 'dispense' &&
                    pendingCount !== undefined &&
                    pendingCount > 0 && (
                      <span
                        className={
                          isActive
                            ? 'shrink-0 rounded-full border border-transparent bg-white/20 px-1.5 py-0.5 font-mono text-[10px] font-bold text-white'
                            : 'shrink-0 rounded-full border border-sky-200 bg-sky-50 px-1.5 py-0.5 font-mono text-[10px] font-bold text-sky-700'
                        }
                      >
                        {pendingCount}
                      </span>
                    )}
                </button>
              );
            })}
          </div>
        ))}
      </nav>

      <div className="border-t border-border bg-canvas p-3">
        {!isCollapsed ? (
          <div className="rounded-lg border border-border bg-white p-2 text-[10px] shadow-2xs">
            <div className="font-semibold text-ink">Nhà thuốc ngoại trú</div>
            <div className="font-mono text-sub">Quy tắc FEFO • Chỉ nghiệp vụ Dược</div>
          </div>
        ) : (
          <div className="flex justify-center font-mono text-[9px] font-bold text-sub">DS</div>
        )}
      </div>
    </aside>
  );
}

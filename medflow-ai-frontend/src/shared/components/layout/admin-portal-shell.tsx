import {
  BarChart3,
  Building2,
  CalendarClock,
  ChevronDown,
  ChevronsLeft,
  ChevronsRight,
  ClipboardList,
  CreditCard,
  DoorOpen,
  FileSearch,
  FlaskConical,
  LayoutDashboard,
  ListOrdered,
  LogOut,
  Phone,
  Pill,
  Plug,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  UserCheck,
  type LucideIcon,
} from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';

import * as authApi from '@/features/auth/api/auth.api';
import { useAuthStore } from '@/features/auth/store/auth.store';
import { hasPermission } from '@/features/auth/utils/rbac';
import { Popover } from '@/shared/ui/popover';
import { MedflowLogo } from './medflow-logo';

function computeAdminInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'AD';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export type AdminPortalTab =
  | 'Tổng quan hệ thống'
  | 'Quản lý Cơ sở y tế'
  | 'Tổng quan cơ sở'
  | 'KPI vận hành'
  | 'Khoa phòng'
  | 'Buồng khám & Kỹ thuật'
  | 'Phân công phòng CLS'
  | 'Bác sĩ & Nhân sự Y tế'
  | 'Tài khoản nhân sự'
  | 'Danh mục Dịch vụ & Kỹ thuật'
  | 'Bảng giá & Biểu phí'
  | 'Giá thuốc'
  | 'Quản lý Slot khám'
  | 'Chính sách hẹn'
  | 'Chính sách hàng đợi'
  | 'Cấu hình tích hợp'
  | 'Xác minh hồ sơ'
  | 'Vai trò & Phân quyền'
  | 'Nhật ký kiểm toán'
  | 'Ngoại lệ thanh toán'
  | 'Báo cáo vận hành';

export interface AdminPortalBreadcrumb {
  label: string;
  href?: string;
}

export interface AdminPortalShellProps {
  children: ReactNode;
  showTabs?: boolean;
  showSidebar?: boolean;
  activeTab?: AdminPortalTab;
  breadcrumbText?: string;
  breadcrumbLink?: string;
  breadcrumbs?: AdminPortalBreadcrumb[];
}

const TABS: { name: AdminPortalTab; href?: string; icon: LucideIcon }[] = [
  { name: 'Tổng quan cơ sở', href: '/hospital-admin', icon: LayoutDashboard },
  { name: 'KPI vận hành', href: '/admin/kpi', icon: BarChart3 },
  { name: 'Khoa phòng', href: '/admin/departments', icon: Building2 },
  { name: 'Buồng khám & Kỹ thuật', href: '/admin/rooms', icon: DoorOpen },
  {
    name: 'Phân công phòng CLS',
    href: '/admin/diagnostic-staff-assignments',
    icon: FlaskConical,
  },
  { name: 'Bác sĩ & Nhân sự Y tế', href: '/admin/doctors', icon: UserCheck },
  { name: 'Tài khoản nhân sự', href: '/admin/staff', icon: UserCheck },
  { name: 'Danh mục Dịch vụ & Kỹ thuật', href: '/admin/services', icon: ClipboardList },
  { name: 'Bảng giá & Biểu phí', href: '/admin/pricing', icon: CreditCard },
  { name: 'Giá thuốc', href: '/admin/medicine-prices', icon: Pill },
  { name: 'Quản lý Slot khám', href: '/admin/slots', icon: CalendarClock },
  { name: 'Chính sách hẹn', href: '/admin/policies', icon: SlidersHorizontal },
  { name: 'Chính sách hàng đợi', href: '/admin/queue-policy', icon: ListOrdered },
  { name: 'Cấu hình tích hợp', href: '/admin/integrations', icon: Plug },
  { name: 'Xác minh hồ sơ', href: '/admin/identity-claims', icon: ShieldCheck },
  { name: 'Vai trò & Phân quyền', href: '/admin/roles', icon: ShieldCheck },
  { name: 'Nhật ký kiểm toán', href: '/admin/audit-logs', icon: FileSearch },
  { name: 'Ngoại lệ thanh toán', href: '/admin/payment-exceptions', icon: ShieldAlert },
  { name: 'Báo cáo vận hành', href: '/admin/reports', icon: BarChart3 },
];

export function AdminPortalShell({
  children,
  activeTab = 'Danh mục Dịch vụ & Kỹ thuật',
  breadcrumbText,
  breadcrumbLink,
  breadcrumbs,
}: AdminPortalShellProps) {
  const [isCollapsed, setIsCollapsed] = useState(false);
  const navigate = useNavigate();
  const user = useAuthStore((state) => state.user);
  const refreshToken = useAuthStore((state) => state.refreshToken);
  const clearAuth = useAuthStore((state) => state.clearAuth);
  const displayName = user?.fullName ?? user?.email ?? 'Quản trị viên';

  const handleLogout = () => {
    if (refreshToken) {
      authApi.logout({ refreshToken }).catch(() => {});
    }
    clearAuth();
    navigate('/login', { replace: true });
  };
  const avatarInitials = computeAdminInitials(displayName);
  const roleLabel = user?.roles.includes('SYSTEM_ADMIN') ? 'SYSTEM_ADMIN' : 'HOSPITAL_ADMIN';
  const isSystemAdmin =
    Boolean(user?.roles.includes('SYSTEM_ADMIN')) ||
    activeTab === 'Tổng quan hệ thống' ||
    activeTab === 'Quản lý Cơ sở y tế';
  const facilityScopeText = isSystemAdmin ? 'Toàn hệ thống' : 'Cơ sở quản trị';
  const isHospitalAdmin = Boolean(user?.roles.includes('HOSPITAL_ADMIN'));
  const canVerifyIdentity = hasPermission(
    user?.roles,
    'PATIENT_IDENTITY_VERIFY',
    user?.permissions,
  );
  const canReadAudit = hasPermission(user?.roles, 'AUDIT_READ', user?.permissions);
  const filteredBaseTabs = TABS.filter((tab) => {
    if (tab.name === 'Xác minh hồ sơ') {
      return canVerifyIdentity || activeTab === 'Xác minh hồ sơ';
    }
    if (tab.name === 'Nhật ký kiểm toán') {
      return isSystemAdmin || canReadAudit || activeTab === 'Nhật ký kiểm toán';
    }
    if (tab.name === 'Tài khoản nhân sự') {
      return isSystemAdmin || activeTab === 'Tài khoản nhân sự';
    }
    // KPI endpoint chỉ cho HOSPITAL_ADMIN; SYSTEM_ADMIN không thấy lối vào trái quyền.
    if (tab.name === 'KPI vận hành') return isHospitalAdmin;
    return true;
  });
  const visibleTabs = isSystemAdmin
    ? [
        { name: 'Tổng quan hệ thống' as const, href: '/system-admin', icon: ShieldCheck },
        { name: 'Quản lý Cơ sở y tế' as const, href: '/system-admin/hospitals', icon: Building2 },
        ...filteredBaseTabs.map((tab) => {
          if (tab.name === 'Cấu hình tích hợp') {
            return { ...tab, href: '/system-admin/integrations' };
          }
          if (tab.name === 'Nhật ký kiểm toán') {
            return { ...tab, href: '/system-admin/audit-logs' };
          }
          return tab;
        }),
      ]
    : filteredBaseTabs;

  return (
    <div className="flex min-h-screen bg-canvas font-sans text-ink antialiased">
      {/* Left Collapsible Sidebar */}
      <aside
        aria-label="Danh mục quản trị cơ sở"
        className={`flex shrink-0 select-none flex-col justify-between border-r border-border bg-white transition-all duration-200 ${
          isCollapsed ? 'w-[68px]' : 'w-[260px]'
        }`}
      >
        <div>
          {/* Sidebar Brand + Collapse Toggle */}
          <div
            className={`relative flex h-16 items-center border-b border-border ${
              isCollapsed ? 'justify-center px-2' : 'justify-between px-4'
            }`}
          >
            <div className="flex items-center gap-2.5 overflow-hidden">
              <MedflowLogo variant="full" className="h-9 w-auto shrink-0" />
            </div>
            <button
              type="button"
              onClick={() => setIsCollapsed((prev) => !prev)}
              aria-label={isCollapsed ? 'Mở rộng thanh bên' : 'Thu gọn thanh bên'}
              aria-expanded={!isCollapsed}
              className={
                isCollapsed
                  ? 'absolute -right-3 top-1/2 -translate-y-1/2 z-20 flex h-6 w-6 items-center justify-center rounded-full border border-border bg-white text-slate-500 shadow-xs transition-colors hover:bg-slate-100 hover:text-slate-700'
                  : 'rounded-md p-1 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700'
              }
              title={isCollapsed ? 'Mở rộng' : 'Thu gọn'}
            >
              {isCollapsed ? (
                <ChevronsRight className="h-4 w-4" aria-hidden="true" />
              ) : (
                <ChevronsLeft className="h-4 w-4" aria-hidden="true" />
              )}
            </button>
          </div>

          {/* Role Identity Card */}
          {!isCollapsed && (
            <div className="m-3 flex items-center gap-2.5 rounded-xl border border-sky-100 bg-sky-50 p-3">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-sky-200 bg-sky-100 text-xs font-bold text-primary">
                AD
              </div>
              <div className="min-w-0 flex-1">
                <div className="font-mono text-[9px] font-bold uppercase tracking-wider text-primary">
                  {user?.roles.includes('SYSTEM_ADMIN') ? 'SYSTEM ADMIN' : 'HOSPITAL ADMIN'}
                </div>
                <div className="truncate text-xs font-bold text-ink">{displayName}</div>
                <div className="truncate text-[10px] text-sub">
                  {facilityScopeText} • {roleLabel}
                </div>
              </div>
              <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-500 ring-2 ring-emerald-200" />
            </div>
          )}

          {/* Sidebar Navigation Items */}
          <nav className="space-y-1 px-3 py-2" aria-label="Điều hướng cấu hình cơ sở">
            {!isCollapsed && (
              <div className="mb-1 px-2 font-mono text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Quản trị cơ sở
              </div>
            )}

            {visibleTabs.map((tab) => {
              const isActive = tab.name === activeTab;
              const IconComponent = tab.icon;
              const itemClassName = `flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-xs font-semibold transition-all ${
                isActive
                  ? 'bg-primary text-white shadow-sm'
                  : 'text-sub hover:bg-slate-50 hover:text-ink'
              }`;

              const itemInner = (
                <div className="flex min-w-0 items-center gap-2.5">
                  <IconComponent
                    className={`h-4 w-4 shrink-0 ${isActive ? 'text-white' : 'text-slate-400'}`}
                    aria-hidden="true"
                  />
                  {!isCollapsed && <span className="truncate">{tab.name}</span>}
                </div>
              );

              if (tab.href) {
                return (
                  <Link
                    key={tab.name}
                    to={tab.href}
                    className={itemClassName}
                    title={tab.name}
                    aria-current={isActive ? 'page' : undefined}
                  >
                    {itemInner}
                  </Link>
                );
              }

              return (
                <button key={tab.name} type="button" className={itemClassName} title={tab.name}>
                  {itemInner}
                </button>
              );
            })}
          </nav>
        </div>

        {/* Sidebar Footer Status */}
        <div className="border-t border-border bg-slate-50 p-3">
          {!isCollapsed ? (
            <div className="space-y-1 rounded-lg border border-border bg-white p-2 text-[10px] shadow-2xs">
              <div className="flex items-center justify-between font-semibold text-slate-700">
                <span>HIS ADMIN: ONLINE</span>
                <span className="h-2 w-2 rounded-full bg-emerald-500" />
              </div>
              <div className="flex items-center justify-between font-mono text-slate-400">
                <span>{facilityScopeText}</span>
                <span className="font-semibold text-primary">#{roleLabel}</span>
              </div>
            </div>
          ) : (
            <div className="flex justify-center" title="HIS Admin Online">
              <span className="h-2.5 w-2.5 rounded-full bg-emerald-500 ring-2 ring-emerald-200" />
            </div>
          )}
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Clean Top Header (64px) */}
        <header className="flex h-16 items-center justify-between border-b border-border bg-white px-6">
          <div className="flex min-w-0 items-center gap-2 text-xs text-sub">
            {breadcrumbs && breadcrumbs.length > 0 ? (
              breadcrumbs.map((crumb, idx) => (
                <div key={crumb.label} className="flex items-center gap-2">
                  {idx > 0 && <span className="text-slate-400">›</span>}
                  {crumb.href ? (
                    <Link to={crumb.href} className="text-slate-500 hover:text-primary">
                      {crumb.label}
                    </Link>
                  ) : (
                    <span className="font-semibold text-ink">{crumb.label}</span>
                  )}
                </div>
              ))
            ) : (
              <>
                <span className="text-slate-500">Cấu hình Cơ sở</span>
                <span className="text-slate-400">›</span>
                {breadcrumbLink ? (
                  <Link to={breadcrumbLink} className="font-semibold text-ink hover:text-primary">
                    {breadcrumbText}
                  </Link>
                ) : (
                  <span className="font-semibold text-ink">{breadcrumbText}</span>
                )}
              </>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-4">
            <div className="hidden text-right text-[11px] md:block">
              <div className="font-bold text-ink">{displayName}</div>
              <div className="text-sub">
                <b className="text-primary">{roleLabel}</b> •{' '}
                {isSystemAdmin ? 'Quản trị Hệ thống' : 'Quản trị Cơ sở'}
              </div>
            </div>

            <Popover
              trigger={(open) => (
                <span
                  role="button"
                  tabIndex={0}
                  aria-label="Menu tài khoản quản trị"
                  aria-expanded={open}
                  className="flex cursor-pointer items-center gap-1.5 rounded-full py-0.5 pl-0.5 pr-1.5 transition-colors hover:bg-slate-100"
                >
                  <span
                    className="grid h-9 w-9 place-items-center rounded-full bg-navy text-xs font-bold text-white shadow-sm ring-2 ring-slate-100"
                    title={displayName}
                  >
                    {avatarInitials}
                  </span>
                  <ChevronDown
                    className={`h-4 w-4 text-slate-400 transition-transform ${open ? 'rotate-180' : ''}`}
                    aria-hidden="true"
                  />
                </span>
              )}
            >
              <div className="min-w-[210px] p-1">
                <div className="border-b border-border px-3 py-2">
                  <div className="truncate text-xs font-bold text-ink">{displayName}</div>
                  {user?.email && <div className="truncate text-[11px] text-sub">{user.email}</div>}
                  <div className="mt-1 font-mono text-[10px] font-semibold text-primary">
                    {roleLabel}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="mt-1 flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-semibold text-rose-600 transition-colors hover:bg-rose-50"
                >
                  <LogOut className="h-4 w-4" aria-hidden="true" />
                  Đăng xuất
                </button>
              </div>
            </Popover>
          </div>
        </header>

        <div className="flex-1">{children}</div>

        <footer className="border-t border-border bg-white px-6 py-4 text-[11px] text-sub">
          <div className="mx-auto flex max-w-[1720px] flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-primary" aria-hidden="true" />
              <span className="font-bold text-primary">2026 MedFlow HIS</span>
              <span>•</span>
              <span>Giao diện Quản trị Khám ngoại trú</span>
            </div>

            <div className="flex flex-wrap items-center gap-6 text-slate-500">
              <span className="cursor-pointer hover:text-primary">Quy định Bảo mật Dữ liệu</span>
              <span className="cursor-pointer hover:text-primary">Điều khoản Sử dụng</span>
              <span className="cursor-pointer hover:text-primary">Chính sách dữ liệu</span>
              <span className="inline-flex items-center gap-1.5 font-semibold text-slate-700">
                <Phone className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                Hotline 24/7: 1900 6868
              </span>
            </div>
          </div>
        </footer>
      </div>
    </div>
  );
}

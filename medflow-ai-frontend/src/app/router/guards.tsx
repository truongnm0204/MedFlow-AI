import { useEffect, type ReactNode } from 'react';
import { Navigate, useLocation, useSearchParams } from 'react-router-dom';

import * as authApi from '@/features/auth/api/auth.api';
import { useAuthStore } from '@/features/auth/store/auth.store';
import { hasAnyRole, hasPermission, normalizeRoleCodes } from '@/features/auth/utils/rbac';
import {
  getRoleLandingRoute,
  isAdminRole,
  isStaffRole,
  resolvePostLoginRedirect,
} from '@/features/auth/utils/role-landing';

function isJwtExpiredToken(token: string | null | undefined): boolean {
  if (!token) return false;
  const parts = token.split('.');
  if (parts.length !== 3 || !parts[1]) return false;
  try {
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, '=');
    const parsed = JSON.parse(atob(padded)) as { exp?: unknown };
    return (
      typeof parsed.exp === 'number' &&
      Number.isFinite(parsed.exp) &&
      parsed.exp * 1_000 <= Date.now()
    );
  } catch {
    return false;
  }
}
/** Chặn route cần đăng nhập — chưa login → /login?returnUrl=<current>. */
export function RequireAuth({ children }: { children: ReactNode }) {
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const location = useLocation();

  if (!isAuthenticated) {
    const returnUrl = encodeURIComponent(location.pathname + location.search);
    return <Navigate to={`/login?returnUrl=${returnUrl}`} replace />;
  }
  return children;
}

/** Chặn route chỉ dành cho khách — đã login → về '/'. */
export function GuestOnly({ children }: { children: ReactNode }) {
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const accessToken = useAuthStore((s) => s.accessToken);
  const refreshToken = useAuthStore((s) => s.refreshToken);
  const user = useAuthStore((s) => s.user);
  const clearAuth = useAuthStore((s) => s.clearAuth);
  const setUser = useAuthStore((s) => s.setUser);
  const [params] = useSearchParams();
  const expiredAccess = Boolean(isAuthenticated && accessToken && isJwtExpiredToken(accessToken));

  useEffect(() => {
    if (!expiredAccess) return;
    if (!refreshToken) {
      clearAuth();
      return;
    }
    let cancelled = false;
    authApi
      .getMe()
      .then((profile) => {
        if (!cancelled) setUser(profile);
      })
      .catch(() => {
        if (!cancelled) clearAuth();
      });
    return () => {
      cancelled = true;
    };
  }, [expiredAccess, refreshToken, clearAuth, setUser]);

  if (isAuthenticated && !expiredAccess) {
    return (
      <Navigate
        to={resolvePostLoginRedirect(params.get('returnUrl'), user?.roles, user?.permissions)}
        replace
      />
    );
  }
  return children;
}

export interface RequireRoleProps {
  allowedRoles: readonly string[];
  children: ReactNode;
  fallbackTo?: string;
}

/** Generic client-side role guard; redirects unauthorized roles to their landing route. */
export function RequireRole({ allowedRoles, children, fallbackTo }: RequireRoleProps) {
  const roles = useAuthStore((state) => state.user?.roles ?? []);
  if (!hasAnyRole(roles, allowedRoles)) {
    return <Navigate to={fallbackTo ?? getRoleLandingRoute(roles)} replace />;
  }
  return children;
}

/**
 * Guard cổng bệnh nhân: tài khoản staff (kể cả staff + PATIENT) mở URL cổng bệnh nhân
 * → chuyển về màn làm việc theo role thay vì gọi API bệnh nhân và hiện lỗi.
 * API vẫn enforce quyền phía server.
 */
export function RequirePatientPortal({ children }: { children: ReactNode }) {
  // Chọn thẳng ref roles (không tạo mảng mới trong selector) để tránh getSnapshot loop.
  const roles = normalizeRoleCodes(useAuthStore((state) => state.user?.roles));

  if (isStaffRole(roles)) {
    return <Navigate to={getRoleLandingRoute(roles)} replace />;
  }
  return children;
}

/**
 * Chặn tài khoản quản trị (HOSPITAL_ADMIN / SYSTEM_ADMIN) vào màn công khai / đặt khám
 * (Trang chủ, Bác sĩ, Dịch vụ khám) — luôn chuyển thẳng về màn hình làm việc quản trị.
 */
export function RedirectAdminToWorkspace({ children }: { children: ReactNode }) {
  const roles = normalizeRoleCodes(useAuthStore((state) => state.user?.roles));

  if (isAdminRole(roles)) {
    return <Navigate to={getRoleLandingRoute(roles)} replace />;
  }
  return children;
}

/** Client-side navigation guard for admin screens; API authorization remains server-side. */
export function RequireAdmin({ children }: { children: ReactNode }) {
  return <RequireRole allowedRoles={['HOSPITAL_ADMIN', 'SYSTEM_ADMIN']}>{children}</RequireRole>;
}

/** Client-side navigation guard for Hospital Admin-only screens; API authorization remains server-side. */
export function RequireHospitalAdmin({ children }: { children: ReactNode }) {
  return <RequireRole allowedRoles={['HOSPITAL_ADMIN']}>{children}</RequireRole>;
}

/** Client-side navigation guard for System Admin screens; API authorization remains server-side. */
export function RequireSystemAdmin({ children }: { children: ReactNode }) {
  return <RequireRole allowedRoles={['SYSTEM_ADMIN']}>{children}</RequireRole>;
}

/** Client-side navigation guard for Doctor workbench; API authorization remains server-side. */
export function RequireDoctor({ children }: { children: ReactNode }) {
  return <RequireRole allowedRoles={['DOCTOR']}>{children}</RequireRole>;
}

/** Client-side navigation guard for Reception workbench; API authorization remains server-side. */
export function RequireReception({ children }: { children: ReactNode }) {
  return <RequireRole allowedRoles={['RECEPTION']}>{children}</RequireRole>;
}

/** Client-side navigation guard for Diagnostic workbench; API authorization remains server-side. */
export function RequireDiagnostic({ children }: { children: ReactNode }) {
  return <RequireRole allowedRoles={['DIAGNOSTIC_STAFF']}>{children}</RequireRole>;
}

/** Client-side navigation guard for Pharmacy workbench; API authorization remains server-side. */
export function RequirePharmacy({ children }: { children: ReactNode }) {
  return <RequireRole allowedRoles={['PHARMACY_STAFF']}>{children}</RequireRole>;
}

/**
 * Client-side navigation guard for Patient Identity Claim verification queue.
 * Enforces `PATIENT_IDENTITY_VERIFY` permission alongside staff role eligibility.
 */
export function RequireIdentityClaimVerify({
  children,
  adminOnly = false,
}: {
  children: ReactNode;
  adminOnly?: boolean;
}) {
  const user = useAuthStore((state) => state.user);
  const roles = user?.roles ?? [];
  const allowedRoles = adminOnly
    ? ['HOSPITAL_ADMIN', 'SYSTEM_ADMIN']
    : ['RECEPTION', 'HOSPITAL_ADMIN', 'SYSTEM_ADMIN'];

  if (
    !hasAnyRole(roles, allowedRoles) ||
    !hasPermission(roles, 'PATIENT_IDENTITY_VERIFY', user?.permissions)
  ) {
    return <Navigate to={getRoleLandingRoute(roles)} replace />;
  }

  return children;
}

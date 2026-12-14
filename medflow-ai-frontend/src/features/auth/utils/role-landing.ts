import { canAccessRoute, hasAnyRole } from './rbac';

const ADMIN_ROLE_CODES = ['SYSTEM_ADMIN', 'HOSPITAL_ADMIN'] as const;

const PUBLIC_OR_PATIENT_PREFIXES = [
  '/booking',
  '/services',
  '/doctors',
  '/appointment',
  '/appointments',
  '/patient',
  '/payments',
  '/emr',
  '/medical-records',
  '/family',
] as const;

const ROLE_LANDING_PRIORITY: readonly { role: string; route: string; label: string }[] = [
  { role: 'SYSTEM_ADMIN', route: '/system-admin', label: 'Quản trị hệ thống' },
  { role: 'HOSPITAL_ADMIN', route: '/hospital-admin', label: 'Quản trị bệnh viện' },
  { role: 'DOCTOR', route: '/doctor', label: 'Bác sĩ lâm sàng' },
  { role: 'RECEPTION', route: '/reception', label: 'Nhân viên tiếp đón' },
  { role: 'DIAGNOSTIC_STAFF', route: '/diagnostic/workbench', label: 'KTV Cận lâm sàng' },
  { role: 'PHARMACY_STAFF', route: '/pharmacy', label: 'Dược sĩ bệnh viện' },
];

/** Trả về route dashboard mặc định theo danh sách role của user. */
export function getRoleLandingRoute(roles?: readonly string[] | null): string {
  if (!roles || roles.length === 0) return '/';
  for (const item of ROLE_LANDING_PRIORITY) {
    if (roles.includes(item.role)) return item.route;
  }
  return '/';
}

/** Trả về nhãn hiển thị tiếng Việt của role chính. */
export function getRoleDisplayLabel(roles?: readonly string[] | null): string {
  if (!roles || roles.length === 0) return 'Tài khoản bệnh nhân';
  for (const item of ROLE_LANDING_PRIORITY) {
    if (roles.includes(item.role)) return item.label;
  }
  return 'Tài khoản bệnh nhân';
}

/** Kiểm tra user có thuộc nhóm nhân viên bệnh viện / quản trị hay không. */
export function isStaffRole(roles?: readonly string[] | null): boolean {
  if (!roles || roles.length === 0) return false;
  return ROLE_LANDING_PRIORITY.some((item) => roles.includes(item.role));
}

/** Kiểm tra user có thuộc vai trò quản trị (HOSPITAL_ADMIN hoặc SYSTEM_ADMIN) hay không. */
export function isAdminRole(roles?: readonly string[] | null): boolean {
  return hasAnyRole(roles, ADMIN_ROLE_CODES);
}

/** Kiểm tra URL có thuộc nhóm cổng bệnh nhân / màn công khai (không dành cho admin) hay không. */
export function isPublicOrPatientPortalPath(rawUrl: string): boolean {
  const pathOnly = rawUrl.split(/[?#]/)[0]?.trim() || '/';
  const cleanPath =
    pathOnly.length > 1 && pathOnly.endsWith('/') ? pathOnly.slice(0, -1) : pathOnly;
  if (cleanPath === '/') return true;
  return PUBLIC_OR_PATIENT_PREFIXES.some(
    (prefix) => cleanPath === prefix || cleanPath.startsWith(`${prefix}/`),
  );
}

/**
 * Xác định đích điều hướng sau đăng nhập:
 * Ưu tiên `returnUrl` nội bộ hợp lệ (bắt đầu bằng `/`, không phải `//`, `/login`, `/register`, `/verify-otp`),
 * ngoại trừ tài khoản quản trị (HOSPITAL_ADMIN / SYSTEM_ADMIN) luôn vào thẳng màn hình làm việc thay vì
 * quay lại trang chủ / bác sĩ / dịch vụ / cổng bệnh nhân.
 */
export function resolvePostLoginRedirect(
  returnUrl: string | null | undefined,
  roles?: readonly string[] | null,
  explicitPermissions?: readonly string[] | null,
): string {
  if (
    returnUrl &&
    returnUrl.startsWith('/') &&
    !returnUrl.startsWith('//') &&
    !returnUrl.startsWith('/login') &&
    !returnUrl.startsWith('/register') &&
    !returnUrl.startsWith('/verify-otp')
  ) {
    if (isAdminRole(roles) && isPublicOrPatientPortalPath(returnUrl)) {
      return getRoleLandingRoute(roles);
    }
    if (roles && roles.length > 0 && !canAccessRoute(returnUrl, roles, explicitPermissions)) {
      return getRoleLandingRoute(roles);
    }
    return returnUrl;
  }
  return getRoleLandingRoute(roles);
}

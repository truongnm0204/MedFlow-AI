export interface SidebarNavTarget {
  id: string;
  href: string;
}

export interface ActiveSidebarNavOptions {
  /** Trang chi tiết/data-entry có thể ép mục active thay vì suy ra từ URL. */
  override?: string;
  /** Mục đã bấm gần nhất (truyền qua location.state) để phân biệt các mục trùng href. */
  preferredId?: string;
}

function matchesPath(pathname: string, href: string): boolean {
  const hrefPath = href.split('?')[0].split('#')[0];
  return pathname === hrefPath || pathname.startsWith(`${hrefPath}/`);
}

/**
 * Xác định mục sidebar đang active từ URL.
 *
 * - Ưu tiên `override` (trang chi tiết không thuộc nav).
 * - Chọn href khớp dài nhất để `/reception` không đè `/reception/queue`.
 * - Nhiều mục cùng href (vd. check-in/patients/appointments đều dùng route tiếp nhận):
 *   ưu tiên mục người dùng vừa bấm hoặc query view, nếu không có thì lấy mục đầu tiên.
 */
export function resolveActiveSidebarNavId(
  items: readonly SidebarNavTarget[],
  pathname: string,
  options: ActiveSidebarNavOptions = {},
): string | null {
  if (options.override) return options.override;

  const matches = items.filter((item) => matchesPath(pathname, item.href));
  if (matches.length === 0) return null;

  const longestHref = Math.max(...matches.map((item) => item.href.split('?')[0].length));
  const best = matches.filter((item) => item.href.split('?')[0].length === longestHref);
  const preferred = options.preferredId
    ? best.find((item) => item.id === options.preferredId)
    : undefined;

  return (preferred ?? best[0]).id;
}

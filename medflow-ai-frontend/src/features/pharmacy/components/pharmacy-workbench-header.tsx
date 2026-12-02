import { Bell } from 'lucide-react';

import { useLogout } from '@/features/auth/hooks/use-auth';
import { useAuthStore } from '@/features/auth/store/auth.store';

interface PharmacyWorkbenchHeaderProps {
  title: string;
  subtitle: string;
}

export function PharmacyWorkbenchHeader({ title, subtitle }: PharmacyWorkbenchHeaderProps) {
  const user = useAuthStore((state) => state.user);
  const logout = useLogout();
  const name = user?.fullName?.trim() || 'Dược sĩ nhà thuốc';
  const initials =
    name
      .replace(/^DS\.\s*/i, '')
      .split(/\s+/)
      .filter(Boolean)
      .slice(-2)
      .map((part) => part[0])
      .join('')
      .toUpperCase() || 'DS';

  return (
    <header className="flex h-16 items-center justify-between border-b border-border bg-white px-6">
      <div>
        <h1 className="text-sm font-bold text-ink">{title}</h1>
        <p className="text-[11px] text-sub">{subtitle}</p>
      </div>

      <div className="flex items-center gap-3">
        <button
          type="button"
          aria-label="Thông báo nhà thuốc"
          className="relative rounded-lg p-2 text-sub transition-colors hover:bg-slate-100 hover:text-ink focus-visible:ring-2 focus-visible:ring-primary focus-visible:outline-none"
        >
          <Bell aria-hidden="true" className="h-5 w-5" />
        </button>
        <div className="flex items-center gap-2.5 border-l border-border pl-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-full border border-sky-200 bg-sky-100 text-xs font-bold text-primary">
            {initials}
          </div>
          <div className="text-right">
            <div className="text-xs font-bold text-ink">{name}</div>
            <button
              type="button"
              onClick={() => logout.mutate()}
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

import type { LucideIcon } from 'lucide-react';
import { Link } from 'react-router-dom';

interface WorkbenchMenuItemProps {
  icon: LucideIcon;
  label: string;
  reason?: string | null;
  disabled?: boolean;
  testId: string;
  onClick?: () => void;
  href?: string;
}

const ITEM_CLASS =
  'flex w-full flex-col gap-0.5 rounded-lg px-3 py-2 text-left text-xs transition-colors hover:bg-canvas focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 disabled:cursor-not-allowed disabled:hover:bg-white';

export function WorkbenchMenuItem({
  icon: Icon,
  label,
  reason,
  disabled,
  testId,
  onClick,
  href,
}: WorkbenchMenuItemProps) {
  const content = (
    <>
      <span className="flex items-center gap-2 font-semibold text-navy">
        <Icon className="h-3.5 w-3.5" aria-hidden="true" />
        {label}
      </span>
      {reason ? (
        <span className="pl-5 text-[10px] leading-snug text-rose-700">{reason}</span>
      ) : null}
    </>
  );

  if (href && !disabled) {
    return (
      <Link role="menuitem" to={href} onClick={onClick} data-testid={testId} className={ITEM_CLASS}>
        {content}
      </Link>
    );
  }

  return (
    <button
      type="button"
      role="menuitem"
      disabled={disabled}
      onClick={onClick}
      data-testid={testId}
      className={ITEM_CLASS}
    >
      {content}
    </button>
  );
}

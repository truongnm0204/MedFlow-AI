import { Info } from 'lucide-react';
import { Link } from 'react-router-dom';

type Tone = 'primary' | 'warning' | 'neutral';
type Size = 'md' | 'lg';

const TONE_CLASS: Record<Tone, string> = {
  primary: 'bg-primary text-white shadow-sm hover:bg-primary-dark',
  warning: 'bg-amber-700 text-white shadow-sm hover:bg-amber-800',
  neutral: 'border border-border bg-white text-navy shadow-sm hover:bg-canvas',
};

const SIZE_CLASS: Record<Size, string> = {
  md: 'gap-2 rounded-xl px-5 py-2.5 text-sm',
  lg: 'gap-2 rounded-xl px-6 py-3.5 text-base',
};

export interface NextActionButtonProps {
  label: string;
  description?: string;
  disabledReason?: string | null;
  disabled?: boolean;
  onClick?: () => void;
  href?: string;
  tone?: Tone;
  size?: Size;
}

/**
 * Một việc chính duy nhất của màn hình: nút to, đúng màu.
 * Nút khoá luôn kèm lý do tiếng Việt ngay dưới nút.
 */
export function NextActionButton({
  label,
  description,
  disabledReason,
  disabled = false,
  onClick,
  href,
  tone = 'primary',
  size = 'md',
}: NextActionButtonProps) {
  const reason = disabledReason?.trim() ?? '';
  const isDisabled = disabled || reason.length > 0;
  const className = `inline-flex w-full items-center justify-center font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 disabled:cursor-not-allowed disabled:opacity-60 sm:w-auto ${TONE_CLASS[tone]} ${SIZE_CLASS[size]}`;

  return (
    <div className="flex flex-col gap-1.5" data-testid="next-action">
      {href && !isDisabled ? (
        <Link to={href} onClick={onClick} className={className}>
          {label}
        </Link>
      ) : (
        <button
          type="button"
          disabled={isDisabled}
          onClick={isDisabled ? undefined : onClick}
          className={className}
        >
          {label}
        </button>
      )}

      {isDisabled && reason ? (
        <p
          role="status"
          data-testid="next-action-disabled-reason"
          className="flex items-start gap-1 text-xs font-medium leading-relaxed text-amber-700"
        >
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{reason}</span>
        </p>
      ) : null}

      {description ? <p className="text-xs text-sub">{description}</p> : null}
    </div>
  );
}

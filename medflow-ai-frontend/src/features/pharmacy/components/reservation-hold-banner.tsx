import { Clock, TimerOff } from 'lucide-react';

import { useReservationCountdown } from '../hooks/use-reservation-countdown';

interface ReservationHoldBannerProps {
  /** Mốc hết hạn giữ thuốc (ISO) do backend trả về sau khi soạn xong. */
  expiresAt: string | null;
  /** Số phút giữ thuốc theo chính sách kho; contract mới có thể không trả. */
  holdMinutes?: number;
}

function formatExpiryTime(expiresAt: string): string {
  const parsed = new Date(expiresAt);
  if (Number.isNaN(parsed.getTime())) return '';
  return parsed.toLocaleString('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    day: '2-digit',
    month: '2-digit',
  });
}

/**
 * Bộ đếm ngược thời gian giữ thuốc sau khi soạn đơn xong.
 * Không hiển thị gì khi backend không trả `reservationExpiresAt`.
 */
export function ReservationHoldBanner({ expiresAt, holdMinutes }: ReservationHoldBannerProps) {
  const { hasReservation, formatted, isExpired } = useReservationCountdown(expiresAt);

  if (!hasReservation || !expiresAt) return null;

  const expiryTime = formatExpiryTime(expiresAt);

  return (
    <section
      role="status"
      aria-live="polite"
      className={`flex flex-wrap items-center justify-between gap-3 rounded-2xl border p-4 shadow-2xs ${
        isExpired ? 'border-rose-300 bg-rose-50' : 'border-sky-300 bg-sky-50'
      }`}
    >
      <div className="flex items-start gap-3">
        <span
          className={`mt-0.5 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${
            isExpired ? 'bg-rose-100 text-rose-600' : 'bg-sky-100 text-sky-700'
          }`}
        >
          {isExpired ? (
            <TimerOff className="h-5 w-5" aria-hidden="true" />
          ) : (
            <Clock className="h-5 w-5" aria-hidden="true" />
          )}
        </span>
        <div className="space-y-1">
          <p className={`text-sm font-bold ${isExpired ? 'text-rose-700' : 'text-sky-900'}`}>
            {isExpired ? 'Hết hạn giữ thuốc' : `Giữ thuốc còn ${formatted}`}
          </p>
          <p className={`text-xs ${isExpired ? 'text-rose-700' : 'text-sky-800'}`}>
            {isExpired ? (
              'Đã quá thời gian giữ thuốc, tồn kho có thể đã được nhả cho đơn khác. Vui lòng kiểm tra lại tồn kho trước khi bàn giao.'
            ) : (
              <>
                {holdMinutes ? (
                  <>
                    Thời gian giữ thuốc <strong>{holdMinutes} phút</strong>
                    {expiryTime ? ` • Hạn giữ đến ${expiryTime}` : ''}. Quá hạn, hệ thống sẽ tự động
                    nhả tồn kho đã giữ.
                  </>
                ) : (
                  <>Hạn giữ đến {expiryTime}. Quá hạn, hệ thống sẽ tự động nhả tồn kho đã giữ.</>
                )}
              </>
            )}
          </p>
        </div>
      </div>

      {!isExpired && (
        <span className="rounded-xl bg-white/80 px-3 py-1.5 font-mono text-lg font-bold tabular-nums text-sky-900">
          {formatted}
        </span>
      )}
    </section>
  );
}

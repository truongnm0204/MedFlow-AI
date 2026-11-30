import { useEffect, useMemo, useState } from 'react';

import { getNowMs } from '@/shared/lib/server-clock';

export interface ReservationCountdown {
  /** True khi đơn có mốc giữ thuốc hợp lệ. */
  hasReservation: boolean;
  /** Số mili-giây còn lại tới `reservationExpiresAt` (0 khi đã hết hạn). */
  remainingMs: number;
  /** Chuỗi MM:SS để hiển thị đếm ngược. */
  formatted: string;
  /** True khi đã qua mốc giữ thuốc. */
  isExpired: boolean;
}

function parseExpiresAt(expiresAtIso: string | null | undefined): number | null {
  if (!expiresAtIso) return null;
  const parsed = new Date(expiresAtIso).getTime();
  return Number.isNaN(parsed) ? null : parsed;
}

/** Định dạng đếm ngược dạng `MM:SS` (làm tròn lên tới giây kế tiếp). */
export function formatReservationCountdown(remainingMs: number): string {
  const totalSeconds = Math.max(0, Math.ceil(remainingMs / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

/**
 * Đếm ngược tới hạn giữ thuốc (`reservationExpiresAt`) theo từng giây.
 * Trả `hasReservation = false` khi không có mốc (không hiển thị bộ đếm).
 */
export function useReservationCountdown(
  expiresAtIso: string | null | undefined,
): ReservationCountdown {
  const expiresAtMs = useMemo(() => parseExpiresAt(expiresAtIso), [expiresAtIso]);
  const [now, setNow] = useState(() => getNowMs());

  useEffect(() => {
    if (expiresAtMs === null) return;
    const timer = window.setInterval(() => setNow(getNowMs()), 1000);
    return () => window.clearInterval(timer);
  }, [expiresAtMs]);

  if (expiresAtMs === null) {
    return { hasReservation: false, remainingMs: 0, formatted: '0:00', isExpired: false };
  }

  const remainingMs = Math.max(0, expiresAtMs - now);
  return {
    hasReservation: true,
    remainingMs,
    formatted: formatReservationCountdown(remainingMs),
    isExpired: remainingMs <= 0,
  };
}

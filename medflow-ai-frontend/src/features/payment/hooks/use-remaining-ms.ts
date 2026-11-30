import { useEffect, useState } from 'react';

import { getNowMs } from '@/shared/lib/server-clock';

/** Đếm ngược tới `expiresAt` (epoch ms). Trả 0 khi chưa có mốc hoặc đã hết. */
export function useRemainingMs(expiresAt: number | null): number {
  const [now, setNow] = useState(() => getNowMs());

  useEffect(() => {
    if (expiresAt === null) return;
    const timer = window.setInterval(() => setNow(getNowMs()), 1000);
    return () => window.clearInterval(timer);
  }, [expiresAt]);

  if (expiresAt === null) return 0;
  return Math.max(0, expiresAt - now);
}

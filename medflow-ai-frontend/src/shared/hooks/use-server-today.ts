import { useEffect, useReducer, useSyncExternalStore } from 'react';

import { HOSPITAL_TIME_ZONE } from '@/shared/lib/hospital-date';
import { getNow, getServerClockVersion, subscribeServerClock } from '@/shared/lib/server-clock';
import { resolveShift, type ServerShift } from '@/shared/lib/shift';

export interface ServerTodaySnapshot {
  /** Ngày hôm nay theo giờ server, định dạng vi-VN. */
  todayLabel: string;
  /** Ca hiện tại theo khung giờ server. */
  shift: ServerShift;
  /** Thời điểm hiện tại theo giờ server; cập nhật mỗi phút và sau mỗi lần sync. */
  now: Date;
}

const TODAY_FORMATTER = new Intl.DateTimeFormat('vi-VN', { timeZone: HOSPITAL_TIME_ZONE });

/** Nhịp re-render tối thiểu để nhãn theo mốc giờ (lateAfter/slotEndsAt) không bị kẹt. */
const SERVER_NOW_TICK_MS = 30_000;

/**
 * Ngày + ca + thời điểm hiện tại theo đồng hồ server.
 *
 * Subscribe vào `server-clock` nên tự re-render ngay sau `syncServerClock()` cập nhật skew
 * (đồng hồ demo lệch), thay cho `useState(() => getNow()...)` chỉ tính một lần.
 * Ngoài ra tick mỗi 30 giây để mốc giờ tương đối (quá giờ hẹn, hết slot) tự đổi nhãn.
 */
export function useServerToday(): ServerTodaySnapshot {
  useSyncExternalStore(subscribeServerClock, getServerClockVersion, getServerClockVersion);
  const [, tick] = useReducer((version: number) => version + 1, 0);

  useEffect(() => {
    const intervalId = window.setInterval(tick, SERVER_NOW_TICK_MS);
    return () => window.clearInterval(intervalId);
  }, []);

  const now = getNow();
  return {
    todayLabel: TODAY_FORMATTER.format(now),
    shift: resolveShift(now),
    now,
  };
}

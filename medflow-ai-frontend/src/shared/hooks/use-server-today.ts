import { useSyncExternalStore } from 'react';

import { HOSPITAL_TIME_ZONE } from '@/shared/lib/hospital-date';
import { getNow, getServerClockVersion, subscribeServerClock } from '@/shared/lib/server-clock';
import { resolveShift, type ServerShift } from '@/shared/lib/shift';

export interface ServerTodaySnapshot {
  /** Ngày hôm nay theo giờ server, định dạng vi-VN. */
  todayLabel: string;
  /** Ca hiện tại theo khung giờ server. */
  shift: ServerShift;
}

const TODAY_FORMATTER = new Intl.DateTimeFormat('vi-VN', { timeZone: HOSPITAL_TIME_ZONE });

/**
 * Ngày + ca hiện tại theo đồng hồ server.
 *
 * Subscribe vào `server-clock` nên tự re-render ngay sau `syncServerClock()` cập nhật skew
 * (đồng hồ demo lệch), thay cho `useState(() => getNow()...)` chỉ tính một lần.
 */
export function useServerToday(): ServerTodaySnapshot {
  useSyncExternalStore(subscribeServerClock, getServerClockVersion, getServerClockVersion);
  const now = getNow();
  return {
    todayLabel: TODAY_FORMATTER.format(now),
    shift: resolveShift(now),
  };
}

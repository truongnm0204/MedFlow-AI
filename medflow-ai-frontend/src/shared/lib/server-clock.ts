import { apiClient } from './axios';

/**
 * Đồng hồ server cho toàn bộ logic nghiệp vụ "bây giờ" ở FE.
 *
 * BE có thể chạy giờ demo lệch so với máy người dùng; mọi chỗ tính ngày hôm nay,
 * khung giờ, deadline hoặc so sánh với mốc tuyệt đối phải dùng `getNow()` /
 * `getNowMs()` thay vì `new Date()` / `Date.now()`.
 *
 * Countdown/expiry so với mốc tuyệt đối do server trả (giữ chỗ thuốc, hạn QR,
 * deadline đến sớm) phải tính `targetServerMs - getNowMs()`, không dùng `Date.now()`.
 *
 * Timing kỹ thuật (đo RTT, debounce, idempotency key, lease lock, hết hạn token)
 * vẫn dùng `Date.now()` gốc vì không phụ thuộc giờ tuyệt đối.
 */

export interface SystemClockResponse {
  nowUtc: string;
  offsetSeconds: number;
  isDemo: boolean;
}

/** Lệch giữa đồng hồ server và đồng hồ máy (ms). 0 khi chưa đồng bộ hoặc lỗi. */
let skewMs = 0;
let inFlightSync: Promise<void> | null = null;
let clockVersion = 0;
const clockListeners = new Set<() => void>();

export const SERVER_CLOCK_SYNC_INTERVAL_MS = 5 * 60 * 1000;

/** Phiên bản đồng hồ; tăng sau mỗi lần sync (kể cả lỗi) để hook `useSyncExternalStore` re-render. */
export function getServerClockVersion(): number {
  return clockVersion;
}

/** Đăng ký nhận thông báo khi skew giờ server thay đổi. Trả hàm unsubscribe. */
export function subscribeServerClock(listener: () => void): () => void {
  clockListeners.add(listener);
  return () => {
    clockListeners.delete(listener);
  };
}

function notifyServerClockChanged(): void {
  clockVersion += 1;
  for (const listener of clockListeners) listener();
}

/** Thời điểm hiện tại theo đồng hồ server (epoch ms). */
export function getNowMs(): number {
  return Date.now() + skewMs;
}

/** Thời điểm hiện tại theo đồng hồ server. */
export function getNow(): Date {
  return new Date(getNowMs());
}

/**
 * Đồng bộ lệch giờ với `GET /system/clock` (anonymous).
 * Đo `t0`/`t1` quanh request và bù nửa RTT: `skew = serverNow - (t0 + t1) / 2`.
 * Mọi lỗi mạng/parse đều nuốt lỗi và đặt skew = 0 — không bao giờ chặn app.
 */
export function syncServerClock(): Promise<void> {
  if (inFlightSync) return inFlightSync;

  inFlightSync = (async () => {
    const t0 = Date.now();
    try {
      const { data } = await apiClient.get<SystemClockResponse>('/system/clock');
      const t1 = Date.now();
      const serverNowMs = typeof data?.nowUtc === 'string' ? Date.parse(data.nowUtc) : Number.NaN;
      skewMs = Number.isFinite(serverNowMs) ? serverNowMs - (t0 + t1) / 2 : 0;
    } catch {
      skewMs = 0;
    } finally {
      inFlightSync = null;
      notifyServerClockChanged();
    }
  })();

  return inFlightSync;
}

/**
 * Khởi động đồng bộ: ngay lập tức, khi tab hiện lại/focus, và mỗi 5 phút.
 * Trả hàm cleanup để gỡ listener + interval.
 */
export function startServerClockSync(): () => void {
  void syncServerClock();

  const handleVisibilityChange = () => {
    if (document.visibilityState === 'visible') void syncServerClock();
  };
  const handleFocus = () => void syncServerClock();

  document.addEventListener('visibilitychange', handleVisibilityChange);
  window.addEventListener('focus', handleFocus);
  const intervalId = window.setInterval(
    () => void syncServerClock(),
    SERVER_CLOCK_SYNC_INTERVAL_MS,
  );

  return () => {
    document.removeEventListener('visibilitychange', handleVisibilityChange);
    window.removeEventListener('focus', handleFocus);
    window.clearInterval(intervalId);
  };
}

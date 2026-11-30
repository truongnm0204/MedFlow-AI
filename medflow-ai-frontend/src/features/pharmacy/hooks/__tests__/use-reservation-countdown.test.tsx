import { renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest';

vi.mock('@/shared/lib/axios', () => ({
  apiClient: { get: vi.fn() },
}));

import { apiClient } from '@/shared/lib/axios';
import { syncServerClock } from '@/shared/lib/server-clock';

import { useReservationCountdown } from '../use-reservation-countdown';

const getMock = apiClient.get as unknown as Mock;
const SERVER_AHEAD_MS = 3 * 60 * 60 * 1000;

afterEach(() => {
  getMock.mockReset();
});

describe('useReservationCountdown', () => {
  it('còn ~90 giây theo giờ server dù máy chậm 3 giờ, không báo hết hạn ngay', async () => {
    getMock.mockResolvedValueOnce({
      data: {
        nowUtc: new Date(Date.now() + SERVER_AHEAD_MS).toISOString(),
        offsetSeconds: SERVER_AHEAD_MS / 1000,
        isDemo: true,
      },
    });
    await syncServerClock();

    // Mốc giữ thuốc do server trả: server hiện tại + 90 giây.
    const expiresAtIso = new Date(Date.now() + SERVER_AHEAD_MS + 90_000).toISOString();
    const { result, unmount } = renderHook(() => useReservationCountdown(expiresAtIso));

    expect(result.current.hasReservation).toBe(true);
    expect(result.current.isExpired).toBe(false);
    expect(result.current.remainingMs).toBeGreaterThan(85_000);
    expect(result.current.remainingMs).toBeLessThanOrEqual(90_000);
    expect(result.current.formatted).toMatch(/^1:(2\d|30)$/);
    unmount();
  });
});

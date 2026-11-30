import { renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest';

vi.mock('@/shared/lib/axios', () => ({
  apiClient: { get: vi.fn() },
}));

import { apiClient } from '@/shared/lib/axios';
import { syncServerClock } from '@/shared/lib/server-clock';

import { useRemainingMs } from '../use-remaining-ms';

const getMock = apiClient.get as unknown as Mock;
const SERVER_AHEAD_MS = 3 * 60 * 60 * 1000;

afterEach(() => {
  getMock.mockReset();
});

describe('useRemainingMs', () => {
  it('đếm ngược tới mốc server bằng giờ server, không dùng Date.now() của máy', async () => {
    getMock.mockResolvedValueOnce({
      data: {
        nowUtc: new Date(Date.now() + SERVER_AHEAD_MS).toISOString(),
        offsetSeconds: SERVER_AHEAD_MS / 1000,
        isDemo: true,
      },
    });
    await syncServerClock();

    // Mốc hết hạn do server tính: server hiện tại + 90 giây.
    const expiresAt = Date.now() + SERVER_AHEAD_MS + 90_000;
    const { result, unmount } = renderHook(() => useRemainingMs(expiresAt));

    expect(result.current).toBeGreaterThan(85_000);
    expect(result.current).toBeLessThanOrEqual(90_000);
    unmount();
  });
});

import { afterEach, describe, expect, it, vi, type Mock } from 'vitest';

vi.mock('../axios', () => ({
  apiClient: { get: vi.fn() },
}));

import { apiClient } from '../axios';
import { getHospitalTodayIso } from '../hospital-date';
import { getNow, getNowMs, syncServerClock } from '../server-clock';

const getMock = apiClient.get as unknown as Mock;

function mockClock(nowUtc: string) {
  getMock.mockResolvedValueOnce({ data: { nowUtc, offsetSeconds: 0, isDemo: true } });
}

afterEach(() => {
  vi.useRealTimers();
  getMock.mockReset();
});

describe('server-clock', () => {
  it('sync lấy nowUtc từ /system/clock và bù nửa RTT', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-05-10T03:00:00.000Z'));
    const serverNow = Date.now() + 90 * 60 * 1000;
    mockClock(new Date(serverNow).toISOString());

    await syncServerClock();

    expect(getMock).toHaveBeenCalledWith('/system/clock');
    expect(Math.abs(getNowMs() - serverNow)).toBeLessThan(1000);
    expect(getNow().getTime()).toBe(getNowMs());
  });

  it('skew = 0 và không throw khi request lỗi mạng', async () => {
    getMock.mockRejectedValueOnce(new Error('network down'));

    await expect(syncServerClock()).resolves.toBeUndefined();
    expect(Math.abs(getNowMs() - Date.now())).toBeLessThan(1000);
  });

  it('skew = 0 khi response thiếu nowUtc hợp lệ', async () => {
    mockClock('not-a-date');

    await expect(syncServerClock()).resolves.toBeUndefined();
    expect(Math.abs(getNowMs() - Date.now())).toBeLessThan(1000);
  });

  it('getHospitalTodayIso theo ngày của giờ server sau sync', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-05-10T03:00:00.000Z'));
    mockClock(new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString());

    await syncServerClock();

    expect(getHospitalTodayIso()).toBe('2026-05-13');
  });
});

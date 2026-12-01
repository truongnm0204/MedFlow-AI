import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';

vi.mock('../../lib/axios', () => ({
  apiClient: { get: vi.fn() },
}));

import { apiClient } from '../../lib/axios';
import { syncServerClock } from '../../lib/server-clock';
import { useServerToday } from '../use-server-today';

const getMock = apiClient.get as unknown as Mock;

/** 10/05/2026 07:00 giờ Việt Nam (trước ca sáng). */
const DEVICE_TIME = new Date('2026-05-10T00:00:00.000Z');

function mockClock(nowUtc: string) {
  getMock.mockResolvedValueOnce({ data: { nowUtc, offsetSeconds: 0, isDemo: true } });
}

beforeEach(async () => {
  vi.useFakeTimers();
  vi.setSystemTime(DEVICE_TIME);
  getMock.mockReset();
  mockClock(DEVICE_TIME.toISOString());
  await syncServerClock();
});

afterEach(() => {
  vi.useRealTimers();
  getMock.mockReset();
});

describe('useServerToday', () => {
  it('trả ca và ngày theo giờ server trước khi sync đổi skew', () => {
    const { result } = renderHook(() => useServerToday());

    expect(result.current.shift).toEqual({ code: 'OUTSIDE', label: 'Ngoài giờ', rangeLabel: null });
    expect(result.current.todayLabel).toBe('10/5/2026');
  });

  it('re-render sau syncServerClock sang ca sáng, ngày theo giờ server', async () => {
    const { result } = renderHook(() => useServerToday());
    expect(result.current.shift.code).toBe('OUTSIDE');

    // Device đêm 10/05, server đã sang 11/05 09:00 giờ VN.
    mockClock('2026-05-11T02:00:00.000Z');
    await act(async () => {
      await syncServerClock();
    });

    expect(result.current.todayLabel).toBe('11/5/2026');
    expect(result.current.shift).toEqual({
      code: 'MORNING',
      label: 'Ca sáng',
      rangeLabel: '07:30 - 11:30',
    });
  });

  it('re-render sang ca chiều khi server đổi khung giờ', async () => {
    const { result } = renderHook(() => useServerToday());

    mockClock('2026-05-10T07:00:00.000Z'); // 14:00 giờ VN
    await act(async () => {
      await syncServerClock();
    });

    expect(result.current.todayLabel).toBe('10/5/2026');
    expect(result.current.shift).toEqual({
      code: 'AFTERNOON',
      label: 'Ca chiều',
      rangeLabel: '13:30 - 16:30',
    });
  });
});

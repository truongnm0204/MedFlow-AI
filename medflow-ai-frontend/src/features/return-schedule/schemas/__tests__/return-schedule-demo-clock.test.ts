import { afterEach, describe, expect, it, vi, type Mock } from 'vitest';

vi.mock('@/shared/lib/axios', () => ({
  apiClient: { get: vi.fn() },
}));

import { apiClient } from '@/shared/lib/axios';
import { syncServerClock } from '@/shared/lib/server-clock';

import {
  createReturnScheduleSchema,
  SCHEDULED_RETURN_IN_PAST_MESSAGE,
} from '../return-schedule.schema';

const getMock = apiClient.get as unknown as Mock;

const DAY_MS = 24 * 60 * 60 * 1000;

/** `datetime-local` theo giờ máy, khớp cách schema parse `new Date(value)`. */
function toDateTimeLocal(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

afterEach(() => {
  vi.useRealTimers();
  getMock.mockReset();
});

describe('validate lịch hẹn trả theo giờ server', () => {
  it('cùng một mốc hợp lệ theo giờ máy nhưng thành quá khứ khi server chạy trước 4 ngày', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-05-10T03:00:00.000Z'));

    const values = {
      visitId: '123',
      expectedResultAt: toDateTimeLocal(new Date(Date.now() + DAY_MS)),
      scheduledReturnAt: toDateTimeLocal(new Date(Date.now() + 2 * DAY_MS)),
    };
    expect(createReturnScheduleSchema.safeParse(values).success).toBe(true);

    getMock.mockResolvedValueOnce({
      data: {
        nowUtc: new Date(Date.now() + 4 * DAY_MS).toISOString(),
        offsetSeconds: 4 * 24 * 60 * 60,
        isDemo: true,
      },
    });
    await syncServerClock();

    const result = createReturnScheduleSchema.safeParse(values);
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues.map((issue) => issue.message)).toContain(
        SCHEDULED_RETURN_IN_PAST_MESSAGE,
      );
    }
  });
});

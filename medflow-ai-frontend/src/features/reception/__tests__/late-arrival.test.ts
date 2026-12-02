import { describe, expect, it } from 'vitest';

import {
  formatClockTime,
  formatLateArrivalWarning,
  parseTimeRange,
  resolveLateArrival,
  resolveLateArrivalWindow,
} from '../utils/late-arrival';

const SOURCE = {
  scheduledAt: '2026-12-02T09:00:00',
  appointmentDate: '2026-12-02',
  timeRange: '09:00 - 09:30',
};

describe('parseTimeRange', () => {
  it('parse HH:mm - HH:mm có/không khoảng trắng', () => {
    expect(parseTimeRange('09:00 - 09:30')).toEqual({
      start: '09:00',
      end: '09:30',
      startMinutes: 540,
      endMinutes: 570,
    });
    expect(parseTimeRange('8:05-8:35')?.end).toBe('08:35');
  });

  it('trả null khi sai định dạng hoặc giờ kết thúc không sau giờ bắt đầu', () => {
    expect(parseTimeRange('')).toBeNull();
    expect(parseTimeRange('09:00')).toBeNull();
    expect(parseTimeRange('09:30 - 09:00')).toBeNull();
    expect(parseTimeRange('24:00 - 24:30')).toBeNull();
  });
});

describe('resolveLateArrivalWindow', () => {
  it('lateAfter = scheduledAt + 15 phút, slotEndsAt = giờ kết thúc timeRange', () => {
    const window = resolveLateArrivalWindow(SOURCE);

    expect(window).not.toBeNull();
    expect(formatClockTime(window!.lateAfter)).toBe('09:15');
    expect(formatClockTime(window!.slotEndsAt)).toBe('09:30');
    expect(window!.slotEndsAt.getDate()).toBe(2);
  });

  it('lấy vế phải timeRange làm hạn chót, không cộng thêm thời lượng', () => {
    const window = resolveLateArrivalWindow({
      ...SOURCE,
      timeRange: '09:00 - 10:00',
    });

    expect(formatClockTime(window!.slotEndsAt)).toBe('10:00');
  });

  it('thiếu scheduledAt thì ghép appointmentDate với giờ bắt đầu timeRange', () => {
    const window = resolveLateArrivalWindow({ ...SOURCE, scheduledAt: null });

    expect(formatClockTime(window!.lateAfter)).toBe('09:15');
    expect(formatClockTime(window!.slotEndsAt)).toBe('09:30');
  });

  it('thiếu timeRange thì không tính được', () => {
    expect(resolveLateArrivalWindow({ ...SOURCE, timeRange: null })).toBeNull();
  });
});

describe('resolveLateArrival', () => {
  it('trước hoặc đúng hết ân hạn 15 phút thì chưa muộn', () => {
    expect(resolveLateArrival(SOURCE, new Date(2026, 11, 2, 9, 14, 0, 0))?.isLate).toBe(false);
    expect(resolveLateArrival(SOURCE, new Date(2026, 11, 2, 9, 15, 0, 0))?.isLate).toBe(false);
  });

  it('quá ân hạn nhưng trước giờ kết thúc slot thì muộn + tính phút làm tròn xuống', () => {
    const info = resolveLateArrival(SOURCE, new Date(2026, 11, 2, 9, 20, 45));

    expect(info?.isLate).toBe(true);
    expect(info?.lateMinutes).toBe(5);
    expect(formatLateArrivalWarning(info!)).toBe(
      'Đến muộn 5 phút — mất ưu tiên giờ hẹn, giữ STT, hạn chót 09:30',
    );
  });

  it('đúng hạn chót (giờ kết thúc slot) thì không còn trong khung muộn', () => {
    expect(resolveLateArrival(SOURCE, new Date(2026, 11, 2, 9, 30, 0, 0))?.isLate).toBe(false);
  });
});

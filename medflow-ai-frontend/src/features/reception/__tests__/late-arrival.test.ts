import { describe, expect, it } from 'vitest';

import {
  formatClockTime,
  formatLateArrivalWarning,
  parseTimeRange,
  resolveLateArrival,
  resolveLateArrivalWindow,
} from '../utils/late-arrival';

/** DTO mới: BE trả cửa sổ muộn (ân hạn 10 phút). */
const SERVER_SOURCE = {
  lateAfter: '2026-12-02T09:10:00',
  slotEndsAt: '2026-12-02T09:30:00',
  scheduledAt: '2026-12-02T09:00:00',
  appointmentDate: '2026-12-02',
  timeRange: '09:00 - 09:30',
};

/** DTO cũ: không có lateAfter/slotEndsAt → BE không có slot, không cảnh báo. */
const LEGACY_SOURCE = {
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
  it('dùng lateAfter/slotEndsAt từ BE — ân hạn 10 phút, không phải 15', () => {
    const window = resolveLateArrivalWindow(SERVER_SOURCE);

    expect(window).not.toBeNull();
    expect(formatClockTime(window!.lateAfter)).toBe('09:10');
    expect(formatClockTime(window!.slotEndsAt)).toBe('09:30');
    expect(window!.slotEndsAt.getDate()).toBe(2);
  });

  it('ân hạn 20 phút cũng đọc từ BE, không lấy giờ cuối timeRange', () => {
    const window = resolveLateArrivalWindow({
      ...SERVER_SOURCE,
      lateAfter: '2026-12-02T09:20:00',
      slotEndsAt: '2026-12-02T09:40:00',
    });

    expect(formatClockTime(window!.lateAfter)).toBe('09:20');
    expect(formatClockTime(window!.slotEndsAt)).toBe('09:40');
  });

  it('parse ISO 8601 kèm offset thành đúng epoch', () => {
    const lateAfter = '2026-12-02T09:10:00+07:00';
    const slotEndsAt = '2026-12-02T09:30:00+07:00';
    const window = resolveLateArrivalWindow({ ...SERVER_SOURCE, lateAfter, slotEndsAt });

    expect(window!.lateAfter.getTime()).toBe(Date.parse(lateAfter));
    expect(window!.slotEndsAt.getTime()).toBe(Date.parse(slotEndsAt));
  });

  it('lateAfter/slotEndsAt null (không có slot) thì không có cửa sổ cảnh báo', () => {
    expect(
      resolveLateArrivalWindow({
        ...SERVER_SOURCE,
        lateAfter: null,
        slotEndsAt: null,
      }),
    ).toBeNull();
  });

  it('một trong hai field null cũng không cảnh báo', () => {
    expect(resolveLateArrivalWindow({ ...SERVER_SOURCE, slotEndsAt: null })).toBeNull();
  });

  it('DTO cũ thiếu hẳn lateAfter/slotEndsAt: không có cửa sổ, không cảnh báo', () => {
    expect(resolveLateArrivalWindow(LEGACY_SOURCE)).toBeNull();
  });

  it('lateAfter rỗng/hỏng cũng không có cửa sổ', () => {
    expect(resolveLateArrivalWindow({ ...SERVER_SOURCE, lateAfter: '' })).toBeNull();
    expect(resolveLateArrivalWindow({ ...SERVER_SOURCE, lateAfter: 'không phải ISO' })).toBeNull();
  });
});

describe('resolveLateArrival', () => {
  it('trước hoặc đúng lateAfter BE thì chưa muộn', () => {
    expect(resolveLateArrival(SERVER_SOURCE, new Date(2026, 11, 2, 9, 9, 0, 0))?.isLate).toBe(
      false,
    );
    expect(resolveLateArrival(SERVER_SOURCE, new Date(2026, 11, 2, 9, 10, 0, 0))?.isLate).toBe(
      false,
    );
  });

  it('ân hạn 10 phút từ BE: 09:12 đã muộn nhưng X tính từ giờ hẹn 09:00', () => {
    const info = resolveLateArrival(SERVER_SOURCE, new Date(2026, 11, 2, 9, 12, 0, 0));

    expect(info?.isLate).toBe(true);
    expect(info?.lateMinutes).toBe(12);
  });

  it('hẹn 08:00, ân hạn 15 phút, đến 08:20 -> "Đến muộn 20 phút" (không phải 5)', () => {
    const source = {
      scheduledAt: '2026-12-02T08:00:00',
      lateAfter: '2026-12-02T08:15:00',
      slotEndsAt: '2026-12-02T08:30:00',
      appointmentDate: '2026-12-02',
      timeRange: '08:00 - 08:30',
    };

    expect(resolveLateArrival(source, new Date(2026, 11, 2, 8, 14, 59))?.isLate).toBe(false);
    expect(resolveLateArrival(source, new Date(2026, 11, 2, 8, 15, 0))?.isLate).toBe(false);

    const info = resolveLateArrival(source, new Date(2026, 11, 2, 8, 20, 0));
    expect(info?.isLate).toBe(true);
    expect(info?.lateMinutes).toBe(20);
    expect(formatLateArrivalWarning(info!)).toBe(
      'Đến muộn 20 phút — mất ưu tiên giờ hẹn, giữ STT, hạn chót 08:30',
    );
  });

  it('số phút muộn tính từ giờ hẹn (scheduledAt), hạn chót từ slotEndsAt BE', () => {
    const info = resolveLateArrival(
      { ...SERVER_SOURCE, lateAfter: '2026-12-02T09:20:00', slotEndsAt: '2026-12-02T09:45:00' },
      new Date(2026, 11, 2, 9, 27, 45),
    );

    expect(info?.isLate).toBe(true);
    expect(info?.lateMinutes).toBe(27);
    expect(formatLateArrivalWarning(info!)).toBe(
      'Đến muộn 27 phút — mất ưu tiên giờ hẹn, giữ STT, hạn chót 09:45',
    );
  });

  it('thiếu scheduledAt thì vẫn lấy giờ bắt đầu từ appointmentDate + timeRange', () => {
    const info = resolveLateArrival(
      { ...SERVER_SOURCE, scheduledAt: null },
      new Date(2026, 11, 2, 9, 12, 0, 0),
    );

    expect(info?.lateMinutes).toBe(12);
  });

  it('đúng hạn chót slotEndsAt thì không còn trong khung muộn', () => {
    expect(resolveLateArrival(SERVER_SOURCE, new Date(2026, 11, 2, 9, 30, 0, 0))?.isLate).toBe(
      false,
    );
  });

  it('null (không có slot) thì không cảnh báo dù có scheduledAt/timeRange', () => {
    expect(
      resolveLateArrival(
        { ...SERVER_SOURCE, lateAfter: null, slotEndsAt: null },
        new Date(2026, 11, 2, 9, 20, 0, 0),
      ),
    ).toBeNull();
  });

  it('DTO cũ thiếu lateAfter/slotEndsAt: không cảnh báo dù có scheduledAt/timeRange', () => {
    expect(resolveLateArrival(LEGACY_SOURCE, new Date(2026, 11, 2, 9, 20, 0, 0))).toBeNull();
  });
});

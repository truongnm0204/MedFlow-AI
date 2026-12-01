import { describe, expect, it } from 'vitest';

import { resolveShift } from '../shift';

/** Giờ Việt Nam (UTC+7) trong ngày 10/05/2026. */
function vnTime(hour: number, minute: number): Date {
  return new Date(Date.UTC(2026, 4, 10, hour - 7, minute));
}

describe('resolveShift', () => {
  it.each([
    ['07:29', vnTime(7, 29), 'OUTSIDE', 'Ngoài giờ', null],
    ['07:30', vnTime(7, 30), 'MORNING', 'Ca sáng', '07:30 - 11:30'],
    ['11:29', vnTime(11, 29), 'MORNING', 'Ca sáng', '07:30 - 11:30'],
    ['11:30', vnTime(11, 30), 'OUTSIDE', 'Ngoài giờ', null],
    ['13:29', vnTime(13, 29), 'OUTSIDE', 'Ngoài giờ', null],
    ['13:30', vnTime(13, 30), 'AFTERNOON', 'Ca chiều', '13:30 - 16:30'],
    ['16:29', vnTime(16, 29), 'AFTERNOON', 'Ca chiều', '13:30 - 16:30'],
    ['16:30', vnTime(16, 30), 'OUTSIDE', 'Ngoài giờ', null],
  ])('ca lúc %s giờ bệnh viện', (_label, now, code, label, rangeLabel) => {
    expect(resolveShift(now as Date)).toEqual({ code, label, rangeLabel });
  });
});

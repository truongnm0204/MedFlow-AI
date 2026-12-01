import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockGetNow } = vi.hoisted(() => ({ mockGetNow: vi.fn() }));

vi.mock('@/shared/lib/server-clock', () => ({
  getNow: () => mockGetNow(),
}));

import { DoctorWeeklySchedule } from '../components/doctor-weekly-schedule';
import type { WeeklyScheduleDay } from '../types/doctor-detail.types';
import { getWeekdayIndex, isPastWeekday, parseWeekdayIndex } from '../utils/weekly-schedule';

/** 2026-12-02 là Thứ Tư (index 2). */
const WEDNESDAY = new Date('2026-12-02T10:00:00');

const SCHEDULE: WeeklyScheduleDay[] = [
  {
    dayOfWeek: 'Thứ Hai',
    hasAvailableSlot: true,
    morningTime: '08:00 - 11:30',
    statusTag: 'Đang nhận bệnh',
    isActive: true,
  },
  {
    dayOfWeek: 'Thứ Ba',
    hasAvailableSlot: true,
    afternoonTime: '14:00 - 16:30',
    statusTag: 'Đang nhận bệnh',
  },
  {
    dayOfWeek: 'Thứ Tư',
    hasAvailableSlot: true,
    morningTime: '08:00 - 11:30',
    statusTag: 'Đang nhận bệnh',
    isActive: true,
  },
  {
    dayOfWeek: 'Thứ Năm',
    hasAvailableSlot: true,
    morningTime: '08:00 - 11:30',
  },
];

function getDayCard(dayLabel: string): HTMLElement {
  const card = screen.getByText(dayLabel).closest('.rounded-xl');
  expect(card).not.toBeNull();
  return card as HTMLElement;
}

describe('parseWeekdayIndex', () => {
  it('maps Vietnamese weekday names to Monday-first indexes', () => {
    expect(parseWeekdayIndex('Thứ Hai')).toBe(0);
    expect(parseWeekdayIndex('Thứ 2')).toBe(0);
    expect(parseWeekdayIndex('Thứ Ba')).toBe(1);
    expect(parseWeekdayIndex('Thứ Tư')).toBe(2);
    expect(parseWeekdayIndex('Thứ Năm')).toBe(3);
    expect(parseWeekdayIndex('Thứ Sáu')).toBe(4);
    expect(parseWeekdayIndex('Thứ Bảy')).toBe(5);
    expect(parseWeekdayIndex('Chủ Nhật')).toBe(6);
    expect(parseWeekdayIndex('CN')).toBe(6);
    expect(parseWeekdayIndex('thứ 7')).toBe(5);
  });

  it('returns null for unknown formats so the day is never disabled', () => {
    expect(parseWeekdayIndex('')).toBeNull();
    expect(parseWeekdayIndex('Ca sáng')).toBeNull();
    expect(parseWeekdayIndex('Thứ Hai (Sáng)')).toBeNull();
  });

  it('compares against Monday-first current weekday', () => {
    expect(getWeekdayIndex(WEDNESDAY)).toBe(2);
    expect(isPastWeekday('Thứ Hai', WEDNESDAY)).toBe(true);
    expect(isPastWeekday('Thứ Ba', WEDNESDAY)).toBe(true);
    expect(isPastWeekday('Thứ Tư', WEDNESDAY)).toBe(false);
    expect(isPastWeekday('Thứ Năm', WEDNESDAY)).toBe(false);
    expect(isPastWeekday('Ca sáng', WEDNESDAY)).toBe(false);
  });
});

describe('DoctorWeeklySchedule past days', () => {
  beforeEach(() => {
    mockGetNow.mockReturnValue(WEDNESDAY);
  });

  it('mutes and disables past days without showing "Đang nhận bệnh"', () => {
    render(<DoctorWeeklySchedule schedule={SCHEDULE} />);

    const mondayCard = getDayCard('Thứ Hai');
    expect(mondayCard).toHaveAttribute('aria-disabled', 'true');
    expect(mondayCard.className).toContain('opacity-60');
    expect(mondayCard.textContent).toContain('Đã qua');
    expect(mondayCard.textContent).not.toContain('Đang nhận bệnh');
    // dot xanh "có ca khám" tắt cho ngày đã qua
    expect(mondayCard.querySelector('[title="Có ca khám trực tiếp"]')).toBeNull();

    const tuesdayCard = getDayCard('Thứ Ba');
    expect(tuesdayCard).toHaveAttribute('aria-disabled', 'true');
    expect(tuesdayCard.textContent).not.toContain('Đang nhận bệnh');

    // Chỉ Thứ Tư (hôm nay) còn nhãn nhận bệnh; Thứ Năm không có statusTag.
    expect(screen.getAllByText('Đang nhận bệnh')).toHaveLength(1);
  });

  it('keeps today and future days active and untouched', () => {
    render(<DoctorWeeklySchedule schedule={SCHEDULE} />);

    const todayCard = getDayCard('Thứ Tư');
    expect(todayCard).not.toHaveAttribute('aria-disabled');
    expect(todayCard.textContent).toContain('Đang nhận bệnh');
    expect(todayCard.querySelector('[title="Có ca khám trực tiếp"]')).not.toBeNull();
    expect(todayCard.className).toContain('border-sky-400');

    const thursdayCard = getDayCard('Thứ Năm');
    expect(thursdayCard).not.toHaveAttribute('aria-disabled');
    expect(thursdayCard.className).not.toContain('opacity-60');
    expect(thursdayCard.querySelector('[title="Có ca khám trực tiếp"]')).not.toBeNull();
  });

  it('does not disable an unparseable dayOfWeek (safe fallback)', () => {
    render(
      <DoctorWeeklySchedule
        schedule={[{ dayOfWeek: 'Ca sáng', hasAvailableSlot: true, statusTag: 'Đang nhận bệnh' }]}
      />,
    );

    const card = getDayCard('Ca sáng');
    expect(card).not.toHaveAttribute('aria-disabled');
    expect(card.className).not.toContain('opacity-60');
    expect(card.textContent).toContain('Đang nhận bệnh');
  });
});

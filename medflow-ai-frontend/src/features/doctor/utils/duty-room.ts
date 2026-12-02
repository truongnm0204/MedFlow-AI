import { HOSPITAL_TIME_ZONE } from '@/shared/lib/hospital-date';

const TIME_FORMATTER = new Intl.DateTimeFormat('vi-VN', {
  timeZone: HOSPITAL_TIME_ZONE,
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

function formatSlotTime(value: string | null | undefined): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return TIME_FORMATTER.format(date);
}

/** Trả về "09:00–11:30" theo giờ bệnh viện; null khi thiếu một trong hai mốc. */
export function formatDutyRoomSlot(
  slotStartsAt: string | null | undefined,
  slotEndsAt: string | null | undefined,
): string | null {
  const start = formatSlotTime(slotStartsAt);
  const end = formatSlotTime(slotEndsAt);
  if (!start || !end) return null;
  return `${start}–${end}`;
}

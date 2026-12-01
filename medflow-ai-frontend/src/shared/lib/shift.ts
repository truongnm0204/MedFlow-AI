import { HOSPITAL_TIME_ZONE } from './hospital-date';
import { getNow } from './server-clock';

export type ShiftCode = 'MORNING' | 'AFTERNOON' | 'OUTSIDE';

export interface ServerShift {
  code: ShiftCode;
  label: string;
  /** Khung giờ của ca, `null` khi ngoài giờ hành chính. */
  rangeLabel: string | null;
}

interface ShiftWindow {
  code: Exclude<ShiftCode, 'OUTSIDE'>;
  label: string;
  rangeLabel: string;
  startMinutes: number;
  endMinutes: number;
}

/** Ca theo giờ bệnh viện: sáng 07:30–11:30, chiều 13:30–16:30. */
const SHIFT_WINDOWS: readonly ShiftWindow[] = [
  {
    code: 'MORNING',
    label: 'Ca sáng',
    rangeLabel: '07:30 - 11:30',
    startMinutes: 7 * 60 + 30,
    endMinutes: 11 * 60 + 30,
  },
  {
    code: 'AFTERNOON',
    label: 'Ca chiều',
    rangeLabel: '13:30 - 16:30',
    startMinutes: 13 * 60 + 30,
    endMinutes: 16 * 60 + 30,
  },
];

const OUTSIDE_SHIFT: ServerShift = { code: 'OUTSIDE', label: 'Ngoài giờ', rangeLabel: null };

const HOSPITAL_TIME_FORMATTER = new Intl.DateTimeFormat('en-GB', {
  timeZone: HOSPITAL_TIME_ZONE,
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

function getHospitalMinutes(now: Date): number {
  const parts = HOSPITAL_TIME_FORMATTER.formatToParts(now);
  const hour = Number(parts.find((part) => part.type === 'hour')?.value ?? '0');
  const minute = Number(parts.find((part) => part.type === 'minute')?.value ?? '0');
  return hour * 60 + minute;
}

/** Suy ra ca hiện tại theo giờ server (múi giờ bệnh viện), không theo đồng hồ máy. */
export function resolveShift(now: Date = getNow()): ServerShift {
  const minutes = getHospitalMinutes(now);
  const window = SHIFT_WINDOWS.find(
    (candidate) => minutes >= candidate.startMinutes && minutes < candidate.endMinutes,
  );
  if (!window) return OUTSIDE_SHIFT;
  return { code: window.code, label: window.label, rangeLabel: window.rangeLabel };
}

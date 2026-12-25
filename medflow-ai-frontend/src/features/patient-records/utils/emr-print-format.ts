import type { PatientMedicalRecordVitalSigns } from '../types/patient-records.types';

/** Tuổi tròn năm tại thời điểm `atIso` (mặc định hôm nay); null khi thiếu/sai ngày sinh. */
export function calcAgeYears(
  dobIso: string | null | undefined,
  atIso?: string | null,
): number | null {
  if (!dobIso) return null;
  const dob = new Date(dobIso);
  const at = atIso ? new Date(atIso) : new Date();
  if (Number.isNaN(dob.getTime()) || Number.isNaN(at.getTime())) return null;
  let age = at.getFullYear() - dob.getFullYear();
  const beforeBirthday =
    at.getMonth() < dob.getMonth() ||
    (at.getMonth() === dob.getMonth() && at.getDate() < dob.getDate());
  if (beforeBirthday) age -= 1;
  return age >= 0 ? age : null;
}

function fmtNumber(value: number | null | undefined, digits = 1): string | null {
  if (value === null || value === undefined || Number.isNaN(value)) return null;
  return Number.isInteger(value) ? String(value) : value.toFixed(digits);
}

export interface PrintVitalCell {
  label: string;
  value: string;
}

/** 5 ô sinh hiệu theo mẫu SCR-PRT-01; thiếu số liệu hiển thị "—" (không bịa). */
export function buildPrintVitalCells(v: PatientMedicalRecordVitalSigns | null): PrintVitalCell[] {
  const bp =
    v?.bloodPressureLabel ??
    (v?.bpSystolicMmhg && v?.bpDiastolicMmhg ? `${v.bpSystolicMmhg}/${v.bpDiastolicMmhg}` : null);
  const pulse = fmtNumber(v?.pulseBpm, 0);
  const temp = fmtNumber(v?.temperatureC);
  const spo2 = fmtNumber(v?.spo2Percent, 0);
  const bmi = fmtNumber(v?.bmi);
  const bpDisplay = !bp ? '—' : /mmhg$/i.test(bp.trim()) ? bp.trim() : `${bp.trim()} mmHg`;
  return [
    { label: 'Huyết áp', value: bpDisplay },
    { label: 'Mạch', value: pulse ? `${pulse} l/p` : '—' },
    { label: 'Nhiệt độ', value: temp ? `${temp}°C` : '—' },
    { label: 'SpO2', value: spo2 ? `${spo2}%` : '—' },
    { label: 'BMI', value: bmi ?? '—' },
  ];
}

/** Ghép liều dùng & cách dùng cho một dòng thuốc từ các trường có sẵn. */
export function buildDoseText(item: {
  doseScheduleText: string | null;
  frequency: string | null;
  durationDays: number | null;
  administrationRoute: string | null;
  instructions: string | null;
}): string {
  const parts = [
    item.doseScheduleText ?? item.frequency,
    item.administrationRoute ? `Đường dùng: ${item.administrationRoute}` : null,
    item.durationDays ? `${item.durationDays} ngày` : null,
    item.instructions,
  ].filter((p): p is string => Boolean(p && p.trim()));
  return parts.length > 0 ? parts.join(' • ') : '—';
}

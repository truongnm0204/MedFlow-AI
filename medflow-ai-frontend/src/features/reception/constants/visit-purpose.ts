export type VisitPurpose = 'FIRST_VISIT' | 'FOLLOW_UP' | 'HEALTH_CHECKUP' | 'CONSULTATION';

export interface VisitPurposeOption {
  value: VisitPurpose;
  label: string;
}

/** BF-05 — mục đích lượt khám, khớp constants VisitPurposes của backend. */
export const VISIT_PURPOSE_OPTIONS: readonly VisitPurposeOption[] = [
  { value: 'FIRST_VISIT', label: 'Khám lần đầu' },
  { value: 'FOLLOW_UP', label: 'Tái khám' },
  { value: 'HEALTH_CHECKUP', label: 'Khám sức khỏe' },
  { value: 'CONSULTATION', label: 'Tư vấn' },
];

export const VISIT_PURPOSE_LABELS: Record<VisitPurpose, string> = {
  FIRST_VISIT: 'Khám lần đầu',
  FOLLOW_UP: 'Tái khám',
  HEALTH_CHECKUP: 'Khám sức khỏe',
  CONSULTATION: 'Tư vấn',
};

export function visitPurposeLabel(raw?: string | null): string {
  if (!raw) return '';
  return VISIT_PURPOSE_LABELS[raw.toUpperCase() as VisitPurpose] ?? raw;
}

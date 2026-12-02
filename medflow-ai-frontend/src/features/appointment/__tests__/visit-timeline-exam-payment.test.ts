import { describe, expect, it } from 'vitest';

import type { VisitTimelineStageDto } from '../types/visit-timeline.types';
import {
  groupTimelineStages,
  resolveClusterId,
  resolveShortLabel,
} from '../utils/visit-timeline-groups';

function stage(
  code: string,
  label: string,
  state: VisitTimelineStageDto['state'] = 'UPCOMING',
): VisitTimelineStageDto {
  return {
    code,
    label,
    state,
    startedAt: null,
    completedAt: null,
    location: null,
    note: null,
    diagnostics: [],
  };
}

describe('visit timeline — EXAM_PAYMENT_PENDING', () => {
  it('gộp vào cụm Tiếp nhận với nhãn ngắn "Trả phí khám"', () => {
    expect(resolveClusterId('EXAM_PAYMENT_PENDING')).toBe('INTAKE');
    expect(resolveShortLabel(stage('EXAM_PAYMENT_PENDING', 'Chờ thanh toán phí khám'))).toBe(
      'Trả phí khám',
    );

    const clusters = groupTimelineStages([
      stage('CHECKED_IN', 'Check-in', 'DONE'),
      stage('EXAM_PAYMENT_PENDING', 'Chờ thanh toán phí khám', 'CURRENT'),
    ]);
    expect(clusters).toHaveLength(1);
    expect(clusters[0]?.id).toBe('INTAKE');
  });

  it('mã lạ rơi vào cụm Khác, không crash', () => {
    expect(resolveClusterId('SOME_FUTURE_STEP')).toBe('OTHER');
    expect(resolveShortLabel(stage('SOME_FUTURE_STEP', 'Bước mới'))).toBe('Bước mới');
  });
});

import { describe, expect, it } from 'vitest';

import {
  CONSULTATION_WORKSPACE_AWAITING_RESULTS_MOCK,
  CONSULTATION_WORKSPACE_IN_PROGRESS_MOCK,
  CONSULTATION_WORKSPACE_RETURN_IN_PROGRESS_MOCK,
} from '../data/consultation-workspace-mock';
import { resolveWorkbenchStep } from '../utils/workbench-step';

function withOrder(status: string, queueStatus: string) {
  const workspace = structuredClone(CONSULTATION_WORKSPACE_IN_PROGRESS_MOCK);
  const order = CONSULTATION_WORKSPACE_AWAITING_RESULTS_MOCK.clinicalContext.diagnosticOrders?.[0];
  if (!order) throw new Error('Mock AWAITING_RESULTS phải có order CLS');
  workspace.clinicalContext.diagnosticOrders = [{ ...structuredClone(order), status, queueStatus }];
  workspace.clinicalContext.diagnosticSummary = {
    ...workspace.clinicalContext.diagnosticSummary,
    totalQueueEntries: 0,
    openQueueEntries: 0,
    completedQueueEntries: 0,
    allMandatoryResultsReady: status !== 'ORDERED',
    mandatoryPendingCount: status === 'ORDERED' ? 1 : 0,
  };
  return workspace;
}

describe('resolveWorkbenchStep', () => {
  it('đưa ca mới IN_PROGRESS chưa chỉ định CLS về bước 1 Khám, bất kể timeline cũ', () => {
    const fresh = structuredClone(CONSULTATION_WORKSPACE_IN_PROGRESS_MOCK);

    expect(resolveWorkbenchStep(fresh, 'EXAM_1')).toBe(1);
    expect(resolveWorkbenchStep(fresh, 'WAITING_RESULT')).toBe(1);
    expect(resolveWorkbenchStep(fresh, null)).toBe(1);
  });

  it('giữ bước kết luận cho ca RETURN_CONSULTATION kể cả khi chưa có order CLS', () => {
    const returning = structuredClone(CONSULTATION_WORKSPACE_RETURN_IN_PROGRESS_MOCK);
    returning.clinicalContext.diagnosticOrders = [];

    expect(resolveWorkbenchStep(returning, 'RETURN_CONSULTATION')).toBe(4);
    expect(resolveWorkbenchStep(returning, null)).toBe(4);
  });

  it('ca đã có order CLS vẫn suy bước theo dữ liệu CLS', () => {
    expect(resolveWorkbenchStep(withOrder('ORDERED', 'WAITING'), 'EXAM_1')).toBe(3);
  });

  it('CLS đã hoãn hoặc vé đã đóng không còn giữ bước 3', () => {
    expect(resolveWorkbenchStep(withOrder('DEFERRED', 'WAITING'), 'CLS_PAYMENT')).toBe(2);
    expect(resolveWorkbenchStep(withOrder('ORDERED', 'DEFERRED'), 'WAITING_RESULT')).toBe(2);
  });
});

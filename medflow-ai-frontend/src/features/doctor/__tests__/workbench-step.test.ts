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

/** Ca khám mới IN_PROGRESS không CLS, CHƯA lưu khám lần nào (chưa revision, chưa xác nhận). */
function unsavedExamNoCls() {
  const workspace = structuredClone(CONSULTATION_WORKSPACE_IN_PROGRESS_MOCK);
  workspace.clinicalContext.medicalRecordId = null;
  workspace.clinicalContext.medicalRecordStatus = 'NOT_CREATED';
  workspace.clinicalContext.currentRevisionNo = null;
  workspace.clinicalContext.isConfirmed = false;
  workspace.clinicalContext.diagnoses = [];
  workspace.allowedActions = workspace.allowedActions.map((action) =>
    action.id === 'record-diagnosis'
      ? { ...action, enabled: false, disabledReason: 'Chưa có dữ liệu để thực hiện' }
      : action,
  );
  return workspace;
}

describe('resolveWorkbenchStep', () => {
  it('đưa ca không CLS revision 1 ĐÃ có nội dung khám/sinh hiệu (đã lưu) thẳng tới bước 4', () => {
    const opening = structuredClone(CONSULTATION_WORKSPACE_IN_PROGRESS_MOCK);

    expect(resolveWorkbenchStep(opening, 'EXAM_1')).toBe(4);
    expect(resolveWorkbenchStep(opening, 'WAITING_RESULT')).toBe(4);
    expect(resolveWorkbenchStep(opening, null)).toBe(4);
  });

  it('đưa ca không CLS đã lưu khám xác nhận revision 2 (kịch bản visit 3014) thẳng tới bước 4', () => {
    const saved = structuredClone(CONSULTATION_WORKSPACE_IN_PROGRESS_MOCK);
    saved.clinicalContext.currentRevisionNo = 2;
    saved.clinicalContext.isConfirmed = true;

    expect(resolveWorkbenchStep(saved, 'EXAM_1')).toBe(4);
    expect(resolveWorkbenchStep(saved, 'WAITING_RESULT')).toBe(4);
    expect(resolveWorkbenchStep(saved, null)).toBe(4);
  });

  it('đưa ca mới không CLS CHƯA lưu khám về bước 1 Khám (kể cả khi record-diagnosis bị khoá)', () => {
    const unsaved = unsavedExamNoCls();

    expect(resolveWorkbenchStep(unsaved, 'EXAM_1')).toBe(1);
    expect(resolveWorkbenchStep(unsaved, null)).toBe(1);
  });

  it('đưa ca không CLS ĐÃ lưu khám (revision 2, record-diagnosis enabled) tới bước 4 Kết luận', () => {
    const saved = unsavedExamNoCls();
    saved.clinicalContext.medicalRecordId = 801;
    saved.clinicalContext.medicalRecordStatus = 'DRAFT';
    saved.clinicalContext.currentRevisionNo = 2;
    saved.allowedActions = saved.allowedActions.map((action) =>
      action.id === 'record-diagnosis'
        ? { ...action, enabled: true, disabledReason: null }
        : action,
    );

    expect(resolveWorkbenchStep(saved, 'EXAM_1')).toBe(4);
    expect(resolveWorkbenchStep(saved, null)).toBe(4);
  });

  it('đưa ca không CLS có record-diagnosis enabled mà chưa có nội dung khám nào vẫn về bước 1', () => {
    const allowed = unsavedExamNoCls();
    allowed.allowedActions = allowed.allowedActions.map((action) =>
      action.id === 'record-diagnosis'
        ? { ...action, enabled: true, disabledReason: null }
        : action,
    );

    expect(resolveWorkbenchStep(allowed, 'EXAM_1')).toBe(1);
  });

  it('giữ bước 1 khi ca CALLED chưa mở phiên dù chưa lưu khám', () => {
    const called = unsavedExamNoCls();
    called.workspaceState = 'CALLED';

    expect(resolveWorkbenchStep(called, 'WAITING_EXAM')).toBe(1);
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

  it('ca RETURN_CONSULTATION không CLS đã lưu khám vẫn ở bước 4', () => {
    const returning = unsavedExamNoCls();
    returning.visit = { ...returning.visit, status: 'RETURN_CONSULTATION' };
    if (!returning.queue) throw new Error('mock must have queue');
    returning.queue = { ...returning.queue, queueType: 'RETURN_CONSULTATION' };
    returning.clinicalContext.currentRevisionNo = 2;
    returning.allowedActions = returning.allowedActions.map((action) =>
      action.id === 'record-diagnosis'
        ? { ...action, enabled: true, disabledReason: null }
        : action,
    );

    expect(resolveWorkbenchStep(returning, 'RETURN_CONSULTATION')).toBe(4);
    expect(resolveWorkbenchStep(returning, null)).toBe(4);
  });
});

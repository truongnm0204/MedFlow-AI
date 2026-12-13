import { describe, expect, it } from 'vitest';

import {
  deriveWorkbenchStep,
  pickWorkbenchPrimary,
  resolveWorkbenchDisabledReason,
  WORKBENCH_NO_DATA_REASON,
  workbenchStepState,
} from '../lib/diagnostic-workbench';
import type { DiagnosticQueueEntryItemDto } from '../types/diagnostic.types';

const baseEntry = {
  formattedQueueEntryId: 'QE-1',
  canReceive: false,
  canCall: false,
  canStart: false,
  canComplete: false,
  canSkip: false,
  canCancel: false,
  canRestore: false,
  allowedActions: [],
  disabledReason: null,
  ineligibleReason: null,
  blockedReason: null,
} as unknown as DiagnosticQueueEntryItemDto;

describe('diagnostic workbench step logic', () => {
  it.each([
    [{ queueStatus: 'READY' }, 'call'],
    [{ queueStatus: 'WAITING' }, 'call'],
    [{ queueStatus: 'CALLED' }, 'start'],
    [{ queueStatus: 'IN_PROGRESS' }, 'complete'],
    [{ queueStatus: 'COMPLETED', resultStatus: 'NONE' }, 'result'],
    [{ queueStatus: 'COMPLETED', resultStatus: 'DRAFT' }, 'verify'],
    [{ queueStatus: 'COMPLETED', resultStatus: 'PENDING_VERIFY' }, 'verify'],
  ])('derives step from %j', (input, expected) => {
    expect(deriveWorkbenchStep(input)).toBe(expected);
  });

  it('has exactly one CURRENT step when a step is active', () => {
    const states = ['call', 'start', 'complete', 'result', 'verify'].map((id) =>
      workbenchStepState(id as never, 'complete'),
    );
    expect(states.filter((state) => state === 'CURRENT')).toHaveLength(1);
  });

  it('returns no current step when result is finalized', () => {
    expect(deriveWorkbenchStep({ queueStatus: 'COMPLETED', resultStatus: 'FINALIZED' })).toBeNull();
    expect(deriveWorkbenchStep({ resultStatus: 'VERIFIED', isResultFinalized: true })).toBeNull();
  });

  it('uses the BE disabled reason, then falls back to the generic no-data reason', () => {
    const action = pickWorkbenchPrimary('call', baseEntry, null);
    expect(action?.kind).toBe('call');
    expect(resolveWorkbenchDisabledReason(action, { entry: baseEntry, order: null })).toBe(
      WORKBENCH_NO_DATA_REASON,
    );

    const withReason = {
      ...baseEntry,
      allowedActions: [
        {
          id: 'call',
          label: 'Gọi',
          ucCode: 'UC',
          enabled: false,
          disabledReason: 'Chưa thanh toán phí CLS.',
        },
      ],
    } as unknown as DiagnosticQueueEntryItemDto;
    expect(resolveWorkbenchDisabledReason(action, { entry: withReason, order: null })).toBe(
      'Chưa thanh toán phí CLS.',
    );
  });

  it('locks result entry when BE disables entering result', () => {
    const order = {
      canEnterResult: false,
      disabledReason: 'Thiếu kết quả thực hiện kỹ thuật.',
      resultStatus: 'NONE',
    } as never;
    expect(
      resolveWorkbenchDisabledReason(
        { kind: 'result', label: 'Nhập KQ + PDF' },
        {
          entry: baseEntry,
          order,
        },
      ),
    ).toBe('Thiếu kết quả thực hiện kỹ thuật.');
  });

  it('switches call primary action to confirm when orderStatus is ORDERED', () => {
    const orderedEntry = {
      ...baseEntry,
      orderCode: 'ORD-202612-0001',
      orderStatus: 'ORDERED',
      status: 'WAITING',
      canCall: false,
      ineligibleReason: 'Phiếu chỉ định cận lâm sàng chưa được xác nhận.',
      isPaymentSettled: true,
    } as unknown as DiagnosticQueueEntryItemDto;

    const action = pickWorkbenchPrimary('call', orderedEntry, null);
    expect(action).toEqual({ kind: 'confirm', label: 'Xác nhận phiếu chỉ định' });
    expect(
      resolveWorkbenchDisabledReason(action, {
        entry: orderedEntry,
        order: null,
        busyReason: 'Điểm đang phục vụ: A001 • Nguyễn Văn B',
      }),
    ).toBeNull();

    const confirmedAction = pickWorkbenchPrimary(
      'call',
      {
        ...orderedEntry,
        orderStatus: 'CONFIRMED',
        canCall: true,
      } as unknown as DiagnosticQueueEntryItemDto,
      null,
    );
    expect(confirmedAction).toEqual({ kind: 'call', label: 'Gọi bệnh nhân' });
  });

  it('disables confirm action when payment is unsettled or orderCode is missing', () => {
    const unpaidEntry = {
      ...baseEntry,
      orderCode: 'ORD-202612-0002',
      orderStatus: 'ORDERED',
      isPaymentSettled: false,
      blockedReason: 'UNPAID_DIAGNOSTIC_FEE',
    } as unknown as DiagnosticQueueEntryItemDto;

    const action = pickWorkbenchPrimary('call', unpaidEntry, null);
    expect(action?.kind).toBe('confirm');
    expect(resolveWorkbenchDisabledReason(action, { entry: unpaidEntry, order: null })).toBe(
      'Chưa thanh toán phí CLS',
    );

    const noOrderCodeEntry = {
      ...baseEntry,
      orderStatus: 'ORDERED',
    } as unknown as DiagnosticQueueEntryItemDto;
    expect(resolveWorkbenchDisabledReason(action, { entry: noOrderCodeEntry, order: null })).toBe(
      WORKBENCH_NO_DATA_REASON,
    );
  });
});

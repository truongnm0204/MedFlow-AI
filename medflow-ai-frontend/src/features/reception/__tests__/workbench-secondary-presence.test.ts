import { describe, expect, it, vi } from 'vitest';

import type {
  ExaminationQueueEntryDto,
  ServicePointQueueDto,
} from '../types/examination-queue.types';
import type { SecondaryActionContext } from '../types/workbench.types';
import { entryActions } from '../utils/workbench-secondary-queue';

const SERVICE_POINT: ServicePointQueueDto = {
  servicePointId: 'sp-1',
  servicePointName: 'Điểm khám 1',
  roomCode: 'P102',
  roomName: 'Phòng khám Nội 102',
  departmentName: 'Khoa Nội',
  doctorName: 'BS. Test',
  isActive: true,
  currentServingTicketNo: null,
  nextTicketNo: null,
  waitingCount: 1,
  inProgressCount: 0,
  completedCount: 0,
  skippedCount: 0,
  entries: [],
};

function buildEntry(overrides: Partial<ExaminationQueueEntryDto> = {}): ExaminationQueueEntryDto {
  return {
    id: 'q-return-1',
    date: '2026-12-03',
    queueNumber: 12,
    ticketNo: 'R012',
    servingOrder: 1,
    visitCode: 'VIS-20261203-0001',
    patientName: 'Nguyễn Văn A',
    patientCode: 'BN-001',
    visitType: 'SCHEDULED',
    servicePointId: 'sp-1',
    roomCode: 'P102',
    roomName: 'Phòng khám Nội 102',
    departmentName: 'Khoa Nội',
    doctorName: 'BS. Test',
    status: 'WAITING',
    priority: 'NORMAL',
    queueType: 'RETURN_CONSULTATION',
    presenceStatus: 'NOT_ARRIVED',
    arrivalClass: 'ON_TIME_OR_GRACE',
    scheduledAt: null,
    checkedInAt: '08:00',
    calledAt: null,
    startedAt: null,
    blockedReason: null,
    isExaminationFeePaid: true,
    ...overrides,
  };
}

function buildContext(): SecondaryActionContext & {
  dialogs: unknown[];
} {
  const dialogs: unknown[] = [];
  return {
    dialogs,
    canManageQueue: true,
    canCollectCash: true,
    canAssignVisit: true,
    openDialog: (dialog) => {
      dialogs.push(dialog);
    },
    onWalkIn: vi.fn(),
    onCallNext: vi.fn(),
  };
}

describe('workbench entryActions — xác nhận có mặt lượt quay lại', () => {
  it('lượt RETURN_CONSULTATION chưa xác nhận có mặt → có hành động Xác nhận có mặt mở dialog confirm-presence', () => {
    const context = buildContext();
    const actions = entryActions(buildEntry({ presenceConfirmed: false }), SERVICE_POINT, context);
    const action = actions.find((item) => item.label === 'Xác nhận có mặt');
    expect(action).toBeDefined();
    expect(action?.disabledReason ?? null).toBeNull();
    action?.onSelect();
    expect(context.dialogs).toHaveLength(1);
    const dialog = context.dialogs[0] as {
      kind: string;
      entryId: string;
      target: { visitCode: string; ticketNo: string | null; roomCode: string | null };
    };
    expect(dialog.kind).toBe('confirm-presence');
    expect(dialog.entryId).toBe('q-return-1');
    expect(dialog.target.visitCode).toBe('VIS-20261203-0001');
    expect(dialog.target.ticketNo).toBe('R012');
    expect(dialog.target.roomCode).toBe('P102');
  });

  it('lượt RETURN_CONSULTATION đã xác nhận → không hiện hành động Xác nhận có mặt', () => {
    const context = buildContext();
    const actions = entryActions(buildEntry({ presenceConfirmed: true }), SERVICE_POINT, context);
    expect(actions.find((item) => item.label === 'Xác nhận có mặt')).toBeUndefined();
  });

  it('lượt thường (không RETURN_CONSULTATION) → không hiện hành động Xác nhận có mặt', () => {
    const context = buildContext();
    const actions = entryActions(
      buildEntry({ queueType: 'EXAMINATION', presenceStatus: 'NOT_ARRIVED' }),
      SERVICE_POINT,
      context,
    );
    expect(actions.find((item) => item.label === 'Xác nhận có mặt')).toBeUndefined();
  });

  it('legacy payload thiếu presenceConfirmed → fallback presenceStatus khác PRESENT vẫn hiện', () => {
    const context = buildContext();
    const entry = buildEntry({ presenceStatus: 'NOT_ARRIVED' });
    delete entry.presenceConfirmed;
    const actions = entryActions(entry, SERVICE_POINT, context);
    expect(actions.find((item) => item.label === 'Xác nhận có mặt')).toBeDefined();
  });

  it('legacy payload presenceStatus PRESENT → không hiện hành động', () => {
    const context = buildContext();
    const entry = buildEntry({ presenceStatus: 'PRESENT' });
    delete entry.presenceConfirmed;
    const actions = entryActions(entry, SERVICE_POINT, context);
    expect(actions.find((item) => item.label === 'Xác nhận có mặt')).toBeUndefined();
  });
});

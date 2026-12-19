import { describe, expect, it, vi } from 'vitest';

import type { ExaminationQueueEntryDto } from '../types/examination-queue.types';
import type { SecondaryActionContext } from '../types/workbench.types';
import { resolveQueuePrimaryAction } from '../utils/workbench-actions';
import { entryActions } from '../utils/workbench-secondary-queue';

function buildEntry(overrides: Partial<ExaminationQueueEntryDto> = {}): ExaminationQueueEntryDto {
  return {
    id: 'q-unrouted-1',
    date: '2026-12-20',
    queueNumber: 5,
    ticketNo: 'W005',
    servingOrder: 1,
    visitCode: 'VIS-20261220-0005',
    patientName: 'Trần Thị B',
    patientCode: 'BN-005',
    visitType: 'WALK_IN',
    servicePointId: '',
    roomCode: '',
    roomName: '',
    departmentName: 'Khoa Nội',
    doctorName: 'BS. Test',
    status: 'WAITING',
    priority: 'NORMAL',
    queueType: 'EXAMINATION',
    presenceStatus: 'PRESENT',
    arrivalClass: 'ON_TIME_OR_GRACE',
    scheduledAt: null,
    checkedInAt: '08:00',
    calledAt: null,
    startedAt: null,
    blockedReason: null,
    isExaminationFeePaid: true,
    ...overrides,
  } as ExaminationQueueEntryDto;
}

function buildContext(): SecondaryActionContext & { dialogs: unknown[] } {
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

describe('lượt chưa phân buồng — nút chính', () => {
  it('servicePointId rỗng → nút chính là "Phân buồng khám" mở được (intent assign-room, không bị khoá)', () => {
    const action = resolveQueuePrimaryAction(buildEntry({ servicePointId: '' }));
    expect(action.label).toBe('Phân buồng khám');
    expect(action.disabledReason ?? null).toBeNull();
    expect(action.intent).toEqual({ kind: 'assign-room' });
  });

  it('đã phân buồng → nút chính trở lại "Gọi bệnh nhân" theo status WAITING', () => {
    const action = resolveQueuePrimaryAction(buildEntry({ servicePointId: 'sp-1' }));
    expect(action.label).toBe('Gọi bệnh nhân');
    expect(action.intent).toEqual({ kind: 'queue-status', targetStatus: 'CALLED' });
  });

  it('lượt COMPLETED chưa phân buồng không bị đổi nút (tra cứu lịch sử)', () => {
    const action = resolveQueuePrimaryAction(
      buildEntry({ servicePointId: '', status: 'COMPLETED' }),
    );
    expect(action.intent.kind).toBe('none');
  });
});

describe('lượt chưa phân buồng — menu Thao tác khác', () => {
  it('có mục "Phân buồng khám" mở dialog assign-room đúng visitIdOrCode kể cả khi không có servicePoint', () => {
    const context = buildContext();
    const entry = buildEntry({ servicePointId: '' });
    const actions = entryActions(entry, null, context);
    const action = actions.find((item) => item.label === 'Phân buồng khám');
    expect(action).toBeDefined();
    expect(action?.disabledReason ?? null).toBeNull();

    action?.onSelect();
    expect(context.dialogs).toHaveLength(1);
    const dialog = context.dialogs[0] as {
      kind: string;
      target: { visitIdOrCode: string; patientCode: string; patientName: string };
    };
    expect(dialog.kind).toBe('assign-room');
    expect(dialog.target.visitIdOrCode).toBe('VIS-20261220-0005');
    expect(dialog.target.patientCode).toBe('BN-005');
    expect(dialog.target.patientName).toBe('Trần Thị B');
  });
});

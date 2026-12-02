import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { WorkbenchCaseHeader } from '../components/workbench-case-header';
import { WorkbenchQueuePanel } from '../components/workbench-queue-panel';
import { CONSULTATION_WORKSPACE_CALLED_MOCK } from '../data/consultation-workspace-mock';
import type { DoctorAssignedQueueEntryDto } from '../types/doctor-assigned-queue.types';
import type { ConsultationWorkspaceResponseDto } from '../types/consultation-workspace.types';

function makeEntry(
  overrides: Partial<DoctorAssignedQueueEntryDto> = {},
): DoctorAssignedQueueEntryDto {
  return {
    id: 'dq-001',
    queueNumber: 1,
    ticketNo: 'A001',
    servingOrder: 1,
    visitCode: 'VIS-2026-0001',
    patientName: 'Bệnh nhân A',
    patientCode: 'BN-2026-0001',
    visitType: 'SCHEDULED',
    servicePointId: 'sp-room-101',
    roomCode: 'P.101',
    roomName: 'Phòng khám 101',
    departmentName: 'Khoa Nội',
    doctorName: 'BS. A',
    status: 'WAITING',
    priority: 'NORMAL',
    queueType: 'EXAMINATION',
    presenceStatus: 'PRESENT',
    arrivalClass: 'ON_TIME_OR_GRACE',
    scheduledAt: '08:00',
    checkedInAt: '07:50',
    calledAt: null,
    startedAt: null,
    blockedReason: null,
    isEligible: true,
    isAppointmentProtected: false,
    isBackfilled: false,
    backfillReason: null,
    queueGroup: 'ELIGIBLE',
    ineligibleReason: null,
    ...overrides,
  };
}

function renderPanel(entry: DoctorAssignedQueueEntryDto) {
  const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <WorkbenchQueuePanel entries={[entry]} selectedVisitCode="" onSelect={vi.fn()} />
    </QueryClientProvider>,
  );
}

function makeWorkspace(
  overrides: Partial<NonNullable<ConsultationWorkspaceResponseDto['queue']>>,
): ConsultationWorkspaceResponseDto {
  const workspace = structuredClone(CONSULTATION_WORKSPACE_CALLED_MOCK);
  if (!workspace.queue) throw new Error('Mock workspace must include a queue context');
  workspace.queue = { ...workspace.queue, ...overrides };
  return workspace;
}

function renderHeader(workspace: ConsultationWorkspaceResponseDto) {
  return render(<WorkbenchCaseHeader workspace={workspace} onOpenJourney={vi.fn()} />);
}

describe('WorkbenchQueuePanel examination fee badge', () => {
  it('shows "Chưa trả phí khám" when isExaminationFeePaid is false', () => {
    renderPanel(makeEntry({ isExaminationFeePaid: false }));

    expect(screen.getByText('Chưa trả phí khám')).toBeInTheDocument();
    expect(screen.queryByText('Còn nợ phí khám')).toBeNull();
  });

  it('hides the fee badge when isExaminationFeePaid is true', () => {
    renderPanel(makeEntry({ isExaminationFeePaid: true, unpaidAmount: 500000 }));

    expect(screen.queryByText('Chưa trả phí khám')).toBeNull();
    expect(screen.queryByText('Còn nợ phí khám')).toBeNull();
  });

  it('hides the fee badge when the field is absent', () => {
    renderPanel(makeEntry());

    expect(screen.queryByText('Chưa trả phí khám')).toBeNull();
    expect(screen.queryByText('Còn nợ phí khám')).toBeNull();
  });

  it('falls back to "Còn nợ phí khám" when the flag is null and unpaidAmount is positive', () => {
    renderPanel(makeEntry({ isExaminationFeePaid: null, unpaidAmount: 250000 }));

    expect(screen.getByText('Còn nợ phí khám')).toBeInTheDocument();
    expect(screen.queryByText('Chưa trả phí khám')).toBeNull();
  });

  it('shows no badge when the flag is null and unpaidAmount is zero', () => {
    renderPanel(makeEntry({ isExaminationFeePaid: null, unpaidAmount: 0 }));

    expect(screen.queryByText('Chưa trả phí khám')).toBeNull();
    expect(screen.queryByText('Còn nợ phí khám')).toBeNull();
  });
});

describe('WorkbenchCaseHeader examination fee badge', () => {
  it('shows "Chưa trả phí khám" when the queue flag is false', () => {
    renderHeader(makeWorkspace({ isExaminationFeePaid: false }));

    expect(screen.getByText('Chưa trả phí khám')).toBeInTheDocument();
  });

  it('hides the fee badge when the queue flag is true or absent', () => {
    const { unmount } = renderHeader(makeWorkspace({ isExaminationFeePaid: true }));
    expect(screen.queryByText('Chưa trả phí khám')).toBeNull();
    unmount();

    renderHeader(makeWorkspace({}));
    expect(screen.queryByText('Chưa trả phí khám')).toBeNull();
    expect(screen.queryByText('Còn nợ phí khám')).toBeNull();
  });

  it('falls back to "Còn nợ phí khám" when the queue flag is null and unpaidAmount is positive', () => {
    renderHeader(makeWorkspace({ isExaminationFeePaid: null, unpaidAmount: 250000 }));

    expect(screen.getByText('Còn nợ phí khám')).toBeInTheDocument();
  });
});

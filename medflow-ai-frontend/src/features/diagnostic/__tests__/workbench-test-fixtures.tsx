import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { vi } from 'vitest';

import { deriveWorkbenchStep, pickWorkbenchPrimary } from '../lib/diagnostic-workbench';
import { buildWorkbenchCaseView } from '../lib/diagnostic-workbench-case';
import type {
  DiagnosticQueueEntryItemDto,
  DiagnosticResultEntryItemDto,
} from '../types/diagnostic.types';

import { useDiagnosticWorkbenchQueue } from '../hooks/use-diagnostic-workbench-queue';
import { useDiagnosticWorkbenchCase } from '../hooks/use-diagnostic-workbench-case';
import { DiagnosticWorkbenchPage } from '../pages/diagnostic-workbench-page';

export const caseState = { disabledReason: null as string | null };

export function Probe() {
  const location = useLocation();
  return <div data-testid="location-probe">{location.pathname + location.search}</div>;
}

export function entry(
  overrides: Partial<DiagnosticQueueEntryItemDto>,
): DiagnosticQueueEntryItemDto {
  return {
    formattedQueueEntryId: 'QE-1',
    orderCode: 'ORD-1',
    ticketNo: 'A001',
    patientName: 'Nguyễn Văn A',
    patientCode: 'PAT-1',
    patientGenderLabel: 'Nam',
    patientAge: 30,
    serviceName: 'Xét nghiệm máu',
    roomName: 'Phòng XN 1',
    servicePointName: 'Điểm XN 1',
    status: 'CALLED',
    statusLabel: 'Đã gọi',
    orderStatus: 'IN_PROGRESS',
    resultStatus: 'NONE',
    priorityLabel: 'Bình thường',
    orderingDoctorName: 'BS. Lê',
    visitCode: 'VIS-1',
    canCall: true,
    canReceive: false,
    canStart: true,
    canComplete: false,
    canSkip: true,
    canCancel: true,
    canRestore: false,
    allowedActions: [],
    disabledReason: null,
    ineligibleReason: null,
    blockedReason: null,
    ...overrides,
  } as DiagnosticQueueEntryItemDto;
}

export const E1 = entry({});
export const E2 = entry({
  formattedQueueEntryId: 'QE-2',
  orderCode: 'ORD-2',
  ticketNo: 'A002',
  patientName: 'Trần Thị B',
  status: 'READY',
  statusLabel: 'Sẵn sàng',
  canStart: false,
  canCall: true,
});

export function queueMock(overrides: Record<string, unknown> = {}) {
  return {
    user: { fullName: 'CN. Lê Hoàng Minh' },
    assignmentQuery: { isPending: false, isError: false, error: null },
    isAssigned: true,
    assignedPoints: [{ id: '201', label: 'Phòng XN 1' }],
    effectivePointId: 'ALL',
    activeTab: 'ready',
    page: 1,
    keyword: '',
    boardQuery: {
      isPending: false,
      isError: false,
      isFetching: false,
      error: null,
      data: { total: 2, pageSize: 20, departmentName: 'Khoa XN', facilityName: 'BV Demo' },
      refetch: vi.fn(),
    },
    buckets: [],
    entries: [E1, E2],
    allEntries: [E1, E2],
    verifyItems: [] as DiagnosticResultEntryItemDto[],
    verifyQuery: {
      isPending: false,
      error: null,
      data: { summary: { pendingVerificationCount: 0 } },
      refetch: vi.fn(),
    },
    canWriteResult: false,
    tabs: [
      { id: 'ready', label: 'Sẵn sàng', count: 1 },
      { id: 'waiting', label: 'Chờ tiếp nhận', count: 1 },
      { id: 'history', label: 'Lịch sử', count: 0 },
    ],
    pointCount: () => undefined,
    allPointsCount: 2,
    setPoint: vi.fn(),
    setTab: vi.fn(),
    setPage: vi.fn(),
    setKeyword: vi.fn(),
    ...overrides,
  };
}

export function renderWorkbench(
  queue: Record<string, unknown>,
  initialEntry = '/diagnostic/workbench',
) {
  vi.mocked(useDiagnosticWorkbenchQueue).mockReturnValue(queue as never);
  vi.mocked(useDiagnosticWorkbenchCase).mockImplementation((options) => {
    const selected = options.selectedEntry;
    const step = deriveWorkbenchStep({
      queueStatus: selected?.status,
      orderStatus: selected?.orderStatus,
      resultStatus: selected?.resultStatus,
    });
    return {
      detailQuery: { data: null, isFetching: false, error: null, refetch: vi.fn() },
      activeOrder: null,
      caseView: buildWorkbenchCaseView(selected, null),
      step,
      primary: pickWorkbenchPrimary(step, selected, selected?.resultStatus),
      disabledReason: caseState.disabledReason,
      hasResult: false,
      isBusy: false,
      actionError: null,
      actionNotice: null,
      reasonModal: null,
      setReasonModal: vi.fn(),
      enterResult: vi.fn(),
      updateResult: vi.fn(),
      runReasonAction: vi.fn(),
      restoreTurn: vi.fn(),
      handlePrimary: vi.fn(),
    } as never;
  });

  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <DiagnosticWorkbenchPage />
        <Probe />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

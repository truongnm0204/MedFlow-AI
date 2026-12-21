import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AxiosError } from 'axios';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AppRouter } from '@/app/router/app-router';
import { useAuthStore } from '@/features/auth/store/auth.store';
import { ACCESS_TOKEN_KEY } from '@/shared/lib/auth-storage';
import { apiClient } from '@/shared/lib/axios';

import {
  CONSULTATION_WORKSPACE_AWAITING_RESULTS_MOCK,
  CONSULTATION_WORKSPACE_CALLED_MOCK,
  CONSULTATION_WORKSPACE_IN_PROGRESS_MOCK,
  CONSULTATION_WORKSPACE_RETURN_IN_PROGRESS_MOCK,
  resolveMockConsultationWorkspace,
} from '../data/consultation-workspace-mock';
import { DOCTOR_ASSIGNED_QUEUE_MOCK } from '../data/doctor-assigned-queue-mock';
import { DoctorWorkbenchPage } from '../pages/doctor-workbench-page';

const TIMELINE_MOCK = {
  visitCode: 'VIS-2026-0212',
  visitStatus: 'IN_PROGRESS',
  stages: [
    { code: 'CHECKED_IN', label: 'Check-in', state: 'DONE' },
    { code: 'EXAM_1', label: 'Khám lần 1', state: 'CURRENT' },
    { code: 'CONCLUSION_PRESCRIBE', label: 'Kết luận', state: 'UPCOMING' },
  ],
  isTerminal: false,
};

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location-probe">{location.pathname + location.search}</div>;
}

function authenticateAsDoctor() {
  localStorage.setItem(ACCESS_TOKEN_KEY, 'jwt-doctor');
  useAuthStore.setState({
    user: {
      id: 12,
      email: 'doctor01@medflow.test',
      fullName: 'BS. CKII Nguyễn Văn Hùng',
      roles: ['DOCTOR'],
      patientCode: null,
    },
    accessToken: 'jwt-doctor',
    refreshToken: 'rtok-doctor',
    isAuthenticated: true,
  });
}

function mockWorkbenchApi(overrides?: (url: string) => unknown) {
  return vi.spyOn(apiClient, 'get').mockImplementation(async (url) => {
    const raw = String(url);
    const override = overrides?.(raw);
    if (override !== undefined) return { data: override };
    if (raw === '/doctor/assigned-queue') return { data: DOCTOR_ASSIGNED_QUEUE_MOCK };
    if (raw.startsWith('/doctor/visits/') && raw.endsWith('/timeline')) {
      return { data: TIMELINE_MOCK };
    }
    if (raw.startsWith('/doctor/consultation/')) {
      const code = decodeURIComponent(raw.split('/').pop() ?? '');
      return { data: resolveMockConsultationWorkspace(code) };
    }
    throw new AxiosError('Unmocked endpoint', 'ERR_NETWORK');
  });
}

function renderWorkbench(initialEntry = '/doctor/workbench') {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <Routes>
          <Route path="/doctor/workbench" element={<DoctorWorkbenchPage />} />
          <Route
            path="/doctor/visits/:visitIdOrCode/medical-history"
            element={<div>history</div>}
          />
        </Routes>
        <LocationProbe />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('DoctorWorkbenchPage (U1)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    useAuthStore.setState({
      user: null,
      accessToken: null,
      refreshToken: null,
      isAuthenticated: false,
    });
    authenticateAsDoctor();
  });

  it('marks exactly one step as current and shows the selected patient', async () => {
    mockWorkbenchApi();
    renderWorkbench();

    expect(await screen.findByRole('heading', { name: 'Nguyễn Văn An' })).toBeInTheDocument();
    const currentSteps = document.querySelectorAll('[aria-current="step"]');
    expect(currentSteps).toHaveLength(1);
    expect(currentSteps[0]).toHaveTextContent(/Khám|Chỉ định CLS|Chờ kết quả|Kết luận|Ký/);
  });

  it('shows the BE disabled reason on the primary action', async () => {
    const blockedCalled = structuredClone(CONSULTATION_WORKSPACE_CALLED_MOCK);
    blockedCalled.allowedActions = blockedCalled.allowedActions.map((action) =>
      action.id === 'open-consultation'
        ? { ...action, enabled: false, disabledReason: 'Phòng đang bận' }
        : action,
    );
    mockWorkbenchApi((url) =>
      url === '/doctor/consultation/VIS-2026-0213' ? blockedCalled : undefined,
    );
    renderWorkbench();

    await screen.findByRole('heading', { name: 'Nguyễn Văn An' });
    fireEvent.click(screen.getByRole('button', { name: 'Chọn ca A013 của Trần Thị Bích' }));

    expect(await screen.findByRole('heading', { name: 'Trần Thị Bích' })).toBeInTheDocument();
    expect(await screen.findByTestId('next-action-disabled-reason')).toHaveTextContent(
      'Phòng đang bận',
    );
  });

  it('shows Bắt đầu khám for a CALLED return consultation that already has revisions', async () => {
    // Regression CLS-RETURN-OPEN: lượt RETURN_CONSULTATION được gọi (CALLED) đã có
    // currentRevisionNo >= 1 từ lần khám trước — nút mở phiên vẫn phải hiện ở bước dẫn (4/5).
    const returnCalled = structuredClone(CONSULTATION_WORKSPACE_CALLED_MOCK);
    returnCalled.visit = {
      ...returnCalled.visit,
      status: 'RETURN_CONSULTATION',
      statusLabel: 'Khám kết luận',
    };
    if (!returnCalled.queue) throw new Error('mock must have queue');
    returnCalled.queue = { ...returnCalled.queue, queueType: 'RETURN_CONSULTATION' };
    returnCalled.clinicalContext = {
      ...returnCalled.clinicalContext,
      currentRevisionNo: 2,
      medicalRecordStatus: 'DRAFT',
    };
    mockWorkbenchApi((url) => {
      if (url === '/doctor/consultation/VIS-2026-0213') return returnCalled;
      if (url === '/doctor/visits/VIS-2026-0213/timeline') {
        return {
          ...TIMELINE_MOCK,
          stages: [
            { code: 'EXAM_1', label: 'Khám lần 1', state: 'DONE' },
            { code: 'CLS', label: 'Cận lâm sàng', state: 'DONE' },
            { code: 'RETURN_CONSULTATION', label: 'Khám kết luận', state: 'CURRENT' },
          ],
        };
      }
      return undefined;
    });
    renderWorkbench();

    await screen.findByRole('heading', { name: 'Nguyễn Văn An' });
    fireEvent.click(screen.getByRole('button', { name: 'Chọn ca A013 của Trần Thị Bích' }));

    expect(await screen.findByRole('heading', { name: 'Trần Thị Bích' })).toBeInTheDocument();
    const primary = await screen.findByRole('button', { name: 'Bắt đầu khám' });
    expect(primary).toBeEnabled();
  });

  it('changes the case panel without changing the route', async () => {
    mockWorkbenchApi();
    renderWorkbench();

    await screen.findByRole('heading', { name: 'Nguyễn Văn An' });
    fireEvent.click(screen.getByRole('button', { name: 'Chọn ca A013 của Trần Thị Bích' }));

    expect(await screen.findByRole('heading', { name: 'Trần Thị Bích' })).toBeInTheDocument();
    expect(screen.getByTestId('location-probe')).toHaveTextContent('/doctor/workbench');
  });

  it('keeps secondary actions in the Khác menu with a generic reason when no API exists', async () => {
    mockWorkbenchApi();
    renderWorkbench();

    await screen.findByRole('heading', { name: 'Nguyễn Văn An' });
    fireEvent.click(screen.getByRole('button', { name: 'Khác' }));

    expect(screen.getByRole('menuitem', { name: 'Qua lượt' })).toBeDisabled();
    expect(screen.getByRole('menuitem', { name: 'Chuyển phòng' })).toBeDisabled();
    expect(
      screen.getByText(/Chưa có dữ liệu để thực hiện cho các thao tác chưa có API/),
    ).toBeInTheDocument();
  });

  it('opens the patient drawer with the journey strip and full timeline link', async () => {
    mockWorkbenchApi();
    renderWorkbench();

    await screen.findByRole('heading', { name: 'Nguyễn Văn An' });
    fireEvent.click(screen.getByRole('button', { name: 'Xem lộ trình' }));

    const drawer = await screen.findByTestId('patient-drawer');
    expect(await within(drawer).findByTestId('patient-journey-strip')).toBeInTheDocument();
    expect(within(drawer).getByRole('link', { name: /Mở lộ trình đầy đủ/ })).toHaveAttribute(
      'href',
      '/doctor/visits/VIS-2026-0212/timeline',
    );
  });

  it('redirects the old consultation route to the workbench and keeps the visit query', async () => {
    mockWorkbenchApi();
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/doctor/consultation/VIS-2026-0212?from=old']}>
          <AppRouter />
          <LocationProbe />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('location-probe')).toHaveTextContent(
        '/doctor/workbench?visit=VIS-2026-0212&from=old',
      );
    });
    expect(await screen.findByRole('heading', { name: 'Bàn khám bác sĩ' })).toBeInTheDocument();
  });

  it('advances from step 4 (Kết luận) to step 5 (Ký) when clicking Ký & hoàn tất (#1027)', async () => {
    mockWorkbenchApi((url) => {
      if (url === '/doctor/visits/VIS-2026-0218/timeline') {
        return {
          ...TIMELINE_MOCK,
          visitCode: 'VIS-2026-0218',
          stages: [
            { code: 'EXAM_1', label: 'Khám lần 1', state: 'DONE' },
            { code: 'CLS', label: 'Cận lâm sàng', state: 'DONE' },
            { code: 'RETURN_CONSULTATION', label: 'Khám kết luận', state: 'CURRENT' },
          ],
        };
      }
      return undefined;
    });
    renderWorkbench('/doctor/workbench?visit=VIS-2026-0218');

    expect(await screen.findByRole('heading', { name: 'Lê Hoàng Nam' })).toBeInTheDocument();
    expect(document.querySelector('[aria-current="step"]')).toHaveTextContent('Kết luận & kê đơn');

    const signButton = screen.getByRole('button', { name: 'Ký & hoàn tất' });
    expect(signButton).toBeEnabled();
    fireEvent.click(signButton);

    await waitFor(() => {
      expect(screen.getByTestId('workbench-step-sign')).toHaveAttribute('aria-pressed', 'true');
    });
    expect(
      screen.getByRole('heading', { name: 'Hoàn tất lượt khám & Khóa hồ sơ bệnh án' }),
    ).toBeInTheDocument();

    // Nút sticky chữ thường mở form hoàn tất; khi form mở nó biến mất, chỉ còn nút submit trong form.
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận hoàn tất & khóa bệnh án' }));
    expect(
      await screen.findByRole('form', { name: 'Biểu mẫu hoàn tất lượt khám' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Xác nhận hoàn tất & Khóa bệnh án' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Xác nhận hoàn tất & khóa bệnh án' })).toBeNull();
  });

  it('keeps Ký & hoàn tất disabled at step 4 when BE blocks complete-visit (#1027)', async () => {
    const blockedReturn = structuredClone(CONSULTATION_WORKSPACE_RETURN_IN_PROGRESS_MOCK);
    blockedReturn.allowedActions = blockedReturn.allowedActions.map((action) =>
      action.id === 'complete-visit'
        ? {
            ...action,
            enabled: false,
            disabledReason:
              'Chưa thể hoàn tất lượt khám khi chưa xác nhận lại chẩn đoán cuối cùng sau chỉ định cận lâm sàng bắt buộc mới.',
          }
        : action,
    );
    mockWorkbenchApi((url) => {
      if (url === '/doctor/consultation/VIS-2026-0218') return blockedReturn;
      if (url === '/doctor/visits/VIS-2026-0218/timeline') {
        return {
          ...TIMELINE_MOCK,
          visitCode: 'VIS-2026-0218',
          stages: [
            { code: 'EXAM_1', label: 'Khám lần 1', state: 'DONE' },
            { code: 'CLS', label: 'Cận lâm sàng', state: 'DONE' },
            { code: 'RETURN_CONSULTATION', label: 'Khám kết luận', state: 'CURRENT' },
          ],
        };
      }
      return undefined;
    });
    renderWorkbench('/doctor/workbench?visit=VIS-2026-0218');

    expect(await screen.findByRole('heading', { name: 'Lê Hoàng Nam' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Ký & hoàn tất' })).toBeDisabled();
    expect(screen.getByTestId('next-action-disabled-reason')).toHaveTextContent(
      'Chưa thể hoàn tất lượt khám khi chưa xác nhận lại chẩn đoán cuối cùng sau chỉ định cận lâm sàng bắt buộc mới.',
    );
  });

  it('refetches consultation workspace stateVersion after calling a patient so Bắt đầu khám never sends stale expectedStateVersion (#1042)', async () => {
    let calledState = false;
    const waitingWorkspace = structuredClone(CONSULTATION_WORKSPACE_CALLED_MOCK);
    waitingWorkspace.workspaceState = 'WAITING';
    if (!waitingWorkspace.queue) throw new Error('mock must have queue');
    waitingWorkspace.queue = { ...waitingWorkspace.queue, status: 'WAITING', stateVersion: 1 };

    const calledWorkspace = structuredClone(CONSULTATION_WORKSPACE_CALLED_MOCK);
    if (!calledWorkspace.queue) throw new Error('mock must have queue');
    calledWorkspace.queue = { ...calledWorkspace.queue, status: 'CALLED', stateVersion: 2 };

    const openWorkspace = structuredClone(
      resolveMockConsultationWorkspace(waitingWorkspace.visit.visitCode),
    );

    const queueSnapshot = structuredClone(DOCTOR_ASSIGNED_QUEUE_MOCK);
    const firstSp = queueSnapshot.servicePoints[0];
    if (!firstSp) throw new Error('mock must have servicePoint');
    const waitingEntry = firstSp.entries.find(
      (e) => e.visitCode === waitingWorkspace.visit.visitCode,
    );
    if (!waitingEntry) throw new Error('mock must have matching entry');
    waitingEntry.status = 'READY';
    waitingEntry.queueGroup = 'ELIGIBLE';
    waitingEntry.isExaminationFeePaid = true;

    mockWorkbenchApi((url) => {
      if (url === '/doctor/assigned-queue') {
        if (calledState) {
          const updated = structuredClone(queueSnapshot);
          const entry = updated.servicePoints[0]?.entries.find(
            (e) => e.visitCode === waitingWorkspace.visit.visitCode,
          );
          if (entry) {
            entry.status = 'CALLED';
            entry.queueGroup = 'CALLED';
          }
          return updated;
        }
        return queueSnapshot;
      }
      if (url === `/doctor/consultation/${waitingWorkspace.visit.visitCode}`) {
        return calledState ? calledWorkspace : waitingWorkspace;
      }
      return undefined;
    });

    const postSpy = vi.spyOn(apiClient, 'post').mockImplementation(async (url) => {
      if (url === `/queue-entries/${waitingEntry.id}/call`) {
        calledState = true;
        return {
          data: {
            ticketNo: waitingEntry.ticketNo,
            room: { id: 1, code: waitingEntry.roomCode, name: waitingEntry.roomName },
            calledEntry: { ...waitingEntry, status: 'CALLED', queueGroup: 'CALLED' },
          },
        };
      }
      if (url === `/doctor/consultation/${waitingWorkspace.visit.visitCode}/open`) {
        return { data: openWorkspace };
      }
      throw new AxiosError('Unmocked POST', 'ERR_NETWORK');
    });

    renderWorkbench();

    await screen.findByRole('heading', { name: 'Nguyễn Văn An' });
    fireEvent.click(screen.getByRole('button', { name: 'Chọn ca A013 của Trần Thị Bích' }));
    await screen.findByRole('heading', { name: waitingWorkspace.patient.fullName });

    fireEvent.click(
      screen.getByRole('button', {
        name: `Gọi bệnh nhân ${waitingEntry.patientName} (phiếu ${waitingEntry.ticketNo})`,
      }),
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Xác nhận gọi' }));

    const startBtn = await screen.findByRole('button', { name: 'Bắt đầu khám' });
    await waitFor(() => {
      expect(startBtn).toBeEnabled();
    });

    fireEvent.click(startBtn);

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith(
        `/doctor/consultation/${waitingWorkspace.visit.visitCode}/open`,
        expect.objectContaining({ expectedStateVersion: 2 }),
      );
    });
  });

  it('immediately updates workspace status, timeline, and handoff banner after clicking Bàn giao đi làm CLS even with alias ?visit= query (#1052)', async () => {
    let handedOff = false;
    const inProgress = structuredClone(CONSULTATION_WORKSPACE_IN_PROGRESS_MOCK);
    inProgress.clinicalContext.diagnosticOrders = [
      {
        orderId: 901,
        orderCode: 'DIA-2026-0901',
        visitId: inProgress.visit.visitId,
        visitCode: inProgress.visit.visitCode,
        orderingDoctorId: 12,
        orderingDoctorCode: 'DOC-001',
        orderingDoctorName: 'BS. CKII Nguyễn Văn Hùng',
        serviceId: 5,
        serviceCode: 'DIA-CBC',
        serviceName: 'Công thức máu',
        category: 'LABORATORY',
        unitPrice: 90000,
        requiresResultVerification: false,
        queueEntryId: null,
        formattedQueueEntryId: null,
        ticketNo: null,
        queueNumber: null,
        queueStatus: null,
        servicePointId: 3,
        servicePointName: 'Phòng xét nghiệm 1',
        roomId: 5,
        roomCode: 'RM-005',
        roomName: 'Phòng xét nghiệm',
        priority: 'NORMAL',
        status: 'ORDERED',
        requiredForConclusion: true,
        instruction: null,
        orderedAt: '2026-11-07T08:10:00',
        confirmedAt: null,
        isResultFinalized: false,
      },
    ];

    const awaiting = structuredClone(CONSULTATION_WORKSPACE_AWAITING_RESULTS_MOCK);
    awaiting.visit = {
      ...inProgress.visit,
      status: 'AWAITING_RESULTS',
      statusLabel: 'Chờ kết quả cận lâm sàng',
    };
    awaiting.patient = inProgress.patient;
    awaiting.queue = inProgress.queue
      ? { ...inProgress.queue, status: 'COMPLETED', queueGroup: 'COMPLETED' }
      : null;
    awaiting.clinicalContext = {
      ...inProgress.clinicalContext,
      diagnosticOrders: inProgress.clinicalContext.diagnosticOrders.map((order) => ({
        ...order,
        ticketNo: 'C001',
        queueNumber: 1,
        queueStatus: 'WAITING',
      })),
    };

    const getSpy = mockWorkbenchApi((url) => {
      if (
        url === '/doctor/consultation/vis-212' ||
        url === `/doctor/consultation/${inProgress.visit.visitCode}`
      ) {
        return handedOff ? awaiting : inProgress;
      }
      if (url === `/doctor/consultation/${inProgress.visit.visitCode}/diagnostic-orders`) {
        return {
          visitId: inProgress.visit.visitId,
          visitCode: inProgress.visit.visitCode,
          visitStatus: handedOff ? 'AWAITING_RESULTS' : 'IN_PROGRESS',
          services: [],
          existingOrders: handedOff
            ? awaiting.clinicalContext.diagnosticOrders
            : inProgress.clinicalContext.diagnosticOrders,
        };
      }
      if (url.startsWith('/doctor/visits/') && url.endsWith('/timeline')) {
        return handedOff
          ? {
              ...TIMELINE_MOCK,
              visitStatus: 'AWAITING_RESULTS',
              stages: [
                { code: 'CHECKED_IN', label: 'Check-in', state: 'DONE' },
                { code: 'CLS_IN_PROGRESS', label: 'Chờ kết quả CLS', state: 'CURRENT' },
              ],
            }
          : TIMELINE_MOCK;
      }
      return undefined;
    });

    const postSpy = vi.spyOn(apiClient, 'post').mockImplementation(async (url) => {
      if (url === `/doctor/consultation/${inProgress.visit.visitCode}/handoff-to-diagnostic`) {
        handedOff = true;
        return { data: awaiting };
      }
      throw new AxiosError('Unmocked POST', 'ERR_NETWORK');
    });

    renderWorkbench('/doctor/workbench?visit=vis-212&step=diagnostic');

    expect(await screen.findByText('Đang khám lâm sàng')).toBeInTheDocument();
    const handoffBtn = await screen.findByRole('button', { name: 'Bàn giao đi làm CLS' });
    const timelineCallsBefore = getSpy.mock.calls.filter(([u]) =>
      String(u).endsWith('/timeline'),
    ).length;

    fireEvent.click(handoffBtn);

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith(
        `/doctor/consultation/${inProgress.visit.visitCode}/handoff-to-diagnostic`,
        expect.any(Object),
      );
    });

    expect(await screen.findByText('Chờ kết quả cận lâm sàng')).toBeInTheDocument();
    expect(
      await screen.findByText(
        'Đã bàn giao bệnh nhân sang phòng cận lâm sàng để lấy số thứ tự và thực hiện CLS.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Bàn giao đi làm CLS' })).toBeNull();
    expect(await screen.findByText('Số CLS: C001')).toBeInTheDocument();
    await waitFor(() => {
      const timelineCallsAfter = getSpy.mock.calls.filter(([u]) =>
        String(u).endsWith('/timeline'),
      ).length;
      expect(timelineCallsAfter).toBeGreaterThan(timelineCallsBefore);
    });
  });

  it('immediately updates workspace status and primary action after clicking Bắt đầu khám when URL uses alias ?visit=vis-xxxx (#1054)', async () => {
    let opened = false;
    const calledReturn = structuredClone(CONSULTATION_WORKSPACE_RETURN_IN_PROGRESS_MOCK);
    calledReturn.workspaceState = 'CALLED';
    calledReturn.canEditClinical = false;
    calledReturn.allowedActions = CONSULTATION_WORKSPACE_CALLED_MOCK.allowedActions;
    calledReturn.visit = {
      ...calledReturn.visit,
      visitId: 2226,
      visitCode: 'VIS-202612-2226',
      status: 'CALLED',
      statusLabel: 'Đã gọi vào phòng',
    };
    if (!calledReturn.queue) throw new Error('mock must have queue');
    calledReturn.queue = {
      ...calledReturn.queue,
      queueType: 'RETURN_CONSULTATION',
      status: 'CALLED',
      queueGroup: 'CALLED',
      stateVersion: 3,
    };

    const openedReturn = structuredClone(CONSULTATION_WORKSPACE_RETURN_IN_PROGRESS_MOCK);
    openedReturn.workspaceState = 'IN_PROGRESS';
    openedReturn.canEditClinical = true;
    openedReturn.visit = {
      ...calledReturn.visit,
      status: 'RETURN_CONSULTATION',
      statusLabel: 'Đang kết luận chẩn đoán',
    };
    openedReturn.queue = {
      ...calledReturn.queue,
      status: 'IN_PROGRESS',
      queueGroup: 'IN_PROGRESS',
      stateVersion: 4,
    };

    const getSpy = mockWorkbenchApi((url) => {
      if (url === '/doctor/assigned-queue') {
        const snapshot = structuredClone(DOCTOR_ASSIGNED_QUEUE_MOCK);
        const firstEntry = snapshot.servicePoints[0]?.entries[0];
        if (snapshot.servicePoints[0] && firstEntry) {
          snapshot.servicePoints[0].entries = [
            {
              ...firstEntry,
              id: openedReturn.queue!.formattedQueueEntryId,
              visitCode: 'VIS-202612-2226',
              patientName: calledReturn.patient.fullName,
              patientCode: calledReturn.patient.patientCode,
              ticketNo: calledReturn.queue!.ticketNo,
              queueNumber: calledReturn.queue!.queueNumber,
              queueType: 'RETURN_CONSULTATION',
              status: opened ? 'IN_PROGRESS' : 'CALLED',
              queueGroup: opened ? 'IN_PROGRESS' : 'CALLED',
              presenceStatus: 'PRESENT',
              priority: 'NORMAL',
              isEligible: true,
              blockedReason: null,
              scheduledAt: '2026-12-15T09:00:00',
            },
          ];
        }
        return snapshot;
      }
      if (
        url === '/doctor/consultation/vis-2226' ||
        url === '/doctor/consultation/VIS-202612-2226'
      ) {
        return opened ? openedReturn : calledReturn;
      }
      if (url.startsWith('/doctor/visits/') && url.endsWith('/timeline')) {
        return {
          ...TIMELINE_MOCK,
          visitCode: 'VIS-202612-2226',
          visitStatus: opened ? 'RETURN_CONSULTATION' : 'CALLED',
          stages: [
            { code: 'CHECKED_IN', label: 'Check-in', state: 'DONE' },
            { code: 'CLS_IN_PROGRESS', label: 'CLS', state: 'DONE' },
            { code: 'CONCLUSION_PRESCRIBE', label: 'Kết luận', state: 'CURRENT' },
          ],
        };
      }
      return undefined;
    });

    const postSpy = vi.spyOn(apiClient, 'post').mockImplementation(async (url) => {
      if (url === '/doctor/consultation/VIS-202612-2226/open') {
        opened = true;
        return { data: openedReturn };
      }
      throw new AxiosError('Unmocked POST', 'ERR_NETWORK');
    });

    renderWorkbench('/doctor/workbench?visit=vis-2226');

    expect(await screen.findByText('Đã gọi vào phòng')).toBeInTheDocument();
    const startBtn = await screen.findByRole('button', { name: 'Bắt đầu khám' });
    await waitFor(() => {
      expect(startBtn).toBeEnabled();
    });
    const timelineCallsBefore = getSpy.mock.calls.filter(([u]) =>
      String(u).endsWith('/timeline'),
    ).length;

    fireEvent.click(startBtn);

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith(
        '/doctor/consultation/VIS-202612-2226/open',
        expect.objectContaining({ expectedStateVersion: 3 }),
      );
    });

    expect(await screen.findByText('Đang kết luận chẩn đoán')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Bắt đầu khám' })).toBeNull();
    expect(await screen.findByRole('button', { name: 'Ký & hoàn tất' })).toBeInTheDocument();
    await waitFor(() => {
      const timelineCallsAfter = getSpy.mock.calls.filter(([u]) =>
        String(u).endsWith('/timeline'),
      ).length;
      expect(timelineCallsAfter).toBeGreaterThan(timelineCallsBefore);
    });
  });

  it('immediately syncs revision, vitals, and primary CTA after clicking Lưu khám lâm sàng with ?visit=vis-xxxx (#1066)', async () => {
    let savedCount = 0;
    const initial = structuredClone(CONSULTATION_WORKSPACE_IN_PROGRESS_MOCK);
    initial.visit = {
      ...initial.visit,
      visitId: 2227,
      visitCode: 'VIS-202612-2227',
      status: 'IN_PROGRESS',
      statusLabel: 'Đang khám',
    };
    initial.clinicalContext = {
      ...initial.clinicalContext,
      currentRevisionNo: 1,
      vitalSigns: {
        bpSystolicMmhg: null,
        bpDiastolicMmhg: null,
        bloodPressureLabel: null,
        pulseBpm: null,
        temperatureC: null,
        spo2Percent: null,
        heightCm: null,
        weightKg: null,
        bmi: null,
      },
      diagnosticOrders: [],
    };
    initial.allowedActions = initial.allowedActions.map((action) =>
      action.id === 'create-diagnostic-order'
        ? {
            ...action,
            enabled: false,
            disabledReason: 'Vui lòng ghi nhận số liệu sinh hiệu trước khi chỉ định CLS.',
          }
        : action,
    );

    const afterFirstSave = structuredClone(initial);
    afterFirstSave.clinicalContext = {
      ...initial.clinicalContext,
      currentRevisionNo: 2,
      vitalSigns: {
        bpSystolicMmhg: 120,
        bpDiastolicMmhg: 80,
        bloodPressureLabel: '120/80 mmHg',
        pulseBpm: 72,
        temperatureC: 36.6,
        spo2Percent: 98,
        heightCm: 170,
        weightKg: 65,
        bmi: 22.5,
      },
    };
    afterFirstSave.allowedActions = initial.allowedActions.map((action) =>
      action.id === 'create-diagnostic-order'
        ? { ...action, enabled: true, disabledReason: null }
        : action,
    );

    const afterSecondSave = structuredClone(afterFirstSave);
    afterSecondSave.clinicalContext = {
      ...afterFirstSave.clinicalContext,
      currentRevisionNo: 3,
      vitalSigns: {
        ...afterFirstSave.clinicalContext.vitalSigns,
        pulseBpm: 75,
      },
    };

    mockWorkbenchApi((url) => {
      if (url === '/doctor/assigned-queue') {
        const snapshot = structuredClone(DOCTOR_ASSIGNED_QUEUE_MOCK);
        const firstEntry = snapshot.servicePoints[0]?.entries[0];
        if (snapshot.servicePoints[0] && firstEntry) {
          snapshot.servicePoints[0].entries = [
            {
              ...firstEntry,
              visitCode: 'VIS-202612-2227',
              status: 'IN_PROGRESS',
              queueGroup: 'IN_PROGRESS',
            },
          ];
        }
        return snapshot;
      }
      if (
        url === '/doctor/consultation/vis-2227' ||
        url === '/doctor/consultation/VIS-202612-2227'
      ) {
        if (savedCount === 0) return initial;
        return savedCount === 1 ? afterFirstSave : afterSecondSave;
      }
      if (url.startsWith('/doctor/visits/') && url.endsWith('/timeline')) {
        return { ...TIMELINE_MOCK, visitCode: 'VIS-202612-2227' };
      }
      return undefined;
    });

    const postSpy = vi.spyOn(apiClient, 'post').mockImplementation(async (url) => {
      if (url === '/doctor/consultation/VIS-202612-2227/clinical-examination') {
        savedCount += 1;
        return { data: savedCount === 1 ? afterFirstSave : afterSecondSave };
      }
      throw new AxiosError('Unmocked POST', 'ERR_NETWORK');
    });

    renderWorkbench('/doctor/workbench?visit=vis-2227');

    // Ca chưa lưu sinh hiệu → bước hiện tại là Khám, form ghi nhận mở sẵn ở bước này.
    await waitFor(() => {
      expect(document.querySelector('[aria-current="step"]')).toHaveTextContent('Khám');
    });
    expect(await screen.findByText(/Phiên bản #1/)).toBeInTheDocument();
    expect(screen.getByTestId('workbench-step-diagnostic')).toBeDisabled();

    fireEvent.change(screen.getByLabelText('Huyết áp tâm thu (mmHg)'), {
      target: { value: '120' },
    });
    fireEvent.change(screen.getByLabelText('Huyết áp tâm trương (mmHg)'), {
      target: { value: '80' },
    });
    fireEvent.change(screen.getByLabelText('Mạch (lần/phút)'), { target: { value: '72' } });
    fireEvent.click(screen.getByRole('button', { name: /Lưu khám lâm sàng/ }));

    await waitFor(() => {
      expect(postSpy).toHaveBeenNthCalledWith(
        1,
        '/doctor/consultation/VIS-202612-2227/clinical-examination',
        expect.objectContaining({ expectedRevisionNo: 1 }),
      );
    });

    await waitFor(() => {
      expect(screen.getByTestId('workbench-step-diagnostic')).toBeEnabled();
    });

    // Quay lại bước Khám: form đã mount sẵn nên hiện ngay Phiên bản #2, không cần mở form lại.
    fireEvent.click(screen.getByTestId('workbench-step-exam'));
    expect(await screen.findByText(/Phiên bản #2/)).toBeInTheDocument();

    // Lưu lần 2 phải gửi expectedRevisionNo: 2 (không gửi stale 1 gây revision_no mismatch)
    fireEvent.change(screen.getByLabelText('Mạch (lần/phút)'), { target: { value: '75' } });
    fireEvent.click(screen.getByRole('button', { name: /Lưu khám lâm sàng/ }));

    await waitFor(() => {
      expect(postSpy).toHaveBeenNthCalledWith(
        2,
        '/doctor/consultation/VIS-202612-2227/clinical-examination',
        expect.objectContaining({ expectedRevisionNo: 2 }),
      );
    });
    expect(await screen.findByText(/Phiên bản #3/)).toBeInTheDocument();
  });

  it('ca khám không CLS: sau khi lưu khám lâm sàng được tới bước Kết luận, không kẹt bước Khám, không hiện Chờ kết quả', async () => {
    let savedCount = 0;
    const unsaved = structuredClone(CONSULTATION_WORKSPACE_IN_PROGRESS_MOCK);
    unsaved.visit = {
      ...unsaved.visit,
      visitId: 3014,
      visitCode: 'VIS-202612-3014',
      status: 'IN_PROGRESS',
      statusLabel: 'Đang khám lâm sàng',
    };
    unsaved.clinicalContext = {
      ...unsaved.clinicalContext,
      medicalRecordId: 810,
      currentRevisionNo: 1,
      isConfirmed: false,
      vitalSigns: {
        bpSystolicMmhg: null,
        bpDiastolicMmhg: null,
        bloodPressureLabel: null,
        pulseBpm: null,
        temperatureC: null,
        spo2Percent: null,
        heightCm: null,
        weightKg: null,
        bmi: null,
      },
      diagnoses: [],
      clinicalConclusion: null,
      diagnosticOrders: [],
    };

    const savedExam = structuredClone(unsaved);
    savedExam.clinicalContext = {
      ...unsaved.clinicalContext,
      currentRevisionNo: 2,
      isConfirmed: true,
      vitalSigns: {
        bpSystolicMmhg: 120,
        bpDiastolicMmhg: 80,
        bloodPressureLabel: '120/80 mmHg',
        pulseBpm: 72,
        temperatureC: 36.6,
        spo2Percent: 98,
        heightCm: 170,
        weightKg: 65,
        bmi: 22.5,
      },
    };

    mockWorkbenchApi((url) => {
      if (url === '/doctor/assigned-queue') {
        const snapshot = structuredClone(DOCTOR_ASSIGNED_QUEUE_MOCK);
        const firstEntry = snapshot.servicePoints[0]?.entries[0];
        if (snapshot.servicePoints[0] && firstEntry) {
          snapshot.servicePoints[0].entries = [
            {
              ...firstEntry,
              visitCode: 'VIS-202612-3014',
              status: 'IN_PROGRESS',
              queueGroup: 'IN_PROGRESS',
            },
          ];
        }
        return snapshot;
      }
      if (
        url === '/doctor/consultation/vis-3014' ||
        url === '/doctor/consultation/VIS-202612-3014'
      ) {
        return savedCount === 0 ? unsaved : savedExam;
      }
      if (url.startsWith('/doctor/visits/') && url.endsWith('/timeline')) {
        return { ...TIMELINE_MOCK, visitCode: 'VIS-202612-3014' };
      }
      return undefined;
    });

    vi.spyOn(apiClient, 'post').mockImplementation(async (url) => {
      if (url === '/doctor/consultation/VIS-202612-3014/clinical-examination') {
        savedCount += 1;
        return { data: savedExam };
      }
      throw new AxiosError('Unmocked POST', 'ERR_NETWORK');
    });

    renderWorkbench('/doctor/workbench?visit=vis-3014');

    // Chưa lưu khám: bước hiện tại là Khám, bước Kết luận khoá.
    await waitFor(() => {
      expect(document.querySelector('[aria-current="step"]')).toHaveTextContent('Khám');
    });
    expect(screen.getByTestId('workbench-step-conclusion')).toBeDisabled();
    // Không CLS nào → không hiện bước Chờ kết quả.
    expect(screen.queryByTestId('workbench-step-results')).toBeNull();

    // Form khám mở sẵn ở bước Khám — điền sinh hiệu rồi lưu.
    fireEvent.change(await screen.findByLabelText('Huyết áp tâm thu (mmHg)'), {
      target: { value: '120' },
    });
    fireEvent.change(screen.getByLabelText('Huyết áp tâm trương (mmHg)'), {
      target: { value: '80' },
    });
    fireEvent.change(screen.getByLabelText('Mạch (lần/phút)'), { target: { value: '72' } });
    fireEvent.click(screen.getByRole('button', { name: /Lưu khám lâm sàng/ }));

    // Sau lưu khám: tiến thẳng bước 4 Kết luận & kê đơn (không kẹt bước 1), ô chẩn đoán hiện.
    await waitFor(() => {
      expect(document.querySelector('[aria-current="step"]')).toHaveTextContent(
        'Kết luận & kê đơn',
      );
    });
    expect(screen.getByTestId('workbench-step-conclusion')).toBeEnabled();
    expect(screen.getByTestId('workbench-step-exam')).toBeEnabled();
    expect(screen.getByTestId('workbench-step-diagnostic')).toBeEnabled();
    expect(screen.queryByTestId('workbench-step-results')).toBeNull();
    expect(await screen.findByLabelText(/Chọn bệnh chính \(ICD-10\)/i)).toBeInTheDocument();

    // Bác sĩ vẫn quay lại bước Khám xem/cập nhật sinh hiệu (form mở sẵn, hiện Phiên bản #2).
    fireEvent.click(screen.getByTestId('workbench-step-exam'));
    expect(await screen.findByText(/Phiên bản #2/)).toBeInTheDocument();
    expect(screen.getByTestId('workbench-step-exam')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByLabelText('Huyết áp tâm thu (mmHg)')).toHaveValue(120);
  });

  it('restores the sticky sign action when the complete-visit form is collapsed and hides it again when reopened', async () => {
    const signable = structuredClone(CONSULTATION_WORKSPACE_IN_PROGRESS_MOCK);
    signable.clinicalContext.diagnoses = signable.clinicalContext.diagnoses.map((diagnosis) =>
      diagnosis.isPrimary
        ? { ...diagnosis, status: 'CONFIRMED', confirmedAt: '2026-11-07T08:20:00' }
        : diagnosis,
    );
    mockWorkbenchApi((url) =>
      url === '/doctor/consultation/VIS-2026-0212' ? signable : undefined,
    );
    renderWorkbench('/doctor/workbench?visit=VIS-2026-0212&step=conclusion');

    expect(await screen.findByRole('heading', { name: 'Nguyễn Văn An' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Ký & hoàn tất' }));

    expect(
      await screen.findByRole('heading', { name: 'Hoàn tất lượt khám & Khóa hồ sơ bệnh án' }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận hoàn tất & khóa bệnh án' }));

    expect(
      await screen.findByRole('form', { name: 'Biểu mẫu hoàn tất lượt khám' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Xác nhận hoàn tất & Khóa bệnh án' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Xác nhận hoàn tất & khóa bệnh án' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Thu gọn biểu mẫu' }));
    expect(screen.queryByRole('form', { name: 'Biểu mẫu hoàn tất lượt khám' })).toBeNull();
    const stickyButton = await screen.findByRole('button', {
      name: 'Xác nhận hoàn tất & khóa bệnh án',
    });
    expect(stickyButton).toBeEnabled();
    fireEvent.click(stickyButton);

    expect(
      await screen.findByRole('form', { name: 'Biểu mẫu hoàn tất lượt khám' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Xác nhận hoàn tất & khóa bệnh án' })).toBeNull();
  });
});

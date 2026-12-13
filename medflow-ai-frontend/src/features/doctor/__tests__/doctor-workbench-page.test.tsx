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
  CONSULTATION_WORKSPACE_CALLED_MOCK,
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
    expect(screen.getByRole('button', { name: 'Xác nhận hoàn tất & khóa bệnh án' })).toBeEnabled();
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
});

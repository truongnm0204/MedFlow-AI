import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { AxiosError, type InternalAxiosRequestConfig } from 'axios';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useAuthStore } from '@/features/auth/store/auth.store';
import { apiClient } from '@/shared/lib/axios';

import { DIAGNOSTIC_DASHBOARD_MOCK } from '../data/diagnostic-mock-data';
import { DiagnosticDashboardPage } from '../pages/diagnostic-dashboard-page';

const ASSIGNED = {
  assignmentId: 1,
  isAssigned: true,
  servicePointId: 1,
  servicePointCode: 'SP-01',
  servicePointName: 'Phòng Xét nghiệm 1',
  roomId: 1,
  roomCode: 'XN-101',
  roomName: 'Phòng XN 101',
  roomLocation: 'Tầng 2',
  effectiveFrom: '2026-12-01T00:00:00Z',
  effectiveTo: '2026-12-31T00:00:00Z',
};

const UNASSIGNED = {
  assignmentId: null,
  isAssigned: false,
  servicePointId: null,
  servicePointCode: null,
  servicePointName: null,
  roomId: null,
  roomCode: null,
  roomName: null,
  roomLocation: null,
  effectiveFrom: null,
  effectiveTo: null,
};

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/diagnostic']}>
        <DiagnosticDashboardPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function mockAssignment(request: () => Promise<{ data: unknown }>) {
  vi.spyOn(apiClient, 'get').mockImplementation(async (url) => {
    if (url === '/diagnostic/me/assignment') return request();
    if (url === '/diagnostic/dashboard/summary') return { data: DIAGNOSTIC_DASHBOARD_MOCK };
    throw new Error(`Unmocked endpoint: ${String(url)}`);
  });
}

describe('DiagnosticRoomScope — phạm vi phòng CLS (PROVISIONAL)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    useAuthStore.setState({
      user: {
        id: 8,
        email: 'ktv.cls@medflow.test',
        fullName: 'Phan Kỹ Thuật',
        roles: ['DIAGNOSTIC_STAFF'],
        patientCode: null,
      },
      accessToken: 'tok',
      refreshToken: 'rtok',
      isAuthenticated: true,
    });
  });

  it('isAssigned=true: header hiện điểm dịch vụ, phòng và vị trí đang phụ trách', async () => {
    mockAssignment(async () => ({ data: ASSIGNED }));

    renderPage();

    expect(
      await screen.findByText(/Phòng đang phụ trách: Phòng Xét nghiệm 1 • Phòng XN 101 • Tầng 2/),
    ).toBeInTheDocument();
    expect(screen.queryByText('Chưa được phân công phòng CLS')).not.toBeInTheDocument();
  });

  it('isAssigned=false: báo chưa phân công và danh sách rỗng, không lộ dữ liệu toàn khoa', async () => {
    mockAssignment(async () => ({ data: UNASSIGNED }));

    renderPage();

    expect(await screen.findByText('Chưa được phân công phòng CLS')).toBeInTheDocument();
    expect(
      screen.getByText('Không tìm thấy chỉ định cận lâm sàng phù hợp với bộ lọc.'),
    ).toBeInTheDocument();
    expect(screen.queryByText('CLS-2026-0041')).not.toBeInTheDocument();
    expect(screen.queryByText('Nguyễn Văn An')).not.toBeInTheDocument();
  });

  it('lỗi tải assignment: hiện lỗi thật, không bịa phòng đang phụ trách', async () => {
    mockAssignment(async () => {
      throw new Error('Không tải được phân công phòng CLS');
    });

    renderPage();

    expect(await screen.findByText('Không tải được phân công phòng CLS')).toBeInTheDocument();
    expect(screen.queryByText(/Phòng đang phụ trách:/)).not.toBeInTheDocument();
  });

  it('assignment trả 404: banner lỗi + Thử lại, không hiện "Chưa được phân công"', async () => {
    const notFound = new AxiosError(
      'Request failed with status code 404',
      'ERR_BAD_REQUEST',
      undefined,
      undefined,
      {
        status: 404,
        statusText: 'Not Found',
        headers: {},
        config: { headers: {} } as InternalAxiosRequestConfig,
        data: undefined,
      },
    );
    mockAssignment(async () => {
      throw notFound;
    });

    renderPage();

    expect(await screen.findByText('Không tải được phạm vi phòng CLS')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Thử lại' })).toBeInTheDocument();
    expect(screen.queryByText('Chưa được phân công phòng CLS')).not.toBeInTheDocument();
    expect(screen.queryByText(/Phòng đang phụ trách:/)).not.toBeInTheDocument();
  });
});

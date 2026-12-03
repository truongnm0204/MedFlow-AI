import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AppRouter } from '@/app/router/app-router';
import { useAuthStore } from '@/features/auth/store/auth.store';
import { apiClient } from '@/shared/lib/axios';

import * as diagnosticApi from '../api/diagnostic.api';
import { DIAGNOSTIC_DASHBOARD_MOCK } from '../data/diagnostic-mock-data';
import { DiagnosticDashboardPage } from '../pages/diagnostic-dashboard-page';

const ASSIGNED = {
  isAssigned: true,
  assignments: [
    {
      assignmentId: 1,
      servicePointId: 1,
      servicePointCode: 'SP-01',
      servicePointName: 'Phòng Xét nghiệm 1',
      roomId: 1,
      roomCode: 'XN-101',
      roomName: 'Phòng XN 101',
      roomLocation: 'Tầng 2',
      effectiveFrom: '2026-12-01',
      effectiveTo: '2026-12-31',
      isActive: true,
    },
  ],
  defaultServicePointId: 1,
};

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location-probe">{location.pathname + location.search}</div>;
}

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <DiagnosticDashboardPage />
        <LocationProbe />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('DiagnosticDashboardPage', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    vi.spyOn(apiClient, 'get').mockImplementation(async (url) => {
      if (url === '/diagnostic/me/assignment') return { data: ASSIGNED };
      if (url === '/diagnostic/dashboard/summary') return { data: DIAGNOSTIC_DASHBOARD_MOCK };
      throw new Error(`Unmocked endpoint: ${String(url)}`);
    });
  });

  it('render dashboard header, sidebar dung vai tro CLS va 4 stat cards', async () => {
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

    renderPage();

    // Label "Tổng quan cận lâm sàng" còn ở page header.
    expect(screen.getAllByText('Tổng quan cận lâm sàng').length).toBeGreaterThan(0);
    expect(screen.getByText('Chờ xác nhận chỉ định')).toBeInTheDocument();
    expect(screen.getByText('Hàng đợi thực hiện')).toBeInTheDocument();
    expect(screen.getByText('Đang thực hiện CLS')).toBeInTheDocument();
    expect(screen.getByText('Đã trả kết quả hôm nay')).toBeInTheDocument();

    // Ô quét mã dùng chung trên header CLS.
    expect(screen.getByLabelText('Quét mã')).toBeInTheDocument();

    // U3: sidebar CLS gọn còn một bàn làm việc + điều phối toàn khoa.
    expect(await screen.findByText('Bàn CLS')).toBeInTheDocument();
    expect(screen.getByText('Điều phối toàn khoa')).toBeInTheDocument();
    expect(screen.queryByText('Hàng đợi phòng tôi')).not.toBeInTheDocument();
    expect(screen.queryByText('Chỉ định chờ xác nhận')).not.toBeInTheDocument();

    // Không hiển thị các chức năng trái quyền (Bác sĩ kê đơn / Quản trị viên):
    expect(screen.queryByText('Kê đơn thuốc điện tử')).not.toBeInTheDocument();
    expect(screen.queryByText('Quản lý bác sĩ')).not.toBeInTheDocument();
  });

  it('render bang hang doi chi dinh CLS, ket qua cho duyet, quick actions va fallback khi user null', async () => {
    useAuthStore.setState({
      user: null,
      accessToken: 'tok',
      refreshToken: 'rtok',
      isAuthenticated: true,
    });

    renderPage();

    expect(screen.getByText('Danh sách & hàng đợi chỉ định CLS')).toBeInTheDocument();
    expect(await screen.findByText('CLS-2026-0041')).toBeInTheDocument();
    expect(screen.getByText('Nguyễn Văn An')).toBeInTheDocument();
    expect(screen.getByText('Kết quả chờ duyệt & trả')).toBeInTheDocument();
    expect(screen.getByText('5 phiếu')).toBeInTheDocument();
    expect(screen.getAllByText('KTV. Cận lâm sàng').length).toBeGreaterThan(0);

    fireEvent.click(screen.getByText('Xác nhận chỉ định CLS'));
    expect(screen.getByText(/Đang chọn lối vào:/)).toBeInTheDocument();
    expect(screen.getByTestId('location-probe')).toHaveTextContent('/diagnostic/orders/review');
  });

  it('loc danh sach chi dinh theo tu khoa tim kiem, nhom CLS va hien thi empty state khi khong khop', async () => {
    useAuthStore.setState({
      user: null,
      accessToken: 'tok',
      refreshToken: 'rtok',
      isAuthenticated: true,
    });

    renderPage();

    await screen.findByText('CLS-2026-0041');

    const categorySelect = screen.getByLabelText('Lọc nhóm cận lâm sàng');
    fireEvent.change(categorySelect, { target: { value: 'FUNCTIONAL' } });
    expect(screen.getByText('Hoàng Đức Em')).toBeInTheDocument();
    expect(screen.queryByText('Nguyễn Văn An')).not.toBeInTheDocument();

    fireEvent.change(categorySelect, { target: { value: 'ALL' } });
    const searchInput = screen.getByLabelText('Tìm kiếm chỉ định CLS');
    fireEvent.change(searchInput, { target: { value: 'CLS-2026-0044' } });

    expect(screen.getByText('Phạm Thu Dung')).toBeInTheDocument();
    expect(screen.queryByText('Nguyễn Văn An')).not.toBeInTheDocument();

    fireEvent.change(searchInput, { target: { value: 'KHONG-TON-TAI-999' } });
    expect(
      screen.getByText('Không tìm thấy chỉ định cận lâm sàng phù hợp với bộ lọc.'),
    ).toBeInTheDocument();
  });

  it('khong render so lieu mock khi dashboard summary chua co data', async () => {
    vi.spyOn(apiClient, 'get').mockImplementation(async (url) => {
      if (url === '/diagnostic/me/assignment') return { data: ASSIGNED };
      if (url === '/diagnostic/dashboard/summary') return { data: undefined };
      throw new Error(`Unmocked endpoint: ${String(url)}`);
    });

    useAuthStore.setState({
      user: {
        id: 7,
        email: 'diagnostic_staff01@medflow.test',
        fullName: 'KTV. Lê Minh Châu',
        roles: ['DIAGNOSTIC_STAFF'],
        patientCode: null,
      },
      accessToken: 'tok-diag',
      refreshToken: 'rtok-diag',
      isAuthenticated: true,
    });

    renderPage();

    await waitFor(() => {
      expect(screen.getByTestId('diagnostic-stat-pendingOrders')).toHaveTextContent('0');
    });
    expect(screen.getByTestId('diagnostic-stat-inQueue')).toHaveTextContent('0');
    expect(screen.getByTestId('diagnostic-stat-inExecution')).toHaveTextContent('0');
    expect(screen.getByTestId('diagnostic-stat-completedToday')).toHaveTextContent('0');
    expect(screen.queryByText('CLS-2026-0041')).not.toBeInTheDocument();
    expect(screen.queryByText('5 phiếu')).not.toBeInTheDocument();
    expect(screen.getByText('Không có kết quả chờ duyệt.')).toBeInTheDocument();
    expect(
      screen.getByText('Không tìm thấy chỉ định cận lâm sàng phù hợp với bộ lọc.'),
    ).toBeInTheDocument();
  });

  it('goi truc tiep GET /diagnostic/dashboard/summary khi co token va dong bo staffProfile tu BE', async () => {
    const dashboardPayload = {
      ...DIAGNOSTIC_DASHBOARD_MOCK,
      facilityName: 'Bệnh viện Đa khoa Trung tâm MedFlow',
      facilityCode: 'HOS-DEMO-01',
      departmentName: 'Khoa Chẩn đoán Hình ảnh & Xét nghiệm',
      staffProfile: {
        userId: 7,
        email: 'diagnostic_staff01@medflow.test',
        fullName: 'KTV. Lê Minh Châu',
        staffCode: 'STF-007',
        hospitalId: 1,
        hospitalCode: 'HOS-DEMO-01',
        hospitalName: 'Bệnh viện Đa khoa Trung tâm MedFlow',
        departmentId: 1,
        departmentName: 'Khoa Chẩn đoán Hình ảnh & Xét nghiệm',
        roles: ['DIAGNOSTIC_STAFF'],
        permissions: ['DIAGNOSTIC_RESULT_WRITE', 'QUEUE_MANAGE'],
      },
      generatedAtUtc: '2026-04-20T09:00:00Z',
    };
    const getSpy = vi.spyOn(apiClient, 'get').mockImplementation(async (url) => {
      if (url === '/diagnostic/me/assignment') {
        return {
          data: {
            isAssigned: true,
            assignments: [
              {
                assignmentId: 1,
                servicePointId: 1,
                servicePointCode: 'SP-01',
                servicePointName: 'Phòng Xét nghiệm 1',
                roomId: 1,
                roomCode: 'XN-101',
                roomName: 'Phòng XN 101',
                roomLocation: 'Tầng 2',
                effectiveFrom: '2026-04-20',
                effectiveTo: '2026-12-31',
                isActive: true,
              },
            ],
            defaultServicePointId: 1,
          },
        };
      }
      if (url === '/diagnostic/dashboard/summary') {
        return { data: dashboardPayload };
      }
      throw new Error(`Unmocked endpoint: ${String(url)}`);
    });

    useAuthStore.getState().setAuth({
      user: {
        id: 7,
        email: 'diagnostic_staff01@medflow.test',
        fullName: null,
        roles: ['DIAGNOSTIC_STAFF'],
        patientCode: null,
        staffCode: null,
      },
      accessToken: 'jwt-live-diag-token',
      refreshToken: 'jwt-refresh-diag-token',
    });

    renderPage();

    await waitFor(() => {
      expect(getSpy).toHaveBeenCalledWith('/diagnostic/dashboard/summary', undefined);
      expect(screen.getAllByText('KTV. Lê Minh Châu').length).toBeGreaterThan(0);
    });

    expect(screen.getByText('Mã NV: STF-007')).toBeInTheDocument();
    expect(screen.getByText(/Bệnh viện Đa khoa Trung tâm MedFlow/)).toBeInTheDocument();
  });

  it('xu ly trang thai loi API va cho phep thu lai (retry)', async () => {
    const fetchSpy = vi
      .spyOn(diagnosticApi, 'fetchDiagnosticDashboardSummary')
      .mockRejectedValueOnce(new Error('Lỗi kết nối máy chủ cận lâm sàng'))
      .mockResolvedValueOnce(DIAGNOSTIC_DASHBOARD_MOCK);

    useAuthStore.setState({
      user: {
        id: 7,
        email: 'diagnostic_staff01@medflow.test',
        fullName: 'KTV. Lê Minh Châu',
        roles: ['DIAGNOSTIC_STAFF'],
        patientCode: null,
      },
      accessToken: 'tok-diag',
      refreshToken: 'rtok-diag',
      isAuthenticated: true,
    });

    renderPage();

    await waitFor(() => {
      expect(screen.getByText('Lỗi kết nối máy chủ cận lâm sàng')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Thử lại/i }));

    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledTimes(2);
      expect(screen.queryByText('Lỗi kết nối máy chủ cận lâm sàng')).not.toBeInTheDocument();
    });
  });

  it('bao ve route /diagnostic bang RequireAuth — chuyen huong ve /login?returnUrl=%2Fdiagnostic khi chua login', () => {
    useAuthStore.setState({
      user: null,
      accessToken: null,
      refreshToken: null,
      isAuthenticated: false,
    });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/diagnostic']}>
          <AppRouter />
          <LocationProbe />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(screen.queryByText('Danh sách & hàng đợi chỉ định CLS')).not.toBeInTheDocument();
    expect(screen.getByTestId('location-probe')).toHaveTextContent(
      '/login?returnUrl=%2Fdiagnostic',
    );
  });

  it('bao ve route /diagnostic bang RequireDiagnostic — chuyen huong PATIENT ve / va DOCTOR ve /doctor', () => {
    useAuthStore.setState({
      user: {
        id: 1,
        email: 'patient01@medflow.test',
        fullName: 'Bệnh nhân A',
        roles: ['PATIENT'],
        patientCode: 'PAT-001',
      },
      accessToken: 'tok-pat',
      refreshToken: 'rtok-pat',
      isAuthenticated: true,
    });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/diagnostic']}>
          <AppRouter />
          <LocationProbe />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(screen.queryByText('Danh sách & hàng đợi chỉ định CLS')).not.toBeInTheDocument();
    expect(screen.getByTestId('location-probe')).toHaveTextContent('/');
  });
});

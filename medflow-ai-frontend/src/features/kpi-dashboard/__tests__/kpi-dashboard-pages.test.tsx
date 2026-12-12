import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AxiosError, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios';
import type { ReactElement } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AppRouter } from '@/app/router/app-router';
import { useAuthStore } from '@/features/auth/store/auth.store';
import { apiClient } from '@/shared/lib/axios';

import { AdminKpiDashboardPage } from '../pages/admin-kpi-dashboard-page';
import { DoctorKpiDashboardPage } from '../pages/doctor-kpi-dashboard-page';
import { ReceptionKpiDashboardPage } from '../pages/reception-kpi-dashboard-page';
import { ADMIN_KPI_FIXTURE, DOCTOR_KPI_FIXTURE, RECEPTION_KPI_FIXTURE } from './kpi-fixtures';

function makeAxiosError(status: number, detail: string): AxiosError {
  const config = { headers: {} } as InternalAxiosRequestConfig;
  const response: AxiosResponse = {
    data: { detail },
    status,
    statusText: String(status),
    headers: {},
    config,
  };
  return new AxiosError(detail, `ERR_BAD_REQUEST_${status}`, config, {}, response);
}

function renderWithProviders(ui: ReactElement, initialEntries: string[] = ['/']) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={initialEntries}>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
}

function mockKpiGetByUrl(fixtures: Record<string, unknown>) {
  return vi.spyOn(apiClient, 'get').mockImplementation(async (url) => {
    const data = fixtures[String(url)];
    if (!data) throw new Error(`Unexpected GET ${String(url)}`);
    return { data };
  });
}

function statCardByLabel(label: string): HTMLElement {
  const card = screen.getByText(label).closest('[data-testid="kpi-stat-card"]');
  if (!(card instanceof HTMLElement)) throw new Error(`Missing stat card ${label}`);
  return card;
}

function setAuth(roles: string[], fullName: string) {
  useAuthStore.setState({
    user: {
      id: 12,
      email: 'kpi.user@medflow.test',
      fullName,
      roles,
      patientCode: null,
      staffCode: 'STF-012',
    },
    accessToken: 'tok-kpi',
    refreshToken: 'rtok-kpi',
    isAuthenticated: true,
  });
}

describe('Doctor KPI dashboard page', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    setAuth(['DOCTOR'], 'BS. Nguyễn Văn Hùng');
  });

  afterEach(() => vi.restoreAllMocks());

  it('renders period range, snapshot badges, documented units and 24 hourly points', async () => {
    const get = mockKpiGetByUrl({ '/doctor/kpi-dashboard': DOCTOR_KPI_FIXTURE });

    renderWithProviders(<DoctorKpiDashboardPage />);

    expect(await screen.findByText('Bệnh nhân được phân công')).toBeInTheDocument();

    expect(get).toHaveBeenCalledWith('/doctor/kpi-dashboard', {
      params: { period: 'DAY', date: expect.any(String) },
    });

    const assignedCard = statCardByLabel('Bệnh nhân được phân công');
    expect(within(assignedCard).getByText('12')).toBeInTheDocument();
    expect(within(assignedCard).getByText('bệnh nhân')).toBeInTheDocument();

    const waitingCard = statCardByLabel('Đang chờ tại phòng');
    expect(within(waitingCard).getByText('3')).toBeInTheDocument();
    expect(within(waitingCard).getByText('Hiện tại')).toBeInTheDocument();
    expect(within(waitingCard).getByText(/không phụ thuộc kỳ/)).toBeInTheDocument();

    const waitAverageCard = statCardByLabel('Thời gian chờ trung bình');
    expect(within(waitAverageCard).getByText('—')).toBeInTheDocument();
    expect(within(waitAverageCard).getByText('Chưa có mẫu trong kỳ')).toBeInTheDocument();
    expect(within(waitAverageCard).queryByText('0')).not.toBeInTheDocument();

    const identity = screen.getByTestId('kpi-doctor-identity');
    expect(within(identity).getByText(/BS\. Nguyễn Văn Hùng/)).toBeInTheDocument();
    expect(within(identity).getByText(/Bệnh viện MedFlow Hà Nội \(HOS-01\)/)).toBeInTheDocument();

    expect(screen.getByText('02/12/2026 – 02/12/2026')).toBeInTheDocument();
    expect(screen.getByText(/Cập nhật 02\/12\/2026 09:15 \(giờ server\)/)).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Tỷ lệ chỉ định CLS: 66,7%' })).toBeInTheDocument();
    expect(screen.getByText('2/3 lượt khám có chỉ định')).toBeInTheDocument();
    expect(screen.queryByText(/PROVISIONAL/)).not.toBeInTheDocument();

    const hourlyChart = screen.getByTestId('kpi-hourly-chart');
    expect(within(hourlyChart).getAllByTestId('kpi-hourly-bar')).toHaveLength(24);
    expect(
      within(hourlyChart).getByRole('group', {
        name: /Lượt khám bắt đầu theo giờ: 3 ca\/giờ trong 24 điểm giờ 00-23/,
      }),
    ).toBeInTheDocument();
  });

  it('refetches with WEEK and the selected anchor date', async () => {
    const get = mockKpiGetByUrl({ '/doctor/kpi-dashboard': DOCTOR_KPI_FIXTURE });
    renderWithProviders(<DoctorKpiDashboardPage />);
    await screen.findByText('Bệnh nhân được phân công');

    const initialDate = (screen.getByLabelText('Ngày neo KPI') as HTMLInputElement).value;
    fireEvent.click(screen.getByRole('button', { name: 'Tuần' }));

    await waitFor(() => {
      expect(get).toHaveBeenCalledWith('/doctor/kpi-dashboard', {
        params: { period: 'WEEK', date: initialDate },
      });
    });

    fireEvent.change(screen.getByLabelText('Ngày neo KPI'), {
      target: { value: '2026-11-30' },
    });

    await waitFor(() => {
      expect(get).toHaveBeenLastCalledWith('/doctor/kpi-dashboard', {
        params: { period: 'WEEK', date: '2026-11-30' },
      });
    });
  });

  it('shows an explicit error and no fake metrics when the endpoint is missing', async () => {
    vi.spyOn(apiClient, 'get').mockRejectedValue(makeAxiosError(404, 'Not Found'));

    renderWithProviders(<DoctorKpiDashboardPage />);

    expect(await screen.findByTestId('kpi-error-state')).toBeInTheDocument();
    expect(screen.getByText(/chưa sẵn sàng trên môi trường này/)).toBeInTheDocument();
    expect(screen.queryAllByTestId('kpi-stat-card')).toHaveLength(0);
    expect(screen.queryByTestId('kpi-hourly-chart')).not.toBeInTheDocument();
    expect(screen.queryByTestId('kpi-donut-card')).not.toBeInTheDocument();
  });
});

describe('Reception KPI dashboard page', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    setAuth(['RECEPTION'], 'Lê Thị Lễ Tân');
  });

  afterEach(() => vi.restoreAllMocks());

  it('renders slot/payment units, rate donuts and 24 check-in points', async () => {
    const get = mockKpiGetByUrl({ '/reception/kpi-dashboard': RECEPTION_KPI_FIXTURE });

    renderWithProviders(<ReceptionKpiDashboardPage />);

    expect(await screen.findByText('Tổng công suất slot')).toBeInTheDocument();

    expect(get).toHaveBeenCalledWith('/reception/kpi-dashboard', {
      params: { period: 'DAY', date: expect.any(String) },
    });

    const capacityCard = statCardByLabel('Tổng công suất slot');
    expect(within(capacityCard).getByText('5')).toBeInTheDocument();
    expect(within(capacityCard).getByText('chỗ')).toBeInTheDocument();

    const transactionCard = statCardByLabel('Số giao dịch');
    expect(within(transactionCard).getByText('3')).toBeInTheDocument();
    expect(within(transactionCard).getByText('giao dịch')).toBeInTheDocument();

    const totalCard = statCardByLabel('Tổng thu');
    expect(within(totalCard).getByText('1.349.000')).toBeInTheDocument();
    expect(within(totalCard).getByText('VND')).toBeInTheDocument();

    const earlyCard = statCardByLabel('Đến sớm');
    expect(within(earlyCard).getByText('lượt xếp hàng')).toBeInTheDocument();

    expect(screen.getByRole('img', { name: 'Tỷ lệ lấp đầy tiếp nhận: 80%' })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Tỷ lệ vắng: 25%' })).toBeInTheDocument();

    const hourlyChart = screen.getByTestId('kpi-hourly-chart');
    expect(within(hourlyChart).getAllByTestId('kpi-hourly-bar')).toHaveLength(24);
    expect(
      within(hourlyChart).getByRole('group', { name: /4 lượt khám\/giờ/ }),
    ).toBeInTheDocument();
  });
});

describe('Admin KPI dashboard page', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    setAuth(['HOSPITAL_ADMIN'], 'ThS. Phạm Quốc Bảo');
  });

  afterEach(() => vi.restoreAllMocks());

  it('renders room/doctor capacity, rate donuts and the KPI sidebar entry', async () => {
    const get = mockKpiGetByUrl({ '/admin/kpi-dashboard': ADMIN_KPI_FIXTURE });

    renderWithProviders(<AdminKpiDashboardPage />);

    expect(await screen.findByText('Phòng đang hoạt động')).toBeInTheDocument();

    expect(get).toHaveBeenCalledWith('/admin/kpi-dashboard', {
      params: { period: 'DAY', date: expect.any(String) },
    });
    const adminNav = screen.getByRole('navigation', {
      name: 'Điều hướng cấu hình cơ sở',
    });
    expect(within(adminNav).getByRole('link', { name: 'KPI vận hành' })).toHaveAttribute(
      'aria-current',
      'page',
    );

    const roomCard = statCardByLabel('Phòng đang hoạt động');
    expect(within(roomCard).getByText('3')).toBeInTheDocument();
    expect(within(roomCard).getByText('phòng')).toBeInTheDocument();

    const doctorCard = statCardByLabel('Bác sĩ đang hoạt động');
    expect(within(doctorCard).getByText('2')).toBeInTheDocument();
    expect(within(doctorCard).getByText('bác sĩ')).toBeInTheDocument();

    const perDoctorCard = statCardByLabel('Lượt khám / bác sĩ');
    expect(within(perDoctorCard).getByText('1,0')).toBeInTheDocument();
    expect(within(perDoctorCard).getByText('lượt khám/bác sĩ')).toBeInTheDocument();

    expect(screen.getByRole('img', { name: 'Tỷ lệ sử dụng phòng: 66,7%' })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Tỷ lệ lấp đầy slot: 80%' })).toBeInTheDocument();
    expect(screen.getByText('Lưu lượng tiếp nhận theo giờ')).toBeInTheDocument();
    expect(screen.getByLabelText('Lọc KPI theo khoa phòng')).toBeInTheDocument();
  });
});

describe('KPI dashboard routes', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  afterEach(() => vi.restoreAllMocks());

  it('serves /doctor/kpi, /reception/kpi and /admin/kpi with the permitted roles', async () => {
    mockKpiGetByUrl({
      '/doctor/kpi-dashboard': DOCTOR_KPI_FIXTURE,
      '/reception/kpi-dashboard': RECEPTION_KPI_FIXTURE,
      '/admin/kpi-dashboard': ADMIN_KPI_FIXTURE,
    });

    const routes: Array<{ path: string; roles: string[]; fullName: string; heading: string }> = [
      {
        path: '/doctor/kpi',
        roles: ['DOCTOR'],
        fullName: 'BS. Nguyễn Văn Hùng',
        heading: 'KPI bàn khám bác sĩ',
      },
      {
        path: '/reception/kpi',
        roles: ['HOSPITAL_ADMIN'],
        fullName: 'ThS. Phạm Quốc Bảo',
        heading: 'KPI quầy tiếp đón',
      },
      {
        path: '/admin/kpi',
        roles: ['HOSPITAL_ADMIN'],
        fullName: 'ThS. Phạm Quốc Bảo',
        heading: 'KPI quản trị bệnh viện',
      },
    ];

    for (const route of routes) {
      setAuth(route.roles, route.fullName);
      const { unmount } = renderWithProviders(<AppRouter />, [route.path]);
      expect(await screen.findByText(route.heading)).toBeInTheDocument();
      unmount();
    }
  });
});

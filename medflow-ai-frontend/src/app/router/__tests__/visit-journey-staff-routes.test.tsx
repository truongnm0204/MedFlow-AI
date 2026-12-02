import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AppRouter } from '@/app/router/app-router';
import { useAuthStore } from '@/features/auth/store/auth.store';
import { apiClient } from '@/shared/lib/axios';

vi.mock('@/features/home/pages/home-page', () => ({
  HomePage: () => <div>Trang chủ</div>,
}));
vi.mock('@/shared/components/layout/app-header', () => ({
  AppHeader: () => <div data-testid="app-header" />,
}));
vi.mock('@/shared/components/layout/patient-footer', () => ({
  PatientFooter: () => <div data-testid="patient-footer" />,
}));

const TIMELINE_PAYLOAD = {
  visitCode: 'VIS-2026-0212',
  visitStatus: 'CLS_IN_PROGRESS',
  stages: [
    {
      code: 'CHECK_IN',
      label: 'Tiếp nhận',
      state: 'DONE',
      startedAt: '2026-12-02T08:00:00+07:00',
      completedAt: '2026-12-02T08:10:00+07:00',
    },
    {
      code: 'CLS_IN_PROGRESS',
      label: 'Đang làm cận lâm sàng',
      state: 'CURRENT',
      startedAt: '2026-12-02T08:20:00+07:00',
      location: 'Khu Cận lâm sàng',
    },
    {
      code: 'RETURN_CONSULTATION',
      label: 'Quay lại phòng khám',
      state: 'UPCOMING',
    },
  ],
};

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location-probe">{location.pathname + location.search}</div>;
}

function renderAt(path: string) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[path]}>
        <AppRouter />
        <LocationProbe />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function authenticateAs(role: 'RECEPTION' | 'DOCTOR' | 'PATIENT') {
  useAuthStore.setState({
    user: {
      id: 5,
      email: `${role.toLowerCase()}@medflow.test`,
      fullName: 'Nhân viên kiểm thử',
      roles: [role],
      patientCode: role === 'PATIENT' ? 'BN-2026-0001' : null,
    },
    accessToken: 'tok-test',
    refreshToken: 'rtok-test',
    isAuthenticated: true,
  });
}

beforeEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
  vi.spyOn(apiClient, 'get').mockImplementation(async (url) => {
    if (typeof url === 'string' && url.endsWith('/timeline')) {
      return { data: TIMELINE_PAYLOAD };
    }
    return { data: {} };
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Visit journey staff routes', () => {
  it('renders the shared stepper on the reception route with reception breadcrumb chrome', async () => {
    authenticateAs('RECEPTION');
    renderAt('/reception/visits/VIS-2026-0212/timeline');

    expect(await screen.findByTestId('visit-timeline-stepper')).toBeInTheDocument();
    expect(screen.getAllByText('Hàng đợi lễ tân').length).toBeGreaterThan(0);
    expect(screen.queryByText('Lượt khám của tôi')).not.toBeInTheDocument();
    expect(screen.getByTestId('location-probe')).toHaveTextContent(
      '/reception/visits/VIS-2026-0212/timeline',
    );
    await waitFor(() =>
      expect(apiClient.get).toHaveBeenCalledWith('/reception/visits/VIS-2026-0212/timeline'),
    );
  });

  it('renders the shared stepper on the patient route with the patient timeline alias', async () => {
    authenticateAs('PATIENT');
    renderAt('/patient/visits/VIS-2026-0212/timeline');

    expect(await screen.findByTestId('visit-timeline-stepper')).toBeInTheDocument();
    expect(screen.getByTestId('app-header')).toBeInTheDocument();
    expect(screen.getByTestId('patient-footer')).toBeInTheDocument();
    await waitFor(() =>
      expect(apiClient.get).toHaveBeenCalledWith('/patients/me/visits/VIS-2026-0212/timeline'),
    );
  });

  it('renders the shared stepper on the doctor route with doctor breadcrumb chrome', async () => {
    authenticateAs('DOCTOR');
    renderAt('/doctor/visits/VIS-2026-0212/timeline');

    expect(await screen.findByTestId('visit-timeline-stepper')).toBeInTheDocument();
    expect(screen.getAllByText('Hàng đợi bác sĩ').length).toBeGreaterThan(0);
    expect(screen.queryByText('Lượt khám của tôi')).not.toBeInTheDocument();
    expect(screen.getByTestId('location-probe')).toHaveTextContent(
      '/doctor/visits/VIS-2026-0212/timeline',
    );
    await waitFor(() =>
      expect(apiClient.get).toHaveBeenCalledWith('/doctor/visits/VIS-2026-0212/timeline'),
    );
  });

  it('redirects reception away from the doctor route and doctor away from the reception route', async () => {
    authenticateAs('RECEPTION');
    const receptionView = renderAt('/doctor/visits/VIS-2026-0212/timeline');
    await waitFor(() =>
      expect(screen.getByTestId('location-probe')).toHaveTextContent(/^\/reception$/),
    );
    receptionView.unmount();

    authenticateAs('DOCTOR');
    renderAt('/reception/visits/VIS-2026-0212/timeline');
    await waitFor(() =>
      expect(screen.getByTestId('location-probe')).toHaveTextContent(/^\/doctor$/),
    );
  });

  it('keeps patients out of both staff timeline routes', async () => {
    authenticateAs('PATIENT');
    const patientView = renderAt('/reception/visits/VIS-2026-0212/timeline');
    await waitFor(() =>
      expect(screen.getByTestId('location-probe')).toHaveTextContent(/^\/(\?|$)/),
    );
    patientView.unmount();

    renderAt('/doctor/visits/VIS-2026-0212/timeline');
    await waitFor(() =>
      expect(screen.getByTestId('location-probe')).toHaveTextContent(/^\/(\?|$)/),
    );
  });
});

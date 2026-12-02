import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useAuthStore } from '@/features/auth/store/auth.store';
import { apiClient } from '@/shared/lib/axios';

import { DOCTOR_DASHBOARD_MOCK } from '../data/doctor-mock-data';
import { DoctorDashboardPage } from '../pages/doctor-dashboard-page';

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/doctor']}>
        <DoctorDashboardPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function mockDutyRoom(response: unknown) {
  vi.spyOn(apiClient, 'get').mockImplementation(async (url) => {
    if (url === '/doctor/me/duty-room') return { data: response };
    if (url === '/doctor/dashboard/summary') return { data: DOCTOR_DASHBOARD_MOCK };
    throw new Error(`Unmocked endpoint: ${String(url)}`);
  });
}

describe('DoctorDutyRoom — phòng đang trực (PROVISIONAL)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    useAuthStore.setState({
      user: {
        id: 12,
        email: 'bacsi.hung@medflow.test',
        fullName: 'BS. Nguyễn Văn Hùng',
        roles: ['DOCTOR'],
        patientCode: null,
      },
      accessToken: 'tok',
      refreshToken: 'rtok',
      isAuthenticated: true,
    });
  });

  it('null = ngoài ca trực, không báo lỗi', async () => {
    mockDutyRoom(null);

    renderPage();

    expect(await screen.findByText('Ngoài ca trực')).toBeInTheDocument();
    expect(screen.queryByText(/Phòng đang trực:/)).not.toBeInTheDocument();
  });

  it('có phòng trực: hiện tên phòng và khung giờ ca', async () => {
    mockDutyRoom({
      roomId: 1,
      roomCode: 'P.101',
      roomName: 'Phòng khám Nội 101',
      servicePointId: 1,
      servicePointName: 'Điểm khám Nội 1',
      slotStartsAt: '2026-12-02T07:30:00+07:00',
      slotEndsAt: '2026-12-02T11:30:00+07:00',
    });

    renderPage();

    expect(
      await screen.findByText('Phòng đang trực: Phòng khám Nội 101 (07:30–11:30)'),
    ).toBeInTheDocument();
    expect(screen.queryByText('Ngoài ca trực')).not.toBeInTheDocument();
  });
});

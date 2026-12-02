import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useAuthStore } from '@/features/auth/store/auth.store';
import { getHospitalTodayIso } from '@/shared/lib/hospital-date';

import * as doctorScheduleApi from '../api/doctor-schedule.api';
import { DoctorSchedulePage } from '../pages/doctor-schedule-page';
import { formatScheduleFullDate } from '../utils/doctor-schedule-date';

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/doctor/schedule']}>
        <DoctorSchedulePage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('DoctorSchedulePage', () => {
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
        staffCode: 'DOC-001',
      },
      accessToken: 'tok',
      refreshToken: 'rtok',
      isAuthenticated: true,
    });
    vi.spyOn(doctorScheduleApi, 'fetchDoctorSchedule').mockRejectedValue(
      new Error('404 Not Found'),
    );
  });

  it('renders today schedule shifts and patient arrival statuses from the provisional fallback', async () => {
    renderPage();

    expect(screen.getByRole('heading', { name: 'Lịch làm việc bác sĩ' })).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByText(/GET \/doctor\/me\/schedule/)).toBeInTheDocument();
    });

    expect(screen.getAllByText('Ca sáng').length).toBeGreaterThan(0);
    expect(screen.getByText('Nguyễn Văn An')).toBeInTheDocument();
    expect(screen.getByText('BN-2026-0102')).toBeInTheDocument();
    expect(screen.getByText('08:00')).toBeInTheDocument();
    expect(screen.getAllByText('Đã đến').length).toBeGreaterThan(0);
    expect(screen.getByText('Đến muộn')).toBeInTheDocument();
    expect(screen.getAllByText('Chưa đến').length).toBeGreaterThan(0);
    expect(screen.getByText('Đang khám')).toBeInTheDocument();
  });

  it('switches to week view and opens the selected day detail', async () => {
    renderPage();
    await waitFor(() => {
      expect(screen.getByText('Nguyễn Văn An')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Tuần' }));

    await waitFor(() => {
      expect(screen.getAllByRole('button', { name: /Xem chi tiết lịch ngày/ })).toHaveLength(7);
    });
    expect(screen.getAllByText('Chưa có ca trực').length).toBeGreaterThan(0);

    const todayLabel = formatScheduleFullDate(getHospitalTodayIso());
    fireEvent.click(screen.getByRole('button', { name: `Xem chi tiết lịch ngày ${todayLabel}` }));

    await waitFor(() => {
      expect(screen.getByText('Nguyễn Văn An')).toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: 'Ngày' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('shows an empty state when the selected day has no shifts', async () => {
    renderPage();
    await waitFor(() => {
      expect(screen.getByText('Nguyễn Văn An')).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText('Chọn ngày xem lịch'), {
      target: { value: '2030-01-01' },
    });

    await waitFor(() => {
      expect(screen.getByText('Chưa có ca trực nào trong ngày này')).toBeInTheDocument();
    });
    expect(screen.queryByText('Nguyễn Văn An')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Hôm nay' }));
    await waitFor(() => {
      expect(screen.getByText('Nguyễn Văn An')).toBeInTheDocument();
    });
  });
});

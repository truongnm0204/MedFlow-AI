import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useAuthStore } from '@/features/auth/store/auth.store';
import { getHospitalTodayIso } from '@/shared/lib/hospital-date';

import * as doctorScheduleApi from '../api/doctor-schedule.api';
import { buildDoctorScheduleMock } from '../data/doctor-schedule-mock';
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

function mockScheduleFromRequest() {
  return vi
    .spyOn(doctorScheduleApi, 'fetchDoctorSchedule')
    .mockImplementation(async ({ fromDate, toDate }) => buildDoctorScheduleMock(fromDate, toDate));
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
  });

  it('renders a clear error state and no fake patients when the schedule endpoint fails', async () => {
    vi.spyOn(doctorScheduleApi, 'fetchDoctorSchedule').mockRejectedValue(
      new Error('404 Not Found'),
    );

    renderPage();

    expect(screen.getByRole('heading', { name: 'Lịch làm việc bác sĩ' })).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByText('Chưa kết nối dữ liệu lịch làm việc')).toBeInTheDocument();
    });

    expect(screen.getByText(/GET \/doctor\/me\/schedule/)).toBeInTheDocument();
    expect(screen.getByText('404 Not Found')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Thử lại' })).toBeInTheDocument();
    expect(screen.queryByText('Nguyễn Văn An')).not.toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(screen.queryByText(/dữ liệu mẫu/)).not.toBeInTheDocument();
  });

  it('renders today schedule shifts and patient arrival statuses from API data', async () => {
    const fetchSpy = mockScheduleFromRequest();
    renderPage();

    await waitFor(() => {
      expect(screen.getByText('Nguyễn Văn An')).toBeInTheDocument();
    });

    const todayIso = getHospitalTodayIso();
    expect(fetchSpy).toHaveBeenCalledWith({ fromDate: todayIso, toDate: todayIso });
    expect(screen.getAllByText('Ca sáng').length).toBeGreaterThan(0);
    expect(screen.getByText('BN-2026-0102')).toBeInTheDocument();
    expect(screen.getByText('08:00')).toBeInTheDocument();
    expect(screen.getAllByText('Đã đến').length).toBeGreaterThan(0);
    expect(screen.getByText('Đến muộn')).toBeInTheDocument();
    expect(screen.getAllByText('Chưa đến').length).toBeGreaterThan(0);
    expect(screen.getByText('Đang khám')).toBeInTheDocument();
  });

  it('switches to week view and opens the selected day detail', async () => {
    mockScheduleFromRequest();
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

  it('keeps the no-shift empty state separate from the load error state', async () => {
    mockScheduleFromRequest();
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
    expect(screen.queryByText('Chưa kết nối dữ liệu lịch làm việc')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Hôm nay' }));
    await waitFor(() => {
      expect(screen.getByText('Nguyễn Văn An')).toBeInTheDocument();
    });
  });
});

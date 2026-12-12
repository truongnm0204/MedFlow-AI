import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useAuthStore } from '@/features/auth/store/auth.store';
import { apiClient } from '@/shared/lib/axios';

import { ReceptionAppointmentsPage } from '../pages/reception-appointments-page';

const clock = { now: new Date(2026, 11, 2, 9, 0, 0) };

vi.mock('@/shared/lib/server-clock', () => ({
  getNow: () => clock.now,
  getNowMs: () => clock.now.getTime(),
  getServerClockVersion: () => 0,
  subscribeServerClock: () => () => {},
}));

const APPOINTMENTS = [
  {
    appointmentId: 12,
    appointmentCode: 'APT-2024-0012',
    patientId: 1,
    patientCode: 'BN-2024-0018',
    patientName: 'Đỗ Gia Huy',
    phone: '0912345678',
    scheduledAt: '2026-12-02T09:00:00',
    doctorName: 'BS. CKII Trần Khánh',
    departmentName: 'Nội tổng quát',
    roomName: 'P.102',
    status: 'BOOKED',
  },
  {
    appointmentId: 13,
    appointmentCode: 'APT-2024-0013',
    patientId: 2,
    patientCode: 'BN-2024-0042',
    patientName: 'Vũ Thị Phương',
    phone: '0987654321',
    scheduledAt: '2026-12-02T09:30:00',
    doctorName: 'BS. CKI Lê Hoàng Nam',
    departmentName: 'Tim mạch',
    roomName: 'P.103',
    status: 'CHECKED_IN',
  },
];

function upcomingResponse(items = APPOINTMENTS) {
  return {
    data: {
      generatedAt: '2026-12-02T09:00:00Z',
      from: '2026-12-02T00:00:00',
      to: '2026-12-03T00:00:00',
      days: 1,
      total: items.length,
      items,
    },
  };
}

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/reception/appointments']}>
        <ReceptionAppointmentsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('ReceptionAppointmentsPage (#964)', () => {
  beforeEach(() => {
    clock.now = new Date(2026, 11, 2, 9, 0, 0);
    useAuthStore.setState({
      user: {
        id: 5,
        email: 'letan@medflow.test',
        fullName: 'Lê Tân',
        roles: ['RECEPTION'],
        patientCode: null,
      },
      accessToken: 'tok',
      refreshToken: 'rtok',
      isAuthenticated: true,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('hiển thị danh sách lịch hẹn trong ngày với days=1 và nút check-in trên dòng BOOKED', async () => {
    const getSpy = vi.spyOn(apiClient, 'get').mockImplementation(async (url, config) => {
      if (url === '/reception/upcoming-appointments') {
        expect(config?.params).toEqual({ days: 1 });
        return upcomingResponse();
      }
      throw new Error(`Unexpected GET ${url}`);
    });

    renderPage();

    expect((await screen.findAllByText('Lịch hẹn hôm nay')).length).toBeGreaterThanOrEqual(1);
    expect(await screen.findByText('Đỗ Gia Huy')).toBeInTheDocument();
    expect(screen.getByText('Vũ Thị Phương')).toBeInTheDocument();
    expect(getSpy).toHaveBeenCalledWith(
      '/reception/upcoming-appointments',
      expect.objectContaining({ params: { days: 1 } }),
    );

    // Dòng BOOKED có nút Check-in; dòng CHECKED_IN không có
    expect(screen.getAllByRole('button', { name: /^Check-in$/i })).toHaveLength(1);
    expect(screen.getByText('Chờ check-in')).toBeInTheDocument();
    expect(screen.getByText('Đã check-in')).toBeInTheDocument();
  });

  it('hiển thị trạng thái rỗng khi không có lịch hẹn nào trong ngày', async () => {
    vi.spyOn(apiClient, 'get').mockImplementation(async (url) => {
      if (url === '/reception/upcoming-appointments') return upcomingResponse([]);
      throw new Error(`Unexpected GET ${url}`);
    });

    renderPage();

    expect(await screen.findByTestId('appointments-empty')).toHaveTextContent(
      'Không có lịch hẹn nào hôm nay',
    );
  });

  it('hiển thị trạng thái lỗi và cho phép thử lại khi API thất bại', async () => {
    let calls = 0;
    vi.spyOn(apiClient, 'get').mockImplementation(async (url) => {
      if (url === '/reception/upcoming-appointments') {
        calls += 1;
        if (calls === 1) throw new Error('Máy chủ không phản hồi');
        return upcomingResponse();
      }
      throw new Error(`Unexpected GET ${url}`);
    });

    renderPage();

    expect(await screen.findByText('Máy chủ không phản hồi')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Thử lại/i }));

    expect(await screen.findByText('Đỗ Gia Huy')).toBeInTheDocument();
  });

  it('mở CheckInModal với chi tiết lịch hẹn khi bấm nút check-in trên dòng', async () => {
    vi.spyOn(apiClient, 'get').mockImplementation(async (url) => {
      if (url === '/reception/upcoming-appointments') return upcomingResponse();
      if (url === '/reception/appointments/12') {
        return {
          data: {
            appointmentId: 12,
            appointmentCode: 'APT-2024-0012',
            patientCode: 'BN-2024-0018',
            patientName: 'Đỗ Gia Huy',
            gender: 'MALE',
            birthYear: 1988,
            identityCard: '0010***345',
            phoneNumber: '0912345678',
            doctorName: 'BS. CKII Trần Khánh',
            department: 'Nội tổng quát',
            roomName: 'P.102',
            scheduledAt: '2026-12-02T09:00:00',
            timeRange: '09:00 - 09:30',
            status: 'BOOKED',
            rescheduleRequired: false,
            appointmentDate: '2026-12-02',
            dateOfBirth: '1988-05-14',
          },
        };
      }
      throw new Error(`Unexpected GET ${url}`);
    });

    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: /^Check-in$/i }));

    await waitFor(() => {
      expect(screen.getByText('APT-2024-0012')).toBeInTheDocument();
    });
  });
});

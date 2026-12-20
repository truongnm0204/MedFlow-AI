import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AppRouter } from '@/app/router/app-router';
import { useAuthStore } from '@/features/auth/store/auth.store';
import { apiClient } from '@/shared/lib/axios';

import { buildMockExaminationQueueResponse } from '../data/examination-queue-mock';
import { ReceptionWorkbenchPage } from '../pages/reception-workbench-page';

const clock = { now: new Date(2026, 11, 2, 9, 0, 0) };

vi.mock('@/shared/lib/server-clock', () => ({
  getNow: () => clock.now,
  getNowMs: () => clock.now.getTime(),
  getServerClockVersion: () => 0,
  subscribeServerClock: () => () => {},
}));

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location-probe">{location.pathname + location.search}</div>;
}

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

function patientRows(checkInOpensAt = '2026-12-02T08:00:00') {
  return [
    {
      id: 1,
      patientCode: 'BN-2024-0018',
      fullName: 'Đỗ Gia Huy',
      gender: 'MALE',
      dateOfBirth: '1988-05-14',
      identityCardMasked: '0010***345',
      phone: '0912345678',
      address: 'Hà Nội',
      totalPastVisits: 2,
      todayAppointment: {
        id: 12,
        time: '09:00 - 09:30',
        timeRange: '09:00 - 09:30',
        appointmentDate: '2026-12-02',
        scheduledAt: '2026-12-02T09:00:00',
        lateAfter: '2026-12-02T09:15:00',
        slotEndsAt: '2026-12-02T09:30:00',
        checkInOpensAt,
        doctorName: 'BS. CKII Trần Khánh',
        department: 'Nội tổng quát',
        roomName: 'P.102',
        status: 'BOOKED',
      },
    },
    {
      id: 2,
      patientCode: 'BN-2024-0042',
      fullName: 'Vũ Thị Phương',
      gender: 'FEMALE',
      dateOfBirth: '1962-11-20',
      identityCardMasked: '0011***765',
      phone: '0987654321',
      address: 'Hà Nội',
      totalPastVisits: 4,
      todayAppointment: {
        id: 13,
        time: '09:30 - 10:00',
        timeRange: '09:30 - 10:00',
        appointmentDate: '2026-12-02',
        scheduledAt: '2026-12-02T09:30:00',
        lateAfter: '2026-12-02T09:45:00',
        slotEndsAt: '2026-12-02T10:00:00',
        checkInOpensAt: '2026-12-02T08:30:00',
        doctorName: 'BS. CKI Lê Hoàng Nam',
        department: 'Tim mạch',
        roomName: 'P.103',
        status: 'CHECKED_IN',
      },
    },
  ];
}

function queueResponse(options: { withUnpaid: boolean }) {
  const response = buildMockExaminationQueueResponse();
  if (options.withUnpaid) {
    response.servicePoints[0].entries[0].unpaidCount = 2;
    response.servicePoints[0].entries[0].unpaidAmount = 250000;
  }
  return response;
}

function mockApi(options: { checkInOpensAt?: string; withUnpaid?: boolean } = {}) {
  const searchRows = patientRows(options.checkInOpensAt);
  const queue = queueResponse({ withUnpaid: options.withUnpaid ?? true });
  return vi.spyOn(apiClient, 'get').mockImplementation(async (url) => {
    if (url === '/reception/dashboard-summary') {
      return {
        data: { waitingCheckIn: 2, inQueue: 6, inConsultation: 1, completedToday: 3 },
      };
    }
    if (url === '/reception/upcoming-appointments') {
      return {
        data: {
          generatedAt: '2026-12-02T09:00:00Z',
          from: '2026-12-02T00:00:00',
          to: '2026-12-09T00:00:00',
          days: 7,
          total: APPOINTMENTS.length,
          items: APPOINTMENTS,
        },
      };
    }
    if (url === '/reception/patients/search') {
      return {
        data: {
          items: searchRows,
          totalCount: searchRows.length,
          page: 1,
          pageSize: 100,
          counts: { all: 2, hasAppointment: 2, checkedIn: 1, noAppointment: 0 },
        },
      };
    }
    if (url === '/reception/examination-queue') {
      return { data: queue };
    }
    if (url === '/reception/walk-in/catalog') {
      return {
        data: {
          symptomOptions: [],
          departments: [{ id: 1, name: 'Khoa Nội tổng quát', services: [] }],
        },
      };
    }
    if (url === '/reception/patients/BN-2024-0018') {
      return {
        data: {
          id: 1,
          patientCode: 'BN-2024-0018',
          fullName: 'Đỗ Gia Huy',
          gender: 'MALE',
          age: 38,
          dateOfBirth: '1988-05-14',
          cccd: '001088012345',
          phone: '0912345678',
          bhytNumber: null,
          address: 'Hà Nội',
          emergencyContact: null,
          todayAppointment: null,
          pastVisits: [],
        },
      };
    }
    if (typeof url === 'string' && url.includes('/timeline')) {
      return { data: { visitCode: 'VIS-2026-0101', stages: [] } };
    }
    throw new Error(`Unexpected GET ${url}`);
  });
}

function renderWorkbench() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/reception']}>
        <ReceptionWorkbenchPage />
        <LocationProbe />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function renderRouter(entry: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[entry]}>
        <AppRouter />
        <LocationProbe />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('ReceptionWorkbenchPage', () => {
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

  it('renders 4 work tabs with server counts', async () => {
    mockApi();
    renderWorkbench();

    expect(await screen.findByText('Đỗ Gia Huy')).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByTestId('queue-tab-checkin')).toHaveTextContent('2');
      expect(screen.getByTestId('queue-tab-payments')).toHaveTextContent('1');
      expect(screen.getByTestId('queue-tab-queue')).toHaveTextContent('8');
    });
    expect(screen.getByTestId('queue-tab-exceptions')).toBeInTheDocument();
    expect(screen.getByText('Chờ check-in')).toBeInTheDocument();
  });

  it('keeps queue filters when switching tabs', async () => {
    mockApi();
    renderWorkbench();

    fireEvent.click(await screen.findByTestId('queue-tab-queue'));
    await screen.findByText('A012');
    fireEvent.change(screen.getByLabelText('Khoa'), { target: { value: '1' } });
    expect(screen.getByLabelText('Khoa')).toHaveValue('1');

    fireEvent.click(screen.getByTestId('queue-tab-checkin'));
    fireEvent.click(screen.getByTestId('queue-tab-queue'));

    expect(await screen.findByLabelText('Khoa')).toHaveValue('1');
  });

  it('opens drawer without leaving the current tab', async () => {
    mockApi();
    renderWorkbench();

    fireEvent.click(await screen.findByTestId('queue-tab-queue'));
    fireEvent.click(await screen.findByRole('button', { name: /Mở lượt A013/ }));

    expect(await screen.findByTestId('patient-drawer')).toBeInTheDocument();
    expect(screen.getByTestId('queue-tab-queue')).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('button', { name: 'Bắt đầu khám' })).toBeEnabled();
  });

  it('shows the backend disabled reason on the primary action', async () => {
    mockApi({ checkInOpensAt: '2026-12-02T09:20:00' });
    renderWorkbench();

    fireEvent.click(await screen.findByRole('button', { name: 'Mở bệnh nhân Đỗ Gia Huy' }));

    expect(await screen.findByTestId('next-action-disabled-reason')).toHaveTextContent(
      /Chưa tới giờ check-in/,
    );
    expect(screen.getByRole('button', { name: 'Check-in' })).toBeDisabled();
  });

  it('groups secondary actions in the Thao tác khác menu', async () => {
    mockApi();
    renderWorkbench();

    fireEvent.click(await screen.findByRole('button', { name: 'Mở bệnh nhân Đỗ Gia Huy' }));
    const actionMenus = await screen.findAllByRole('button', { name: 'Thao tác khác' });
    fireEvent.click(actionMenus[actionMenus.length - 1]);

    expect(await screen.findByRole('button', { name: 'Đổi ca / bác sĩ' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Huỷ lịch hẹn' }));

    expect(await screen.findByText('Huỷ lịch hẹn tại quầy')).toBeInTheDocument();
  });

  it('shows a real empty state when the server has no unpaid fields', async () => {
    mockApi({ withUnpaid: false });
    renderWorkbench();

    fireEvent.click(await screen.findByTestId('queue-tab-payments'));

    expect(await screen.findByTestId('payments-gap')).toHaveTextContent(
      'Chưa có dữ liệu công nợ theo lượt từ máy chủ.',
    );
    expect(screen.getByTestId('queue-tab-payments')).not.toHaveTextContent('0');
  });

  it.each([
    ['/reception/queue', '/reception?tab=queue'],
    ['/reception/dashboard', '/reception?tab=checkin'],
  ])('redirects legacy route %s to %s', async (from, to) => {
    mockApi();
    renderRouter(from);

    await waitFor(() => {
      expect(screen.getByTestId('location-probe')).toHaveTextContent(to);
    });
  });

  it('renders PatientSearchPage at /reception/patients instead of redirecting to workbench (#964)', async () => {
    mockApi();
    renderRouter('/reception/patients');

    await waitFor(() => {
      expect(screen.getByTestId('location-probe')).toHaveTextContent('/reception/patients');
    });
    expect(
      await screen.findByText('Tra cứu Bệnh nhân & Lịch hẹn', {}, { timeout: 5000 }),
    ).toBeInTheDocument();
  });

  it('renders ReceptionAppointmentsPage at /reception/appointments with today list (#964)', async () => {
    mockApi();
    renderRouter('/reception/appointments');

    await waitFor(() => {
      expect(screen.getByTestId('location-probe')).toHaveTextContent('/reception/appointments');
    });
    expect((await screen.findAllByText('Lịch hẹn hôm nay')).length).toBeGreaterThanOrEqual(1);
    expect((await screen.findAllByText('Đỗ Gia Huy')).length).toBeGreaterThanOrEqual(1);
  });

  it('displays unrouted walk-in entries on Reception QueueTab (#1073)', async () => {
    mockApi();
    const getSpy = vi.mocked(apiClient.get);
    const originalImpl = getSpy.getMockImplementation();
    getSpy.mockImplementation(async (url, config) => {
      if (url === '/reception/examination-queue' || url === '/examination-queue') {
        const res = (await originalImpl!(url, config)) as { data: Record<string, unknown> };
        return {
          ...res,
          data: {
            ...res.data,
            unroutedEntries: [
              {
                id: 'q-999',
                queueNumber: 9,
                ticketNo: 'A009',
                servingOrder: 1,
                visitCode: 'VIS-202612-2235',
                patientName: 'Nguyen Manh Cuong',
                patientCode: 'BN-2026-0002',
                visitType: 'WALK_IN',
                servicePointId: '',
                roomCode: '',
                roomName: 'Chưa phân buồng',
                departmentName: 'Khoa Tiêu hóa',
                doctorName: 'Chưa phân bác sĩ',
                status: 'WAITING',
                priority: 'NORMAL',
                queueType: 'EXAMINATION',
                presenceStatus: 'PRESENT',
                arrivalClass: 'WALK_IN',
                scheduledAt: null,
                checkedInAt: '09:50',
                calledAt: null,
                startedAt: null,
                blockedReason: null,
                unpaidCount: 1,
                unpaidAmount: 200000,
                isExaminationFeePaid: false,
              },
            ],
          },
        };
      }
      return originalImpl!(url, config);
    });

    renderRouter('/reception?tab=queue');

    expect(await screen.findByText('Nguyen Manh Cuong')).toBeInTheDocument();
    expect(screen.getByText('A009')).toBeInTheDocument();
    expect(screen.getAllByText(/Chưa phân buồng/).length).toBeGreaterThanOrEqual(1);
  });

  it('lượt walk-in chưa có bác sĩ: bấm dòng → nút chính "Điều phối bác sĩ" điều hướng sang /reception/routing?visitId=<code>', async () => {
    mockApi();
    const getSpy = vi.mocked(apiClient.get);
    const originalImpl = getSpy.getMockImplementation();
    getSpy.mockImplementation(async (url, config) => {
      if (url === '/reception/examination-queue' || url === '/examination-queue') {
        const res = (await originalImpl!(url, config)) as { data: Record<string, unknown> };
        return {
          ...res,
          data: {
            ...res.data,
            unroutedEntries: [
              {
                id: 'q-999',
                queueNumber: 9,
                ticketNo: 'W009',
                servingOrder: 1,
                visitCode: 'VIS-202612-2235',
                patientName: 'Nguyen Manh Cuong',
                patientCode: 'BN-2026-0002',
                visitType: 'WALK_IN',
                servicePointId: '',
                roomCode: '',
                roomName: 'Chưa phân buồng',
                departmentName: 'Khoa Tiêu hóa',
                doctorName: 'Chưa phân bác sĩ',
                status: 'WAITING',
                priority: 'NORMAL',
                queueType: 'EXAMINATION',
                presenceStatus: 'PRESENT',
                arrivalClass: 'WALK_IN',
                scheduledAt: null,
                checkedInAt: '09:50',
                calledAt: null,
                startedAt: null,
                blockedReason: null,
                unpaidCount: 0,
                unpaidAmount: 0,
                isExaminationFeePaid: true,
              },
            ],
          },
        };
      }
      return originalImpl!(url, config);
    });

    renderWorkbench();

    fireEvent.click(await screen.findByTestId('queue-tab-queue'));
    fireEvent.click(
      await screen.findByRole('button', { name: /Mở lượt W009 của Nguyen Manh Cuong/ }),
    );

    expect(await screen.findByTestId('patient-drawer')).toBeInTheDocument();
    // Nút chính KHÔNG được là "Phân buồng khám" (assign-room chắc chắn lỗi BE khi chưa có bác sĩ).
    expect(screen.queryByRole('button', { name: 'Phân buồng khám' })).not.toBeInTheDocument();
    const primaryRegion = screen.getByTestId('next-action');
    expect(primaryRegion).toHaveTextContent('Điều phối bác sĩ');
    fireEvent.click(within(primaryRegion).getByRole('button', { name: 'Điều phối bác sĩ' }));

    await waitFor(() => {
      expect(screen.getByTestId('location-probe')).toHaveTextContent(
        '/reception/routing?visitId=VIS-202612-2235',
      );
    });
  });
});

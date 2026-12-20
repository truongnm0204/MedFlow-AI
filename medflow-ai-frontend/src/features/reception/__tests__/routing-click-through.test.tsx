import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useAuthStore } from '@/features/auth/store/auth.store';
import { apiClient } from '@/shared/lib/axios';

import { ReceptionWorkbenchPage } from '../pages/reception-workbench-page';
import { VisitRoutingPage } from '../pages/visit-routing-page';

vi.mock('@/shared/lib/server-clock', () => ({
  getNow: () => new Date(2026, 11, 20, 9, 0, 0),
  getNowMs: () => new Date(2026, 11, 20, 9, 0, 0).getTime(),
  getServerClockVersion: () => 0,
  subscribeServerClock: () => () => {},
}));

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location-probe">{location.pathname + location.search}</div>;
}

const UNROUTED_NO_DOCTOR = {
  id: 'q-3092',
  queueNumber: 3,
  ticketNo: 'B092',
  servingOrder: 1,
  visitCode: 'VIS-202612-3092',
  patientName: 'Test Patient',
  patientCode: 'BN-2026-3092',
  visitType: 'SCHEDULED',
  servicePointId: '',
  roomCode: '',
  roomName: 'Chưa phân buồng',
  departmentName: 'Nội tổng quát',
  doctorName: 'Chưa phân công bác sĩ',
  status: 'WAITING',
  priority: 'NORMAL',
  queueType: 'EXAMINATION',
  presenceStatus: 'PRESENT',
  arrivalClass: 'ON_TIME_OR_GRACE',
  scheduledAt: '2026-12-20T09:00:00',
  checkedInAt: '08:50',
  calledAt: null,
  startedAt: null,
  blockedReason: null,
  unpaidCount: 0,
  unpaidAmount: 0,
  isExaminationFeePaid: true,
};

function mockApi() {
  return vi.spyOn(apiClient, 'get').mockImplementation(async (url) => {
    const path = String(url);
    if (path === '/reception/dashboard-summary') {
      return { data: { waitingCheckIn: 0, inQueue: 1, inConsultation: 0, completedToday: 0 } };
    }
    if (path === '/reception/upcoming-appointments') {
      return { data: { generatedAt: '', from: '', to: '', days: 7, total: 0, items: [] } };
    }
    if (path === '/reception/patients/search') {
      return {
        data: {
          items: [],
          totalCount: 0,
          page: 1,
          pageSize: 100,
          counts: { all: 0, hasAppointment: 0, checkedIn: 0, noAppointment: 0 },
        },
      };
    }
    if (path === '/reception/examination-queue') {
      return {
        data: {
          servicePoints: [],
          unroutedEntries: [UNROUTED_NO_DOCTOR],
          total: 0,
          page: 1,
          pageSize: 20,
          stats: {},
        },
      };
    }
    if (path === '/reception/walk-in/catalog') {
      return { data: { symptomOptions: [], departments: [] } };
    }
    if (path.includes('/timeline')) {
      return { data: { visitCode: 'VIS-202612-3092', stages: [] } };
    }
    if (path.includes('/reception/patients/')) {
      return { data: { patientCode: 'BN-2026-3092', fullName: 'Test Patient' } };
    }
    if (path.includes('/available-doctors')) {
      return {
        data: {
          visitId: 3092,
          visitCode: 'VIS-202612-3092',
          visitStatus: 'CHECKED_IN',
          assignedDoctorId: null,
          assignedDoctorName: null,
          patient: {
            visitNumericId: 3092,
            fullName: 'Test Patient',
            gender: 'MALE',
            age: 30,
            patientCode: 'BN-2026-3092',
            cccdVerified: true,
            serviceId: 11,
            serviceName: 'Khám',
            serviceCode: 'DV-01',
            price: 100000,
          },
          doctors: [],
        },
      };
    }
    if (path.includes('/charges')) {
      return { data: { activePendingQrPaymentId: null, charges: [] } };
    }
    // Ticket 409 — BE từ chối phiếu của lượt chưa gán bác sĩ/buồng (ConflictException),
    // board phải xử lý mềm và vẫn render được thay vì trắng trang.
    if (path.includes('/ticket')) {
      const err = new Error('Lượt khám chưa được phân công bác sĩ phụ trách.') as Error & {
        response?: unknown;
      };
      err.response = { status: 409 };
      throw err;
    }
    if (path.includes('dispatch/services/')) {
      return {
        data: {
          mode: 'SERVICE',
          hospitalId: 1,
          scheduledAt: '2026-12-20T09:00:00',
          shiftCode: 'MORNING',
          service: {
            serviceId: 11,
            serviceCode: 'DV-01',
            serviceName: 'Khám',
            departmentId: 1,
            departmentName: 'Nội',
          },
          page: 1,
          pageSize: 20,
          total: 0,
          totalPages: 0,
          items: [],
          excludedDoctors: [],
        },
      };
    }
    throw new Error(`Unexpected GET ${path}`);
  });
}

describe('click-through: drawer → nút chính Điều phối bác sĩ → routing page nhận visitId', () => {
  beforeEach(() => {
    useAuthStore.setState({
      user: { id: 5, email: 'x', fullName: 'X', roles: ['RECEPTION'], patientCode: null },
      accessToken: 'tok',
      refreshToken: 'rtok',
      isAuthenticated: true,
    });
  });
  afterEach(() => vi.restoreAllMocks());

  it('routing page hiện mã lượt và render dispatch board (không crash, không báo thiếu mã)', async () => {
    mockApi();
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/reception?tab=queue']}>
          <Routes>
            <Route path="/reception" element={<ReceptionWorkbenchPage />} />
            <Route path="/reception/routing/:visitIdOrCode?" element={<VisitRoutingPage />} />
          </Routes>
          <LocationProbe />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    fireEvent.click(await screen.findByRole('button', { name: /Mở lượt B092/ }, { timeout: 8000 }));
    expect(await screen.findByTestId('patient-drawer')).toBeInTheDocument();

    const na = await screen.findByTestId('next-action', {}, { timeout: 3000 });
    expect(na).toHaveTextContent('Điều phối bác sĩ');
    fireEvent.click(na.querySelector('button')!);

    await waitFor(
      () =>
        expect(screen.getByTestId('location-probe').textContent).toBe(
          '/reception/routing?visitId=VIS-202612-3092',
        ),
      { timeout: 5000 },
    );

    // Routing page KHÔNG báo thiếu mã, hiện badge mã lượt, và render được nội dung board.
    expect(screen.queryByText(/Thiếu mã lượt khám/)).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getAllByText('VIS-202612-3092').length).toBeGreaterThan(0), {
      timeout: 5000,
    });
    // Board header của trang routing xuất hiện — không trắng trang.
    expect(
      await screen.findByText('Điều phối ca khám & Phân bổ bác sĩ', {}, { timeout: 5000 }),
    ).toBeInTheDocument();
  }, 30000);
});

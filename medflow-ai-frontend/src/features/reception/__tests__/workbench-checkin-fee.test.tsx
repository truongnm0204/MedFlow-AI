import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useAuthStore } from '@/features/auth/store/auth.store';
import { apiClient } from '@/shared/lib/axios';

import { CheckInResultModal } from '../components/checkin-result-modal';
import { ReceptionWorkbenchPage } from '../pages/reception-workbench-page';
import type { CheckInSuccessResult } from '../types/checkin.types';

const clock = { now: new Date(2026, 11, 3, 2, 40, 0) };

vi.mock('@/shared/lib/server-clock', () => ({
  getNow: () => clock.now,
  getNowMs: () => clock.now.getTime(),
  getServerClockVersion: () => 0,
  subscribeServerClock: () => () => {},
}));

const APPOINTMENT_ID = 31;
const VISIT_CODE = 'VIS-D31';
const REASON = 'Tái khám tim mạch định kỳ';

const PATIENT_ROWS = [
  {
    id: 1,
    patientCode: 'PAT-D31',
    fullName: 'Vũ Minh Khang',
    gender: 'MALE',
    dateOfBirth: '1991-07-11',
    identityCardMasked: '0010***345',
    phone: '0901000031',
    address: 'Hà Nội',
    totalPastVisits: 2,
    todayAppointment: {
      id: APPOINTMENT_ID,
      time: '02:43',
      timeRange: '02:43',
      appointmentDate: '2026-12-03',
      scheduledAt: '2026-12-03T02:43:00',
      lateAfter: '2026-12-03T03:13:00',
      slotEndsAt: '2026-12-03T03:30:00',
      checkInOpensAt: '2026-12-03T00:00:00',
      doctorName: 'BS Nguyễn Minh Đức',
      department: 'Tim mạch',
      roomName: 'Phòng khám CARD A201',
      status: 'BOOKED',
    },
  },
];

function buildCharges(status: 'UNPAID' | 'PAID') {
  return {
    visitId: 900,
    visitCode: VISIT_CODE,
    visitStatus: 'CHECKED_IN',
    patientId: 1,
    charges: [
      {
        chargeId: 1001,
        chargeSource: 'PERSISTED',
        serviceId: 1,
        serviceCode: 'EX-CARD-01',
        serviceName: 'Khám Tim mạch',
        diagnosticOrderId: null,
        unitPrice: 220000,
        paymentRequirement: 'REQUIRED',
        payable: true,
        chargeDataStatus: 'VALID',
        chargeType: 'EXAMINATION',
        chargeStatus: 'ACTIVE',
        lineSettlementStatus: status,
        baselineStatus: status,
        paymentStatus: null,
      },
    ],
    payableTotal: status === 'UNPAID' ? 220000 : 0,
    hasUnpricedPayableCharges: false,
    amountDue: status === 'UNPAID' ? 220000 : 0,
    currency: 'VND',
    recognizedPaidTotal: status === 'UNPAID' ? 0 : 220000,
    settlementStatus: status,
    paymentId: null,
    paymentCode: null,
    paymentStatus: status,
    paymentAmount: status === 'UNPAID' ? null : 220000,
    paymentMethod: null,
    paidAt: null,
    externalReference: null,
    canPayByQr: status === 'UNPAID',
  };
}

function checkInResponse(paid: boolean): CheckInSuccessResult {
  return {
    visitId: '900',
    visitCode: VISIT_CODE,
    ticketNo: paid ? 'A002' : null,
    patientName: 'Vũ Minh Khang',
    patientCode: 'PAT-D31',
    roomName: 'Phòng khám CARD A201',
    departmentName: 'Tim mạch',
    doctorName: 'BS Nguyễn Minh Đức',
    checkedInAt: '02:50',
    visitStatus: paid ? 'WAITING' : 'CHECKED_IN',
    isExaminationFeePaid: paid,
    examinationFee: paid
      ? null
      : { chargeId: 1001, amount: 220000, currency: 'VND', outstandingAmount: 220000 },
  };
}

function mockWorkbenchApi(chargesStatus: 'UNPAID' | 'PAID') {
  return vi.spyOn(apiClient, 'get').mockImplementation(async (url) => {
    if (url === '/reception/dashboard-summary') {
      return {
        data: { waitingCheckIn: 1, inQueue: 0, inConsultation: 0, completedToday: 0 },
      };
    }
    if (url === '/reception/upcoming-appointments') {
      return {
        data: {
          generatedAt: '2026-12-03T09:00:00Z',
          from: '2026-12-03T00:00:00',
          to: '2026-12-10T00:00:00',
          days: 7,
          total: 1,
          items: [
            {
              appointmentId: APPOINTMENT_ID,
              appointmentCode: 'APT-D31',
              patientId: 1,
              patientCode: 'PAT-D31',
              patientName: 'Vũ Minh Khang',
              phone: '0901000031',
              scheduledAt: '2026-12-03T02:43:00',
              doctorName: 'BS Nguyễn Minh Đức',
              departmentName: 'Tim mạch',
              roomName: 'Phòng khám CARD A201',
              status: 'BOOKED',
            },
          ],
        },
      };
    }
    if (url === '/reception/patients/search') {
      return {
        data: {
          items: PATIENT_ROWS,
          totalCount: 1,
          page: 1,
          pageSize: 100,
          counts: { all: 1, hasAppointment: 1, checkedIn: 0, noAppointment: 0 },
        },
      };
    }
    if (url === '/reception/examination-queue') {
      return {
        data: { servicePoints: [], total: 0, page: 1, pageSize: 100, filters: {} },
      };
    }
    if (url === '/reception/walk-in/catalog') {
      return { data: { symptomOptions: [], departments: [] } };
    }
    if (url === `/reception/appointments/${APPOINTMENT_ID}`) {
      return {
        data: {
          appointmentId: APPOINTMENT_ID,
          appointmentCode: 'APT-D31',
          patientCode: 'PAT-D31',
          patientName: 'Vũ Minh Khang',
          gender: 'MALE',
          birthYear: 1991,
          identityCard: null,
          phoneNumber: '0901000031',
          doctorName: 'BS Nguyễn Minh Đức',
          department: 'Tim mạch',
          roomName: 'Phòng khám CARD A201',
          scheduledAt: '2026-12-03T02:43:00',
          timeRange: '02:43',
          status: 'BOOKED',
          reason: REASON,
          appointmentDate: '2026-12-03',
          dateOfBirth: '1991-07-11',
          lateAfter: '2026-12-03T03:13:00',
          slotEndsAt: '2026-12-03T03:30:00',
          checkInOpensAt: '2026-12-03T00:00:00',
        },
      };
    }
    if (url === `/reception/visits/${VISIT_CODE}/charges`) {
      return { data: buildCharges(chargesStatus) };
    }
    if (url === '/reception/patients/PAT-D31') {
      return {
        data: {
          id: 1,
          patientCode: 'PAT-D31',
          fullName: 'Vũ Minh Khang',
          gender: 'MALE',
          age: 35,
          dateOfBirth: '1991-07-11',
          cccd: null,
          phone: '0901000031',
          bhytNumber: null,
          address: 'Hà Nội',
          emergencyContact: null,
          todayAppointment: null,
          pastVisits: [],
        },
      };
    }
    if (typeof url === 'string' && url.includes('/timeline')) {
      return { data: { visitCode: VISIT_CODE, stages: [] } };
    }
    throw new Error(`Unexpected GET ${url}`);
  });
}

function renderWorkbench() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/reception']}>
        <ReceptionWorkbenchPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

async function openCheckInFromDrawer() {
  fireEvent.click(await screen.findByRole('button', { name: 'Mở bệnh nhân Vũ Minh Khang' }));
  expect(await screen.findByTestId('patient-drawer')).toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: 'Check-in' }));
  await screen.findByRole('button', { name: /Xác nhận Check-in & Cấp STT/i });
  // Chờ chi tiết lịch hẹn thay thế lịch hẹn fallback để form không bị reset giữa lúc nhập.
  await waitFor(() => expect(screen.getByLabelText(/Lý do đến khám hôm nay/i)).toHaveValue(REASON));
}

function fillAndSubmitCheckIn() {
  fireEvent.change(screen.getByLabelText(/Lý do đến khám hôm nay/i), {
    target: { value: REASON },
  });
  fireEvent.click(
    screen.getByRole('checkbox', {
      name: /Đã đối chiếu thông tin CCCD \/ VNeID trùng khớp/i,
    }),
  );
  fireEvent.click(screen.getByRole('button', { name: /Xác nhận Check-in & Cấp STT/i }));
}

describe('Reception workbench — check-in overlay và bước phí khám', () => {
  beforeEach(() => {
    clock.now = new Date(2026, 11, 3, 2, 40, 0);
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

  it('dialog check-in nằm trên drawer và bấm được checkbox + submit ngay khi drawer còn mở', async () => {
    mockWorkbenchApi('UNPAID');
    vi.spyOn(apiClient, 'post').mockResolvedValue({ data: checkInResponse(false) });
    renderWorkbench();

    await openCheckInFromDrawer();

    expect(screen.getByTestId('patient-drawer-overlay')).toHaveClass('z-40');
    expect(screen.getByRole('dialog', { name: /Xác Nhận Check-in Lịch Hẹn Khám/i })).toHaveClass(
      'z-50',
    );

    fillAndSubmitCheckIn();

    await waitFor(() =>
      expect(vi.mocked(apiClient.post)).toHaveBeenCalledWith(
        '/reception/appointments/31/check-in',
        expect.any(Object),
      ),
    );
  });

  it('check-in với phí khám chưa thanh toán -> mở kết quả + bước thu phí, khoá Điều phối kèm lý do', async () => {
    mockWorkbenchApi('UNPAID');
    vi.spyOn(apiClient, 'post').mockResolvedValue({ data: checkInResponse(false) });
    renderWorkbench();

    await openCheckInFromDrawer();
    fillAndSubmitCheckIn();

    expect(await screen.findByTestId('checkin-exam-fee-unpaid')).toHaveTextContent(
      'Chưa thanh toán phí khám',
    );
    expect(screen.getByText('220.000 VNĐ')).toBeInTheDocument();

    const routing = await screen.findByTestId('checkin-result-routing');
    expect(routing).toBeDisabled();
    expect(screen.getByTestId('checkin-result-routing-disabled-reason')).toHaveTextContent(
      'Chưa thanh toán phí khám',
    );
  });

  it('check-in với phí khám đã thanh toán -> không mở result modal kèm bước thu phí', async () => {
    mockWorkbenchApi('PAID');
    vi.spyOn(apiClient, 'post').mockResolvedValue({ data: checkInResponse(true) });
    renderWorkbench();

    await openCheckInFromDrawer();
    fillAndSubmitCheckIn();

    await waitFor(() =>
      expect(vi.mocked(apiClient.post)).toHaveBeenCalledWith(
        '/reception/appointments/31/check-in',
        expect.any(Object),
      ),
    );
    expect(await screen.findByTestId('checkin-success-view')).toBeInTheDocument();
    expect(screen.queryByTestId('checkin-result-routing')).toBeNull();
  });
});

describe('CheckInResultModal — gate Điều phối theo phí khám', () => {
  function renderResultModal(
    result: CheckInSuccessResult,
    onGoToRouting: (value: CheckInSuccessResult) => void,
  ) {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
      <QueryClientProvider client={queryClient}>
        <CheckInResultModal
          isOpen
          onClose={vi.fn()}
          result={result}
          appointmentIdOrCode={String(APPOINTMENT_ID)}
          withExamFee
          onGoToRouting={onGoToRouting}
        />
      </QueryClientProvider>,
    );
  }

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('phí đã thanh toán -> nút Điều phối mở và gọi handler', async () => {
    mockWorkbenchApi('PAID');
    const onGoToRouting = vi.fn();
    renderResultModal(checkInResponse(true), onGoToRouting);

    const routing = await screen.findByTestId('checkin-result-routing');
    await waitFor(() => expect(routing).toBeEnabled());
    fireEvent.click(routing);
    expect(onGoToRouting).toHaveBeenCalledOnce();
  });
});

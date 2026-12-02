import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { AppointmentListItem } from '@/features/appointment/types/appointment-list.types';
import { apiClient } from '@/shared/lib/axios';

import { PatientNowCard } from '../components/patient-now-card';

const RUNNING_APPOINTMENT = {
  id: 'apt-1',
  appointmentCode: 'APT-1',
  visitId: 9,
  visitCode: 'VIS-1',
  status: 'CHECKED_IN',
  queueNumber: null,
  scanCode: 'SCAN-1',
  journey: {
    visitCode: 'VIS-1',
    visitStatus: 'AWAITING_RESULTS',
    currentStep: 'AWAITING_RESULTS',
    nextAction: {
      instruction: 'Đến phòng khám Tim mạch nhận kết quả',
      destinationName: 'Phòng Tim mạch',
      roomLocation: 'Tầng 2 khu B',
      roomCode: '203',
    },
  },
} as unknown as AppointmentListItem;

function renderNowCard() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <PatientNowCard />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function mockApi(items: AppointmentListItem[], amountDue: number, charges: unknown[] = []) {
  return vi.spyOn(apiClient, 'get').mockImplementation(async (url) => {
    if (url === '/appointments/me') {
      return { data: { items, total: items.length, page: 1, pageSize: 10, totalPages: 1 } };
    }
    if (typeof url === 'string' && url.endsWith('/timeline')) {
      return {
        data: {
          visitCode: 'VIS-1',
          stages: [
            { code: 'CHECK_IN', label: 'Tiếp nhận', state: 'DONE' },
            {
              code: 'AWAITING_RESULTS',
              label: 'Chờ kết quả',
              state: 'CURRENT',
              location: 'Khu Cận lâm sàng',
            },
          ],
        },
      };
    }
    if (typeof url === 'string' && url.endsWith('/charges')) {
      return {
        data: {
          charges,
          settlementStatus: amountDue > 0 || charges.length > 0 ? 'UNPAID' : 'PAID',
          amountDue,
          payableTotal: amountDue,
        },
      };
    }
    throw new Error(`Unexpected request: ${String(url)}`);
  });
}

describe('PatientNowCard', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('hiện việc cần làm, phòng, STT "—" khi BE chưa cấp và nút QR khi còn nợ', async () => {
    mockApi([RUNNING_APPOINTMENT], 250000);
    renderNowCard();

    expect(await screen.findByTestId('patient-now-card')).toBeInTheDocument();
    expect(screen.getByTestId('now-instruction')).toHaveTextContent(
      'Đến phòng khám Tim mạch nhận kết quả',
    );
    expect(screen.getByTestId('now-room')).toHaveTextContent('Phòng Tim mạch • Tầng 2 khu B • 203');
    expect(screen.getByTestId('now-ticket')).toHaveTextContent('—');
    expect(screen.queryByTestId('now-waiting-ahead')).toBeNull();
    expect(screen.getByTestId('now-wait-note')).toHaveTextContent('Hệ thống tự báo khi tới lượt');
    expect(screen.getByRole('link', { name: 'Quét mã QR' })).toHaveAttribute('href', '/s/SCAN-1');
    expect(await screen.findByRole('button', { name: 'Thanh toán QR' })).toBeInTheDocument();
    expect(screen.getByText(/250\.000/)).toBeInTheDocument();
    expect(screen.queryByTestId('journey-payment')).toBeNull();
    expect(apiClient.get).toHaveBeenCalledWith('/patients/me/visits/VIS-1/timeline');
  });

  it('journey.payment có dữ liệu: hiện khối thanh toán mới và không lặp nút QR cũ', async () => {
    const appointment = {
      ...RUNNING_APPOINTMENT,
      journey: {
        ...RUNNING_APPOINTMENT.journey,
        payment: {
          stage: 'EXAM',
          charges: [
            {
              chargeId: 7,
              chargeType: 'EXAMINATION',
              serviceName: 'Phí khám',
              amount: 150000,
              paidAmount: 0,
              outstandingAmount: 150000,
              status: 'UNPAID',
              canPayByQr: true,
            },
          ],
          totalAmount: 150000,
          paidAmount: 0,
          outstandingAmount: 150000,
          qrAvailable: true,
          qrEndpoint: '/api/v1/visits/VIS-1/payments/qr',
          reason: null,
        },
      },
    } as AppointmentListItem;
    mockApi([appointment], 150000);
    renderNowCard();

    expect(await screen.findByTestId('journey-payment')).toHaveTextContent(
      'Cần thanh toán phí khám',
    );
    expect(screen.getAllByRole('button', { name: 'Thanh toán QR' })).toHaveLength(1);
  });

  it('ẩn hoàn toàn khi bệnh nhân không có lượt đang chạy', async () => {
    mockApi([], 0);
    renderNowCard();

    await waitFor(() =>
      expect(screen.queryByTestId('patient-now-card-skeleton')).not.toBeInTheDocument(),
    );
    expect(screen.queryByTestId('patient-now-card')).not.toBeInTheDocument();
  });

  it('hiện số người chờ và dùng STT từ queuePosition khi BE chưa cấp nguồn khác', async () => {
    const appointment = {
      ...RUNNING_APPOINTMENT,
      journey: {
        ...RUNNING_APPOINTMENT.journey,
        queuePosition: {
          ticketNo: 'A012',
          status: 'WAITING',
          roomName: 'Phòng Nội 102',
          roomLocation: 'Tầng 1',
          waitingAhead: 3,
          servicePointId: 12,
        },
      },
    } as AppointmentListItem;
    mockApi([appointment], 0);
    renderNowCard();

    expect(await screen.findByTestId('now-waiting-ahead')).toHaveTextContent(
      'Còn 3 người trước bạn',
    );
    expect(screen.getByTestId('now-ticket')).toHaveTextContent('A012');
  });

  it('EXAM_PAYMENT_PENDING: dòng chờ, STT "—" và QR đúng tiền phí khám từ charges', async () => {
    const appointment = {
      ...RUNNING_APPOINTMENT,
      queueNumber: null,
      journey: {
        visitCode: 'VIS-1',
        visitStatus: 'CHECKED_IN',
        currentStep: 'EXAM_PAYMENT_PENDING',
        nextAction: {
          instruction: 'Thanh toán phí khám 200.000 VNĐ tại quầy lễ tân',
          destinationType: 'CASHIER',
        },
      },
    } as AppointmentListItem;
    mockApi([appointment], 0, [
      {
        chargeId: 1001,
        chargeType: 'EXAMINATION',
        unitPrice: 200000,
        lineSettlementStatus: 'UNPAID',
        baselineStatus: 'UNPAID',
        chargeStatus: 'ACTIVE',
      },
    ]);
    renderNowCard();

    expect(await screen.findByTestId('now-instruction')).toHaveTextContent(
      'Thanh toán phí khám 200.000 VNĐ tại quầy lễ tân',
    );
    expect(screen.getByTestId('now-ticket')).toHaveTextContent('—');
    expect(screen.getByTestId('now-wait-note')).toHaveTextContent('Hệ thống tự báo khi tới lượt');
    expect(await screen.findByRole('button', { name: 'Thanh toán QR' })).toBeInTheDocument();
    expect(screen.getByText(/Còn 200\.000 VNĐ chưa thanh toán/)).toBeInTheDocument();
  });

  it('EXAM_PAYMENT_PENDING ưu tiên số còn thiếu (amountDue) trước tiền phí khám', async () => {
    const appointment = {
      ...RUNNING_APPOINTMENT,
      queueNumber: null,
      journey: {
        visitCode: 'VIS-1',
        visitStatus: 'CHECKED_IN',
        currentStep: 'EXAM_PAYMENT_PENDING',
        nextAction: { instruction: 'Thanh toán phần phí khám còn thiếu' },
      },
    } as AppointmentListItem;
    mockApi([appointment], 50000, [
      {
        chargeId: 1001,
        chargeType: 'EXAMINATION',
        unitPrice: 100000,
        lineSettlementStatus: 'UNPAID',
        baselineStatus: 'UNPAID',
        chargeStatus: 'ACTIVE',
      },
    ]);
    renderNowCard();

    expect(await screen.findByRole('button', { name: 'Thanh toán QR' })).toBeInTheDocument();
    expect(screen.getByText(/Còn 50\.000 VNĐ chưa thanh toán/)).toBeInTheDocument();
    expect(screen.queryByText(/Còn 100\.000 VNĐ chưa thanh toán/)).toBeNull();
  });

  it('EXAM_PAYMENT_PENDING thiếu dòng EXAMINATION -> báo thiếu dữ liệu, không hiện QR', async () => {
    const appointment = {
      ...RUNNING_APPOINTMENT,
      journey: {
        visitCode: 'VIS-1',
        visitStatus: 'CHECKED_IN',
        currentStep: 'EXAM_PAYMENT_PENDING',
        nextAction: { instruction: 'Thanh toán phí khám tại quầy lễ tân' },
      },
    } as AppointmentListItem;
    mockApi([appointment], 0);
    renderNowCard();

    expect(await screen.findByTestId('now-exam-fee-unknown')).toHaveTextContent(
      'Chưa có dữ liệu phí khám',
    );
    expect(screen.queryByRole('button', { name: 'Thanh toán QR' })).toBeNull();
    expect(screen.getByTestId('now-ticket')).toHaveTextContent('—');
  });

  it('báo "Đến lượt bạn" khi waitingAhead = 0', async () => {
    const appointment = {
      ...RUNNING_APPOINTMENT,
      journey: {
        ...RUNNING_APPOINTMENT.journey,
        queuePosition: {
          ticketNo: null,
          status: 'CALLED',
          roomName: null,
          roomLocation: null,
          waitingAhead: 0,
          servicePointId: 12,
        },
      },
    } as AppointmentListItem;
    mockApi([appointment], 0);
    renderNowCard();

    expect(await screen.findByTestId('now-waiting-ahead')).toHaveTextContent('Đến lượt bạn');
    expect(screen.getByTestId('now-ticket')).toHaveTextContent('—');
  });
});

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { VisitChargesResponse } from '@/features/payment/types/payment.types';

import {
  collectReceptionCashPaymentApi,
  fetchReceptionVisitChargesApi,
} from '../api/reception-cash-payment.api';
import { fetchCheckInResult } from '../api/reception.api';
import type * as ReceptionApiModule from '../api/reception.api';
import { CheckInResultModal } from '../components/checkin-result-modal';
import type { CheckInSuccessResult } from '../types/checkin.types';

vi.mock('../api/reception.api', async (importOriginal) => {
  const actual = await importOriginal<typeof ReceptionApiModule>();
  return { ...actual, fetchCheckInResult: vi.fn() };
});

vi.mock('../api/reception-cash-payment.api', () => ({
  fetchReceptionVisitChargesApi: vi.fn(),
  generateReceptionQrPaymentApi: vi.fn(),
  collectReceptionCashPaymentApi: vi.fn(),
}));

const CHARGES: VisitChargesResponse = {
  visitId: 1001,
  visitCode: 'VIS-1',
  visitStatus: 'CHECKED_IN',
  patientId: 11,
  charges: [
    {
      chargeId: 1001,
      chargeSource: 'PERSISTED',
      serviceId: 1,
      serviceCode: 'EX-GI-01',
      serviceName: 'Khám lần đầu',
      diagnosticOrderId: null,
      unitPrice: 200000,
      paymentRequirement: 'REQUIRED',
      payable: true,
      chargeDataStatus: 'VALID',
      chargeType: 'EXAMINATION',
      chargeStatus: 'ACTIVE',
      lineSettlementStatus: 'UNPAID',
      baselineStatus: 'UNPAID',
      paymentStatus: null,
    },
  ],
  payableTotal: 200000,
  hasUnpricedPayableCharges: false,
  amountDue: 200000,
  currency: 'VND',
  recognizedPaidTotal: 0,
  settlementStatus: 'UNPAID',
  paymentId: null,
  paymentCode: null,
  paymentStatus: 'UNPAID',
  paymentAmount: null,
  paymentMethod: null,
  paidAt: null,
  externalReference: null,
  canPayByQr: true,
};

const PENDING: CheckInSuccessResult = {
  visitId: '1001',
  visitCode: 'VIS-1',
  ticketNo: null,
  patientName: 'Trần Quốc Bảo',
  roomName: 'P.205',
  departmentName: 'Khoa Nội',
  doctorName: 'BS. Nguyễn Văn Hùng',
  checkedInAt: '09:20',
  visitStatus: 'CHECKED_IN',
  isExaminationFeePaid: false,
  examinationFee: { chargeId: '1001', amount: 200000, currency: 'VND' },
};

function renderModal() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <CheckInResultModal
        isOpen
        onClose={vi.fn()}
        result={PENDING}
        appointmentIdOrCode="77"
        withExamFee
      />
    </QueryClientProvider>,
  );
}

afterEach(() => {
  vi.mocked(fetchReceptionVisitChargesApi).mockReset();
  vi.mocked(collectReceptionCashPaymentApi).mockReset();
  vi.mocked(fetchCheckInResult).mockReset();
});

describe('CheckInResultModal — refetch sau khi thu phí khám', () => {
  it('thu tiền mặt xong -> refetch check-in result và hiện STT mới', async () => {
    vi.mocked(fetchReceptionVisitChargesApi).mockResolvedValue(CHARGES);
    vi.mocked(collectReceptionCashPaymentApi).mockResolvedValue({} as never);
    vi.mocked(fetchCheckInResult).mockResolvedValue({
      ...PENDING,
      ticketNo: 'A099',
      queueNumber: 9,
      visitStatus: 'WAITING',
      isExaminationFeePaid: true,
      examinationFee: null,
      waitingCountBefore: 2,
      estimatedWaitMinutes: 10,
    });

    renderModal();

    expect(screen.queryByText(/Số Thứ Tự:/i)).toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: /Thu tiền mặt/i }));
    fireEvent.click(screen.getByRole('button', { name: /Xác nhận đã thu tiền/i }));

    await waitFor(() => expect(fetchCheckInResult).toHaveBeenCalledWith('77'));
    expect(await screen.findByText('A099')).toBeInTheDocument();
    expect(screen.getByText(/Số Thứ Tự:/i)).toBeInTheDocument();
    expect(screen.getByText('2 người')).toBeInTheDocument();
  });
});

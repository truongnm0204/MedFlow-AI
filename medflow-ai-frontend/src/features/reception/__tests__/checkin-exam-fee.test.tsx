import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type {
  CollectCashPaymentResponse,
  GenerateQrPaymentResponse,
  VisitChargesResponse,
} from '@/features/payment/types/payment.types';

import {
  collectReceptionCashPaymentApi,
  fetchReceptionVisitChargesApi,
  generateReceptionQrPaymentApi,
} from '../api/reception-cash-payment.api';
import { CheckInExamFeeStep } from '../components/checkin-exam-fee-step';
import { CheckInModal } from '../components/checkin-modal';
import type { CheckInSuccessResult, ScheduledCheckInAppointment } from '../types/checkin.types';
import { resolveExaminationFee } from '../utils/examination-fee';

vi.mock('../api/reception-cash-payment.api', () => ({
  fetchReceptionVisitChargesApi: vi.fn(),
  collectReceptionCashPaymentApi: vi.fn(),
  generateReceptionQrPaymentApi: vi.fn(),
}));

const VISIT = 'VIS-202612-1001';

function makeCharges(status: 'UNPAID' | 'PAID' | 'WAIVED'): VisitChargesResponse {
  return {
    visitId: 1001,
    visitCode: VISIT,
    visitStatus: 'CHECKED_IN',
    patientId: 11,
    charges: [
      {
        chargeId: 1001,
        chargeSource: 'PERSISTED',
        serviceId: 1,
        serviceCode: 'EX-GI-01',
        serviceName: 'Khám Cơ xương khớp lần đầu',
        diagnosticOrderId: null,
        unitPrice: 200000,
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
    payableTotal: status === 'UNPAID' ? 200000 : 0,
    hasUnpricedPayableCharges: false,
    amountDue: status === 'UNPAID' ? 200000 : 0,
    currency: 'VND',
    recognizedPaidTotal: status === 'UNPAID' ? 0 : 200000,
    settlementStatus: status === 'UNPAID' ? 'UNPAID' : 'PAID',
    paymentId: null,
    paymentCode: null,
    paymentStatus: status === 'UNPAID' ? 'UNPAID' : 'PAID',
    paymentAmount: status === 'UNPAID' ? null : 200000,
    paymentMethod: null,
    paidAt: null,
    externalReference: null,
    canPayByQr: status === 'UNPAID',
  };
}

const APPOINTMENT: ScheduledCheckInAppointment = {
  id: '77',
  appointmentId: 77,
  appointmentCode: 'APT-2026-0077',
  patientCode: 'BN-000091',
  patientName: 'Trần Quốc Bảo',
  gender: 'MALE',
  birthYear: 1986,
  identityCard: '****** (Đã xác thực CCCD)',
  phoneNumber: '0912 345 678',
  doctorName: 'BS.CKII Nguyễn Văn Hùng',
  department: 'Khoa Nội',
  roomName: 'Phòng 205',
  time: '09:00 - 09:30',
  date: 'Thứ Tư, 02/12/2026',
  status: 'BOOKED',
};

const SUCCESS: CheckInSuccessResult = {
  visitId: '1001',
  visitCode: VISIT,
  ticketNo: 'A018',
  patientName: APPOINTMENT.patientName,
  patientCode: APPOINTMENT.patientCode,
  roomName: APPOINTMENT.roomName,
  doctorName: APPOINTMENT.doctorName,
  checkedInAt: '09:20',
};

function renderWithClient(node: React.ReactNode) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(<QueryClientProvider client={queryClient}>{node}</QueryClientProvider>);
}

function submitValidCheckIn() {
  fireEvent.change(screen.getByLabelText(/Lý do đến khám hôm nay/i), {
    target: { value: 'Tái khám huyết áp định kỳ' },
  });
  fireEvent.click(
    screen.getByRole('checkbox', {
      name: /Đã đối chiếu thông tin CCCD \/ VNeID trùng khớp/i,
    }),
  );
  fireEvent.click(screen.getByRole('button', { name: /Xác nhận Check-in & Cấp STT/i }));
}

afterEach(() => {
  vi.mocked(fetchReceptionVisitChargesApi).mockReset();
  vi.mocked(collectReceptionCashPaymentApi).mockReset();
  vi.mocked(generateReceptionQrPaymentApi).mockReset();
});

describe('resolveExaminationFee', () => {
  it('unpaid -> unpaid với đúng chargeIds và số tiền', () => {
    expect(resolveExaminationFee(makeCharges('UNPAID'))).toEqual({
      kind: 'unpaid',
      amount: 200000,
      chargeIds: [1001],
      reason: 'Chưa thanh toán phí khám',
    });
  });

  it('PAID/WAIVED -> paid; thiếu dòng EXAMINATION -> unknown', () => {
    expect(resolveExaminationFee(makeCharges('PAID')).kind).toBe('paid');
    expect(resolveExaminationFee(makeCharges('WAIVED')).kind).toBe('paid');
    expect(resolveExaminationFee({ ...makeCharges('UNPAID'), charges: [] })).toEqual({
      kind: 'unknown',
      amount: 0,
      chargeIds: [],
      reason: 'Chưa có dữ liệu phí khám',
    });
  });
});

describe('CheckInExamFeeStep', () => {
  it('chưa trả -> hiện thu phí và báo gate chưa sẵn sàng', async () => {
    vi.mocked(fetchReceptionVisitChargesApi).mockResolvedValue(makeCharges('UNPAID'));
    const onGateChange = vi.fn();
    renderWithClient(
      <CheckInExamFeeStep
        visitIdOrCode={VISIT}
        patientName={APPOINTMENT.patientName}
        onGateChange={onGateChange}
      />,
    );

    expect(await screen.findByTestId('checkin-exam-fee-unpaid')).toHaveTextContent(
      'Chưa thanh toán phí khám',
    );
    expect(screen.getByText('200.000 VNĐ')).toBeInTheDocument();
    await waitFor(() =>
      expect(onGateChange).toHaveBeenLastCalledWith(false, 'Chưa thanh toán phí khám'),
    );
  });

  it('cờ BE false thắng charges PAID cũ: vẫn chưa trả, tiền ưu tiên examinationFee.amount', async () => {
    vi.mocked(fetchReceptionVisitChargesApi).mockResolvedValue(makeCharges('PAID'));
    const onGateChange = vi.fn();
    renderWithClient(
      <CheckInExamFeeStep
        visitIdOrCode={VISIT}
        patientName={APPOINTMENT.patientName}
        isExaminationFeePaid={false}
        examinationFee={{
          chargeId: '1001',
          amount: 350000,
          outstandingAmount: 150000,
          currency: 'VND',
        }}
        onGateChange={onGateChange}
      />,
    );

    expect(await screen.findByTestId('checkin-exam-fee-unpaid')).toBeInTheDocument();
    expect(screen.getByText('150.000 VNĐ')).toBeInTheDocument();
    expect(screen.queryByText('350.000 VNĐ')).toBeNull();
    await waitFor(() =>
      expect(onGateChange).toHaveBeenLastCalledWith(false, 'Chưa thanh toán phí khám'),
    );
  });

  it('cờ BE true thắng charges UNPAID: mở gate ngay', async () => {
    vi.mocked(fetchReceptionVisitChargesApi).mockResolvedValue(makeCharges('UNPAID'));
    const onGateChange = vi.fn();
    renderWithClient(
      <CheckInExamFeeStep
        visitIdOrCode={VISIT}
        patientName="Bệnh nhân"
        isExaminationFeePaid
        onGateChange={onGateChange}
      />,
    );

    expect(await screen.findByTestId('checkin-exam-fee-paid')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Thanh toán QR/i })).toBeNull();
    await waitFor(() => expect(onGateChange).toHaveBeenLastCalledWith(true, null));
  });

  it('cờ null + không có dòng EXAMINATION -> chặn kèm "Chưa có dữ liệu phí khám"', async () => {
    vi.mocked(fetchReceptionVisitChargesApi).mockResolvedValue({
      ...makeCharges('UNPAID'),
      charges: [],
    });
    const onGateChange = vi.fn();
    renderWithClient(
      <CheckInExamFeeStep
        visitIdOrCode={VISIT}
        patientName="Bệnh nhân"
        isExaminationFeePaid={null}
        onGateChange={onGateChange}
      />,
    );

    expect(await screen.findByTestId('checkin-exam-fee-unknown')).toHaveTextContent(
      'Chưa có dữ liệu phí khám',
    );
    await waitFor(() =>
      expect(onGateChange).toHaveBeenLastCalledWith(false, 'Chưa có dữ liệu phí khám'),
    );
  });

  it('đã trả/waived -> mở gate và không hiện nút thu', async () => {
    vi.mocked(fetchReceptionVisitChargesApi).mockResolvedValue(makeCharges('PAID'));
    const onGateChange = vi.fn();
    renderWithClient(
      <CheckInExamFeeStep
        visitIdOrCode={VISIT}
        patientName="Bệnh nhân"
        onGateChange={onGateChange}
      />,
    );

    expect(await screen.findByTestId('checkin-exam-fee-paid')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Thanh toán QR/i })).toBeNull();
    await waitFor(() => expect(onGateChange).toHaveBeenLastCalledWith(true, null));
  });

  it('mở QR đúng visitChargeIds và số tiền', async () => {
    vi.mocked(fetchReceptionVisitChargesApi).mockResolvedValue(makeCharges('UNPAID'));
    vi.mocked(generateReceptionQrPaymentApi).mockResolvedValue({
      visitId: 1001,
      visitCode: VISIT,
      paymentId: 9,
      paymentCode: 'PAY-9',
      amount: 200000,
      currency: 'VND',
      status: 'PENDING',
      qrPayload: 'QR-PAYLOAD',
      bankBin: '970422',
      accountNumber: '0123456789',
      accountName: 'BENH VIEN MEDFLOW',
      transferContent: 'PAY-9',
      issueKind: 'CREATED',
    } satisfies GenerateQrPaymentResponse);

    renderWithClient(
      <CheckInExamFeeStep visitIdOrCode={VISIT} patientName="Bệnh nhân" onGateChange={vi.fn()} />,
    );

    fireEvent.click(await screen.findByRole('button', { name: /Thanh toán QR/i }));
    await waitFor(() =>
      expect(generateReceptionQrPaymentApi).toHaveBeenCalledWith(VISIT, {
        visitChargeIds: [1001],
        idempotencyKey: expect.any(String),
      }),
    );
    expect(screen.getAllByText(/200\.000 VNĐ/).length).toBeGreaterThan(0);
  });

  it('thu tiền mặt xong -> đóng modal và mở gate', async () => {
    vi.mocked(fetchReceptionVisitChargesApi)
      .mockResolvedValueOnce(makeCharges('UNPAID'))
      .mockResolvedValue(makeCharges('PAID'));
    vi.mocked(collectReceptionCashPaymentApi).mockResolvedValue({
      visitId: 1001,
      visitCode: VISIT,
      paymentId: 10,
      paymentCode: 'CASH-10',
      amount: 200000,
      currency: 'VND',
      status: 'PAID',
      paymentMethod: 'CASH',
      collectedByStaffId: 5,
      collectedByStaffName: 'Lễ tân',
      idempotencyKey: 'key',
      paidAt: '2026-12-03T09:30:00',
      isIdempotentReplay: false,
      allocations: [],
    } satisfies CollectCashPaymentResponse);

    const onPaid = vi.fn();
    renderWithClient(
      <CheckInExamFeeStep
        visitIdOrCode={VISIT}
        patientName="Bệnh nhân"
        onGateChange={vi.fn()}
        onPaid={onPaid}
      />,
    );

    fireEvent.click(await screen.findByRole('button', { name: /Thu tiền mặt/i }));
    fireEvent.click(screen.getByRole('button', { name: /Xác nhận đã thu tiền/i }));

    await waitFor(() =>
      expect(collectReceptionCashPaymentApi).toHaveBeenCalledWith(VISIT, {
        visitChargeIds: [1001],
        idempotencyKey: expect.any(String),
        notes: 'Thu phí khám tại quầy check-in',
      }),
    );
    expect(await screen.findByTestId('checkin-exam-fee-paid')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Xác nhận đã thu tiền/i })).toBeNull();
    expect(onPaid).toHaveBeenCalledOnce();
  });
});

describe('CheckInModal — chặn Chờ khám khi chưa trả phí khám', () => {
  it('chưa trả -> nút Điều phối bị khoá kèm lý do', async () => {
    vi.mocked(fetchReceptionVisitChargesApi).mockResolvedValue(makeCharges('UNPAID'));
    renderWithClient(
      <CheckInModal
        isOpen
        onClose={vi.fn()}
        appointment={APPOINTMENT}
        onSubmit={async () => SUCCESS}
        onGoToRouting={vi.fn()}
      />,
    );

    submitValidCheckIn();

    const routing = await screen.findByRole('button', { name: 'Điều phối bác sĩ' });
    await waitFor(() => expect(routing).toBeDisabled());
    await waitFor(() =>
      expect(screen.getByTestId('checkin-routing-disabled-reason')).toHaveTextContent(
        'Chưa thanh toán phí khám',
      ),
    );
  });

  it('đã trả -> nút Điều phối mở', async () => {
    vi.mocked(fetchReceptionVisitChargesApi).mockResolvedValue(makeCharges('PAID'));
    renderWithClient(
      <CheckInModal
        isOpen
        onClose={vi.fn()}
        appointment={APPOINTMENT}
        onSubmit={async () => SUCCESS}
        onGoToRouting={vi.fn()}
      />,
    );

    submitValidCheckIn();

    const routing = await screen.findByRole('button', { name: 'Điều phối bác sĩ' });
    await waitFor(() => expect(routing).toBeEnabled());
    expect(screen.queryByTestId('checkin-routing-disabled-reason')).toBeNull();
  });
});

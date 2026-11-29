import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import * as paymentApi from '@/features/payment/api/payment.api';
import type { VisitChargesResponse } from '@/features/payment/types/payment.types';
import * as paymentExceptionApi from '@/features/payment-exceptions/api/payment-exception.api';
import type { PaymentExceptionDto } from '@/features/payment-exceptions/types/payment-exception.types';

import * as checkoutApi from '../api/administrative-checkout.api';
import { AdministrativeCheckoutModal } from '../components/administrative-checkout-modal';
import type { AdministrativeCheckoutStatusDto } from '../types/administrative-checkout.types';

const VISIT_CODE = 'VIS-202611-0077';

const BLOCKED_STATUS: AdministrativeCheckoutStatusDto = {
  visitId: 77,
  visitCode: VISIT_CODE,
  visitStatus: 'AWAITING_RESULTS',
  clinicalCompleted: false,
  clinicalCompletedAt: null,
  administrativeStatus: 'PENDING_DEBT',
  checkedOutAt: null,
  checkedOutByUserId: null,
  checkedOutByStaffName: null,
  note: null,
  totalUnpaidChargeAmount: 270000,
  exceptionCoveredAmount: 0,
  netOutstandingDebt: 270000,
  currency: 'VND',
  canCheckOut: false,
  blocked: true,
  blockingReasons: ['Còn công nợ chưa thanh toán 270.000 VNĐ'],
  openExceptionIds: [],
};

const READY_STATUS: AdministrativeCheckoutStatusDto = {
  ...BLOCKED_STATUS,
  administrativeStatus: 'READY',
  totalUnpaidChargeAmount: 0,
  netOutstandingDebt: 0,
  canCheckOut: true,
  blocked: false,
  blockingReasons: [],
};

const CHECKED_OUT_STATUS: AdministrativeCheckoutStatusDto = {
  ...READY_STATUS,
  administrativeStatus: 'CHECKED_OUT',
  checkedOutAt: '2026-11-28T12:00:00Z',
  checkedOutByUserId: 5,
  checkedOutByStaffName: 'Lễ tân Lê Lan',
  note: 'Bệnh nhân đã nhận hồ sơ',
};

const MOCK_CHARGES: VisitChargesResponse = {
  visitId: 77,
  visitCode: VISIT_CODE,
  visitStatus: 'AWAITING_RESULTS',
  patientId: 15,
  charges: [
    {
      chargeId: 401,
      chargeSource: 'PERSISTED',
      serviceId: 1,
      serviceCode: 'KHAM-01',
      serviceName: 'Khám Nội tổng quát',
      diagnosticOrderId: null,
      unitPrice: 120000,
      paymentRequirement: 'REQUIRED',
      payable: true,
      chargeDataStatus: 'VALID',
      chargeType: 'EXAMINATION',
      chargeStatus: 'ACTIVE',
      lineSettlementStatus: 'UNPAID',
      selectionStatus: 'ACCEPTED',
    },
    {
      chargeId: 402,
      chargeSource: 'PERSISTED',
      serviceId: 2,
      serviceCode: 'XN-01',
      serviceName: 'Xét nghiệm đường huyết',
      diagnosticOrderId: 920,
      unitPrice: 150000,
      paymentRequirement: 'REQUIRED',
      payable: true,
      chargeDataStatus: 'VALID',
      chargeType: 'DIAGNOSTIC',
      chargeStatus: 'ACTIVE',
      lineSettlementStatus: 'UNPAID',
      selectionStatus: 'ACCEPTED',
    },
    {
      chargeId: 403,
      chargeSource: 'PERSISTED',
      serviceId: 3,
      serviceCode: 'SA-03',
      serviceName: 'Siêu âm đã thanh toán',
      diagnosticOrderId: 921,
      unitPrice: 180000,
      paymentRequirement: 'REQUIRED',
      payable: false,
      chargeDataStatus: 'VALID',
      chargeType: 'DIAGNOSTIC',
      chargeStatus: 'ACTIVE',
      lineSettlementStatus: 'PAID',
      selectionStatus: 'ACCEPTED',
    },
  ],
  payableTotal: 450000,
  hasUnpricedPayableCharges: false,
  amountDue: 270000,
  currency: 'VND',
  recognizedPaidTotal: 180000,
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

const CREATED_EXCEPTION: PaymentExceptionDto = {
  id: 700,
  exceptionCode: 'EXC-0700',
  category: 'UNPAID_CHARGE',
  status: 'OPEN',
  amount: 120000,
  currency: 'VND',
  reason: 'Bệnh nhân chưa thanh toán, chuyển công nợ sang ngoại lệ',
  hospitalId: 1,
  visitId: 77,
  visitCode: VISIT_CODE,
  visitChargeId: 401,
  paymentId: null,
  paymentCode: null,
  paymentGatewayEventId: null,
  gatewayExternalId: null,
  gatewayOutcome: null,
  openedAt: '2026-11-28T11:30:00Z',
  openedByUserId: 5,
  openedByStaffName: 'Lễ tân Lê Lan',
  resolvedAt: null,
  resolvedByUserId: null,
  resolvedByStaffName: null,
  resolutionMethod: null,
  refundAmount: null,
  refundReceiptCode: null,
  refundedAt: null,
  resolutionNote: null,
};

function renderModal() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <AdministrativeCheckoutModal open initialVisitCode={VISIT_CODE} onClose={vi.fn()} />
    </QueryClientProvider>,
  );
}

describe('AdministrativeCheckoutModal (#876)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(checkoutApi, 'fetchAdministrativeCheckoutStatus').mockResolvedValue(BLOCKED_STATUS);
    vi.spyOn(checkoutApi, 'submitAdministrativeCheckout').mockResolvedValue(CHECKED_OUT_STATUS);
    vi.spyOn(paymentApi, 'fetchVisitChargesApi').mockResolvedValue(MOCK_CHARGES);
    vi.spyOn(paymentExceptionApi, 'createPaymentException').mockResolvedValue(CREATED_EXCEPTION);
  });

  it('hien thi cong no, ly do chan va chuyen khoan phi chua thanh toan sang ngoai le', async () => {
    renderModal();

    expect(await screen.findByText('Chưa hoàn tất lâm sàng')).toBeInTheDocument();
    expect(screen.getAllByText('270.000 VNĐ').length).toBeGreaterThan(0);
    expect(screen.getByText('Còn công nợ chưa thanh toán 270.000 VNĐ')).toBeInTheDocument();

    const checkoutButton = screen.getByRole('button', { name: 'Xác nhận check-out' });
    expect(checkoutButton).toBeDisabled();

    fireEvent.click(
      screen.getByRole('button', { name: 'Chuyển sang ngoại lệ cho Khám Nội tổng quát' }),
    );
    fireEvent.change(screen.getByLabelText('Lý do chuyển ngoại lệ cho Khám Nội tổng quát'), {
      target: { value: 'Bệnh nhân chưa thanh toán, chuyển công nợ sang ngoại lệ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận chuyển ngoại lệ' }));

    await waitFor(() => {
      expect(paymentExceptionApi.createPaymentException).toHaveBeenCalledWith({
        visitIdOrCode: VISIT_CODE,
        visitChargeId: 401,
        reason: 'Bệnh nhân chưa thanh toán, chuyển công nợ sang ngoại lệ',
      });
    });
    expect(
      await screen.findByText(/Đã chuyển khoản phí #401 sang ngoại lệ EXC-0700/),
    ).toBeInTheDocument();
  });

  it('cho phep check-out khi du dieu kien du chua hoan tat lam sang va gui ghi chu', async () => {
    vi.spyOn(checkoutApi, 'fetchAdministrativeCheckoutStatus').mockResolvedValue(READY_STATUS);

    renderModal();

    expect(await screen.findByText('Chưa hoàn tất lâm sàng')).toBeInTheDocument();
    expect(
      screen.getByText(
        'Đủ điều kiện check-out hành chính: không còn công nợ ròng ngoài các ngoại lệ đang mở.',
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /kết thúc lâm sàng|finalize/i }),
    ).not.toBeInTheDocument();

    const checkoutButton = screen.getByRole('button', { name: 'Xác nhận check-out' });
    expect(checkoutButton).toBeEnabled();

    fireEvent.change(screen.getByLabelText('Ghi chú check-out (tùy chọn)'), {
      target: { value: 'Bệnh nhân đã nhận hồ sơ' },
    });
    fireEvent.click(checkoutButton);

    await waitFor(() => {
      expect(checkoutApi.submitAdministrativeCheckout).toHaveBeenCalledWith(VISIT_CODE, {
        note: 'Bệnh nhân đã nhận hồ sơ',
      });
    });
    expect(await screen.findByText(/Đã check-out hành chính cho lượt khám/)).toBeInTheDocument();
  });
});

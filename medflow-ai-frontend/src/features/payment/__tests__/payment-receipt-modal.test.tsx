import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import * as receiptApi from '../api/payment-receipt.api';
import { PaymentReceiptModal } from '../components/payment-receipt-modal';
import type { PaymentReceiptDto } from '../types/payment-receipt.types';

const VISIT_CODE = 'VIS-202611-0088';

const MOCK_RECEIPT: PaymentReceiptDto = {
  paymentId: 880,
  receiptNumber: 'BN-2026-0001',
  receiptKind: 'PAYMENT',
  issuedAt: '2026-11-28T11:00:00Z',
  currency: 'VND',
  hospitalId: 1,
  hospitalCode: 'HOS-01',
  hospitalName: 'Bệnh viện Đa khoa MedFlow',
  visitCode: VISIT_CODE,
  patientCode: 'BN-0088',
  patientName: 'Trần Văn Nam',
  lines: [
    {
      visitChargeId: 401,
      chargeType: 'EXAMINATION',
      serviceCode: 'KHAM-01',
      serviceName: 'Khám Nội tổng quát',
      amount: 120000,
    },
    {
      visitChargeId: 402,
      chargeType: 'DIAGNOSTIC',
      serviceCode: 'XN-01',
      serviceName: 'Xét nghiệm đường huyết',
      amount: 150000,
    },
  ],
  totalAmount: 270000,
  paymentMethod: 'CASH',
  paymentMethodLabel: 'Tiền mặt',
  collectedByStaffName: 'Lê Thu Ngân',
  externalReference: 'REF-CASH-880',
};

function renderModal() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <PaymentReceiptModal
        open
        visitCode={VISIT_CODE}
        paymentIdOrCode={String(MOCK_RECEIPT.paymentId)}
        onClose={vi.fn()}
      />
    </QueryClientProvider>,
  );
}

describe('PaymentReceiptModal (#875)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(receiptApi, 'fetchPaymentReceipt').mockResolvedValue(MOCK_RECEIPT);
    vi.spyOn(receiptApi, 'printPaymentReceipt').mockResolvedValue(MOCK_RECEIPT);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('hien thi day du dong chi phi, tong tien va thong tin thu ngan', async () => {
    renderModal();

    expect(await screen.findByText('BN-2026-0001')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Biên nhận thanh toán' })).toBeInTheDocument();
    expect(screen.queryByText(/#875/)).not.toBeInTheDocument();
    expect(screen.getByText('MẪU BIÊN NHẬN THU TIỀN NGOẠI TRÚ')).toBeInTheDocument();
    expect(screen.getByText('Người nộp tiền')).toBeInTheDocument();
    expect(screen.getByText('Thu ngân lập phiếu')).toBeInTheDocument();
    expect(screen.getByText('Bệnh viện Đa khoa MedFlow')).toBeInTheDocument();
    expect(screen.getByText('Khám Nội tổng quát')).toBeInTheDocument();
    expect(screen.getByText('Xét nghiệm đường huyết')).toBeInTheDocument();
    expect(screen.getByText('120.000 VNĐ')).toBeInTheDocument();
    expect(screen.getByText('150.000 VNĐ')).toBeInTheDocument();
    expect(screen.getByText('270.000 VNĐ')).toBeInTheDocument();
    expect(screen.getByText('Tiền mặt')).toBeInTheDocument();
    expect(screen.getByText('Lê Thu Ngân')).toBeInTheDocument();
    expect(screen.getByText('REF-CASH-880')).toBeInTheDocument();
  });

  it('ghi nhan audit in qua API roi moi goi window.print', async () => {
    const print = vi.spyOn(window, 'print').mockImplementation(() => undefined);
    renderModal();

    await screen.findByText('BN-2026-0001');
    fireEvent.click(screen.getByRole('button', { name: 'In biên nhận' }));

    await waitFor(() => {
      expect(receiptApi.printPaymentReceipt).toHaveBeenCalledWith(
        VISIT_CODE,
        String(MOCK_RECEIPT.paymentId),
      );
    });
    await waitFor(() => {
      expect(print).toHaveBeenCalledTimes(1);
    });
  });

  it('khong in khi API audit that bai va hien thi loi', async () => {
    const print = vi.spyOn(window, 'print').mockImplementation(() => undefined);
    vi.spyOn(receiptApi, 'printPaymentReceipt').mockRejectedValue(
      new Error('Không thể ghi nhận lệnh in biên nhận.'),
    );

    renderModal();

    await screen.findByText('BN-2026-0001');
    fireEvent.click(screen.getByRole('button', { name: 'In biên nhận' }));

    expect(await screen.findByText('Không thể ghi nhận lệnh in biên nhận.')).toBeInTheDocument();
    expect(print).not.toHaveBeenCalled();
  });
});

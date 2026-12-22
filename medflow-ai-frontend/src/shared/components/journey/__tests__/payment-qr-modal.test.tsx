import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type {
  QrPaymentResponseDto,
  VisitChargesResponseDto,
} from '@/features/payment/types/payment.types';
import { apiClient } from '@/shared/lib/axios';

import { PaymentQrModal } from '../payment-qr-modal';

const qrDto: QrPaymentResponseDto = {
  visitId: 10,
  visitCode: 'VIS-1',
  paymentId: 5,
  paymentCode: 'MF5',
  amount: 120000,
  currency: 'VND',
  status: 'PENDING',
  qrPayload: '000201010212',
  bankBin: '970422',
  accountNumber: '0123456789',
  accountName: 'BENH VIEN DEMO',
  transferContent: 'MF5',
  issueKind: 'CREATED',
};

const chargesDto: VisitChargesResponseDto = {
  visitId: 10,
  visitCode: 'VIS-1',
  visitStatus: 'CHECKED_IN',
  patientId: 1,
  charges: [],
  payableTotal: 120000,
  hasUnpricedPayableCharges: false,
  amountDue: 120000,
  currency: 'VND',
  recognizedPaidTotal: 0,
  settlementStatus: 'UNPAID',
  paymentId: null,
  paymentCode: null,
  paymentStatus: 'UNPAID',
  paymentAmount: null,
  paymentMethod: 'VIETQR',
  paidAt: null,
  externalReference: null,
  canPayByQr: true,
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe('PaymentQrModal — endpoint do BE trả', () => {
  it('gọi đúng qrEndpoint của journey.payment (bỏ prefix /api/v1) với visitChargeIds', async () => {
    vi.spyOn(apiClient, 'get').mockResolvedValue({ data: chargesDto });
    const post = vi.spyOn(apiClient, 'post').mockResolvedValue({ data: qrDto });

    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <PaymentQrModal
          open
          amount={120000}
          visitIdOrCode="VIS-1"
          visitChargeIds={[11]}
          qrEndpoint="/api/v1/visits/VIS-1/payments/qr"
          onClose={vi.fn()}
          onPaid={vi.fn()}
        />
      </QueryClientProvider>,
    );

    await waitFor(() => expect(post).toHaveBeenCalled());
    expect(post).toHaveBeenCalledWith(
      '/visits/VIS-1/payments/qr',
      expect.objectContaining({ visitChargeIds: [11] }),
    );
  });

  it('onPaid + onClose khi khoản trong QR đã PAID dù settlementStatus tổng còn UNPAID', async () => {
    const partialCharges: VisitChargesResponseDto = {
      ...chargesDto,
      charges: [
        {
          chargeId: 11,
          chargeSource: 'PERSISTED',
          serviceId: 1,
          serviceCode: 'XN-CTM',
          serviceName: 'Xét nghiệm công thức máu',
          diagnosticOrderId: 501,
          unitPrice: 120000,
          paymentRequirement: 'REQUIRED',
          payable: true,
          chargeDataStatus: 'VALID',
          chargeType: 'DIAGNOSTIC',
          chargeStatus: 'ACTIVE',
          lineSettlementStatus: 'PAID',
          paymentStatus: 'PAID',
        },
        {
          chargeId: 12,
          chargeSource: 'PERSISTED',
          serviceId: 2,
          serviceCode: 'SA-BUNG',
          serviceName: 'Siêu âm bụng',
          diagnosticOrderId: 502,
          unitPrice: 100000,
          paymentRequirement: 'REQUIRED',
          payable: true,
          chargeDataStatus: 'VALID',
          chargeType: 'DIAGNOSTIC',
          chargeStatus: 'ACTIVE',
          lineSettlementStatus: 'UNPAID',
          paymentStatus: null,
        },
      ],
    };
    const partialQr: QrPaymentResponseDto = {
      ...qrDto,
      status: 'PENDING',
      amount: 120000,
      allocations: [
        {
          visitChargeId: 11,
          serviceName: 'Xét nghiệm công thức máu',
          allocatedAmount: 120000,
          status: 'PENDING',
        },
      ],
    };
    vi.spyOn(apiClient, 'get').mockResolvedValue({ data: partialCharges });
    vi.spyOn(apiClient, 'post').mockResolvedValue({ data: partialQr });
    const onPaid = vi.fn();
    const onClose = vi.fn();

    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <PaymentQrModal
          open
          amount={120000}
          visitIdOrCode="VIS-1"
          qrEndpoint="/api/v1/visits/VIS-1/payments/qr"
          onClose={onClose}
          onPaid={onPaid}
        />
      </QueryClientProvider>,
    );

    await waitFor(() => expect(onPaid).toHaveBeenCalledTimes(1));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

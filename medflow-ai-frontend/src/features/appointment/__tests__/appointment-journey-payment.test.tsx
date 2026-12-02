import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type * as JourneyComponents from '@/shared/components/journey';

import { AppointmentJourneyPaymentBlock } from '../components/appointment-journey-payment';
import type { AppointmentJourneyPaymentDto } from '../types/appointment-journey.types';

vi.mock('@/shared/components/journey', async (importOriginal) => {
  const actual = await importOriginal<typeof JourneyComponents>();
  return {
    ...actual,
    PaymentQrModal: (props: {
      open: boolean;
      amount: number;
      visitChargeIds?: number[] | null;
      visitIdOrCode?: string | null;
      qrEndpoint?: string | null;
      onPaid: () => void;
    }) =>
      props.open ? (
        <div
          data-testid="mock-qr-modal"
          data-amount={props.amount}
          data-charge-ids={(props.visitChargeIds ?? []).join(',')}
          data-visit={props.visitIdOrCode ?? ''}
          data-endpoint={props.qrEndpoint ?? ''}
        >
          <button type="button" onClick={props.onPaid}>
            mock-paid
          </button>
        </div>
      ) : null,
  };
});

function buildPayment(
  overrides: Partial<AppointmentJourneyPaymentDto> = {},
): AppointmentJourneyPaymentDto {
  return {
    stage: 'CLS',
    charges: [
      {
        chargeId: 11,
        chargeType: 'DIAGNOSTIC',
        serviceName: 'Xét nghiệm máu',
        amount: 200000,
        paidAmount: 0,
        outstandingAmount: 200000,
        status: 'UNPAID',
        canPayByQr: true,
      },
      {
        chargeId: 12,
        chargeType: 'DIAGNOSTIC',
        serviceName: null,
        amount: 50000,
        paidAmount: 0,
        outstandingAmount: 50000,
        status: 'UNPAID',
        canPayByQr: false,
      },
    ],
    totalAmount: 250000,
    paidAmount: 0,
    outstandingAmount: 250000,
    qrAvailable: true,
    qrEndpoint: '/api/v1/visits/VIS-1/payments/qr',
    reason: null,
    ...overrides,
  };
}

function renderBlock(payment: AppointmentJourneyPaymentDto) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <AppointmentJourneyPaymentBlock payment={payment} visitCode="VIS-1" />
    </QueryClientProvider>,
  );
  return queryClient;
}

describe('AppointmentJourneyPaymentBlock', () => {
  it('đổi nhãn giai đoạn EXAM/CLS/MEDICINE và fallback viện phí khi stage null', () => {
    const { rerender } = render(
      <QueryClientProvider client={new QueryClient()}>
        <AppointmentJourneyPaymentBlock
          payment={buildPayment({ stage: 'EXAM' })}
          visitCode="VIS-1"
        />
      </QueryClientProvider>,
    );
    expect(screen.getByTestId('journey-payment-title')).toHaveTextContent(
      'Cần thanh toán phí khám',
    );

    const cases: Array<[AppointmentJourneyPaymentDto['stage'], string]> = [
      ['CLS', 'Cần thanh toán cận lâm sàng'],
      ['MEDICINE', 'Cần thanh toán tiền thuốc'],
      [null, 'Cần thanh toán viện phí'],
    ];
    for (const [stage, label] of cases) {
      rerender(
        <QueryClientProvider client={new QueryClient()}>
          <AppointmentJourneyPaymentBlock payment={buildPayment({ stage })} visitCode="VIS-1" />
        </QueryClientProvider>,
      );
      expect(screen.getByTestId('journey-payment-title')).toHaveTextContent(label);
    }
  });

  it('liệt kê khoản (serviceName hoặc chargeType) và tổng còn phải trả của BE', () => {
    renderBlock(buildPayment());

    const rows = screen.getAllByTestId('journey-payment-charge');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent('Xét nghiệm máu');
    expect(rows[0]).toHaveTextContent('200.000 VNĐ');
    expect(rows[1]).toHaveTextContent('DIAGNOSTIC');
    expect(screen.getByTestId('journey-payment-total')).toHaveTextContent('250.000 VNĐ');
  });

  it('qrAvailable: mở modal thanh toán với đúng visitChargeIds chỉ gồm canPayByQr', () => {
    renderBlock(buildPayment());

    fireEvent.click(screen.getByTestId('journey-payment-pay'));

    const modal = screen.getByTestId('mock-qr-modal');
    expect(modal).toHaveAttribute('data-amount', '250000');
    expect(modal).toHaveAttribute('data-charge-ids', '11');
    expect(modal).toHaveAttribute('data-visit', 'VIS-1');
    expect(modal).toHaveAttribute('data-endpoint', '/api/v1/visits/VIS-1/payments/qr');
  });

  it('qrAvailable=false: hiện reason và không có nút thanh toán', () => {
    renderBlock(buildPayment({ qrAvailable: false, reason: 'Chưa có kết nối cổng thanh toán' }));

    expect(screen.getByTestId('journey-payment-reason')).toHaveTextContent(
      'Chưa có kết nối cổng thanh toán',
    );
    expect(screen.queryByTestId('journey-payment-pay')).toBeNull();
    expect(screen.getByTestId('journey-payment-total')).toHaveTextContent('250.000 VNĐ');
  });

  it('MEDICINE thu tại quầy: hiện reason, không có nút QR', () => {
    renderBlock(
      buildPayment({
        stage: 'MEDICINE',
        charges: [
          {
            chargeId: 21,
            chargeType: 'PRESCRIPTION',
            serviceName: 'Đơn thuốc',
            amount: 80000,
            paidAmount: 0,
            outstandingAmount: 80000,
            status: 'UNPAID',
            canPayByQr: false,
          },
        ],
        totalAmount: 80000,
        outstandingAmount: 80000,
        qrAvailable: false,
        reason: 'Thanh toán và nhận thuốc tại quầy thuốc',
      }),
    );

    expect(screen.getByTestId('journey-payment-title')).toHaveTextContent(
      'Cần thanh toán tiền thuốc',
    );
    expect(screen.getByTestId('journey-payment-reason')).toHaveTextContent(
      'Thanh toán và nhận thuốc tại quầy thuốc',
    );
    expect(screen.queryByTestId('journey-payment-pay')).toBeNull();
  });

  it('không hiện khối khi outstandingAmount = 0', () => {
    renderBlock(
      buildPayment({
        charges: [
          {
            chargeId: 11,
            chargeType: 'EXAMINATION',
            serviceName: 'Phí khám',
            amount: 200000,
            paidAmount: 200000,
            outstandingAmount: 0,
            status: 'PAID',
            canPayByQr: false,
          },
        ],
        paidAmount: 200000,
        outstandingAmount: 0,
        qrAvailable: false,
      }),
    );

    expect(screen.queryByTestId('journey-payment')).toBeNull();
    expect(screen.queryByText(/200\.000 VNĐ/)).toBeNull();
    expect(screen.queryByTestId('journey-payment-pay')).toBeNull();
  });

  it('onPaid invalidate charges, timeline, journey và danh sách lịch hẹn', () => {
    const queryClient = renderBlock(buildPayment());
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries');

    fireEvent.click(screen.getByTestId('journey-payment-pay'));
    fireEvent.click(screen.getByText('mock-paid'));

    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['visit-charges', 'VIS-1'] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['visits', 'timeline'] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['appointments'] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['appointment'] });
  });
});

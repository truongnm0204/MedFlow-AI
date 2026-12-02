import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { AppointmentJourneyPanel } from '../components/appointment-journey-panel';
import type { AppointmentJourneyDto } from '../types/appointment-journey.types';

const BASE_JOURNEY: AppointmentJourneyDto = {
  visitCode: 'VIS-2026-1202-001',
  visitStatus: 'AWAITING_RESULTS',
  currentStep: 'AWAITING_RESULTS',
};

describe('AppointmentJourneyPanel — kết quả CLS & lượt quay lại', () => {
  it('hiển thị danh sách chỉ định còn thiếu kết quả và nhãn trạng thái đã map', () => {
    render(
      <AppointmentJourneyPanel
        journey={{
          ...BASE_JOURNEY,
          pendingResults: [
            {
              orderId: 501,
              orderCode: 'DIA-501',
              serviceName: 'Siêu âm ổ bụng',
              resultStatus: 'PENDING_VERIFY',
              isFinalized: false,
            },
            {
              orderId: 502,
              orderCode: 'DIA-502',
              serviceName: 'Xét nghiệm công thức máu',
              resultStatus: 'KHONG_CO_TRONG_MAP',
              isFinalized: false,
            },
          ],
          returnQueue: null,
        }}
      />,
    );

    const block = screen.getByTestId('journey-pending-results');
    expect(block).toHaveTextContent('Còn thiếu kết quả:');
    expect(block).toHaveTextContent('Siêu âm ổ bụng');
    expect(block).toHaveTextContent('Chờ duyệt kết quả');
    expect(block).toHaveTextContent('Xét nghiệm công thức máu');
    // Mã lạ: không bịa nhãn.
    expect(block).not.toHaveTextContent('Không xác định');
    expect(screen.queryByTestId('journey-results-complete-note')).toBeNull();
    expect(screen.queryByTestId('journey-return-queue')).toBeNull();
  });

  it('chỉ render chỉ định chưa chốt kết quả, bỏ qua chỉ định isFinalized=true', () => {
    render(
      <AppointmentJourneyPanel
        journey={{
          ...BASE_JOURNEY,
          pendingResults: [
            {
              orderId: 601,
              orderCode: 'DIA-601',
              serviceName: 'Điện tim',
              resultStatus: 'FINALIZED',
              isFinalized: true,
            },
            {
              orderId: 602,
              orderCode: 'DIA-602',
              serviceName: 'Siêu âm tim',
              resultStatus: 'DRAFT',
              isFinalized: false,
            },
          ],
          returnQueue: null,
        }}
      />,
    );

    const block = screen.getByTestId('journey-pending-results');
    expect(block).toHaveTextContent('Siêu âm tim');
    expect(block).not.toHaveTextContent('Điện tim');
  });

  it('hiển thị lượt quay lại với STT, phòng và vị trí khi returnQueue có dữ liệu', () => {
    render(
      <AppointmentJourneyPanel
        journey={{
          ...BASE_JOURNEY,
          pendingResults: [],
          returnQueue: {
            queueEntryId: 77,
            ticketNo: 'A012',
            status: 'WAITING',
            roomName: 'Phòng khám Nội 102',
            roomLocation: 'Tầng 1 - Khu A',
          },
        }}
      />,
    );

    const block = screen.getByTestId('journey-return-queue');
    expect(block).toHaveTextContent(
      'Đã có lượt quay lại: STT A012 • Phòng khám Nội 102 (Tầng 1 - Khu A)',
    );
    expect(screen.queryByTestId('journey-results-complete-note')).toBeNull();
    expect(screen.queryByTestId('journey-pending-results')).toBeNull();
  });

  it('cộng tổng tiền chỉ định CLS, nhóm theo trạng thái và mở thanh toán QR của lượt khám', () => {
    render(
      <AppointmentJourneyPanel
        journey={{
          ...BASE_JOURNEY,
          pendingDiagnostics: [
            {
              orderCode: 'DIA-701',
              serviceName: 'Siêu âm ổ bụng',
              orderStatus: 'IN_PROGRESS',
              paymentStatus: 'UNPAID',
              amount: 120000,
            },
            {
              orderCode: 'DIA-702',
              serviceName: 'Xét nghiệm máu',
              orderStatus: 'ORDERED',
              paymentStatus: 'UNPAID',
              amount: 80000,
            },
            {
              serviceCode: 'CLS-NO-AMOUNT',
              serviceName: 'Đo điện tim',
              orderStatus: 'ORDERED',
              paymentStatus: 'UNPAID',
              amount: null,
            },
          ],
        }}
      />,
    );

    expect(screen.getByTestId('journey-diagnostics-total')).toHaveTextContent('200.000 VNĐ');
    expect(screen.getByRole('link', { name: /Thanh toán QR/i })).toHaveAttribute(
      'href',
      '/patient/payments/visits/VIS-2026-1202-001',
    );
    expect(screen.getByTestId('journey-diagnostics-in-progress')).toHaveTextContent('Đang làm');
    expect(screen.getByTestId('journey-diagnostics-next')).toHaveTextContent('Tiếp theo');
    expect(screen.queryByTestId('journey-diagnostics-done')).toBeNull();
  });

  it('chỉ định CLS đã có kết quả có orderCode thì mở link xem kết quả', () => {
    render(
      <AppointmentJourneyPanel
        journey={{
          ...BASE_JOURNEY,
          pendingDiagnostics: [
            {
              orderCode: 'DIA-777',
              serviceName: 'X-quang ngực',
              orderStatus: 'COMPLETED',
              paymentStatus: 'PAID',
              amount: 90000,
            },
          ],
        }}
      />,
    );

    expect(screen.getByTestId('journey-diagnostics-done')).toHaveTextContent('Đã xong');
    expect(screen.getByRole('link', { name: /Xem kết quả/i })).toHaveAttribute(
      'href',
      '/patient/diagnostic-results/DIA-777',
    );
  });

  it('note đã đủ kết quả khi pendingResults rỗng và returnQueue null', () => {
    render(
      <AppointmentJourneyPanel
        journey={{ ...BASE_JOURNEY, pendingResults: [], returnQueue: null }}
      />,
    );

    expect(screen.getByTestId('journey-results-complete-note')).toHaveTextContent(
      'Đã đủ kết quả, lễ tân tạo lượt quay lại.',
    );
  });

  it('không crash khi payload cũ thiếu hoàn toàn 2 field additive', () => {
    render(<AppointmentJourneyPanel journey={BASE_JOURNEY} />);

    expect(screen.getByTestId('appointment-journey')).toBeInTheDocument();
    expect(screen.getByTestId('journey-results-complete-note')).toBeInTheDocument();
    expect(screen.queryByTestId('journey-pending-results')).toBeNull();
    expect(screen.queryByTestId('journey-return-queue')).toBeNull();
  });

  it('không hiển thị returnQueue nếu payload trả null và vẫn giữ nextAction cũ', () => {
    render(
      <AppointmentJourneyPanel
        journey={{
          ...BASE_JOURNEY,
          nextAction: { instruction: 'Quay lại phòng bác sĩ 102' },
          pendingResults: null,
          returnQueue: null,
        }}
      />,
    );

    expect(screen.getByText('Quay lại phòng bác sĩ 102')).toBeInTheDocument();
    expect(screen.queryByTestId('journey-return-queue')).toBeNull();
  });

  it('render khối nhà thuốc WAITING_PAYMENT từ payload additive', () => {
    render(
      <AppointmentJourneyPanel
        journey={{
          ...BASE_JOURNEY,
          pharmacyQueue: {
            state: 'WAITING_PAYMENT',
            ticketNo: null,
            roomLocation: 'Tầng 2 - Khu C',
          },
        }}
      />,
    );

    expect(screen.getByTestId('journey-pharmacy')).toHaveTextContent(
      'Có đơn thuốc — đến quầy nhà thuốc Tầng 2 - Khu C để thanh toán',
    );
    expect(screen.getByTestId('journey-pharmacy')).not.toHaveTextContent('STT');
  });

  it('payload cũ thiếu pharmacyQueue vẫn giữ nextAction và không render khối nhà thuốc', () => {
    render(
      <AppointmentJourneyPanel
        journey={{
          ...BASE_JOURNEY,
          nextAction: { instruction: 'Đến quầy thuốc theo hướng dẫn' },
        }}
      />,
    );

    expect(screen.getByText('Đến quầy thuốc theo hướng dẫn')).toBeInTheDocument();
    expect(screen.queryByTestId('journey-pharmacy')).toBeNull();
  });

  it('hiện badge nhịn ăn, ưu tiên totalAmount và chỉ link phiếu chỉ định khi path nội bộ', () => {
    render(
      <AppointmentJourneyPanel
        journey={{
          ...BASE_JOURNEY,
          pendingDiagnostics: [
            {
              orderCode: 'DIA-801',
              serviceName: 'Xét nghiệm máu',
              orderStatus: 'ORDERED',
              paymentStatus: 'UNPAID',
              amount: 100000,
              totalAmount: 150000,
              requiresFasting: true,
              slipUrl: '/patient/slips/DIA-801',
            },
            {
              orderCode: 'DIA-802',
              serviceName: 'Siêu âm ổ bụng',
              orderStatus: 'ORDERED',
              paymentStatus: 'UNPAID',
              amount: 50000,
              totalAmount: null,
              requiresFasting: null,
              slipUrl: 'https://example.com/slip',
            },
            {
              orderCode: 'DIA-803',
              serviceName: 'Điện tim',
              orderStatus: 'ORDERED',
              paymentStatus: 'UNPAID',
              slipUrl: '//example.com/slip',
            },
          ],
        }}
      />,
    );

    // 150.000 (totalAmount) + 50.000 (fallback amount) — không cộng amount 100.000.
    expect(screen.getByTestId('journey-diagnostics-total')).toHaveTextContent('200.000 VNĐ');
    expect(screen.getAllByText('Cần nhịn ăn')).toHaveLength(1);

    const slipLinks = screen.getAllByRole('link', { name: /Xem phiếu chỉ định/i });
    expect(slipLinks).toHaveLength(1);
    expect(slipLinks[0]).toHaveAttribute('href', '/patient/slips/DIA-801');
    expect(slipLinks[0]).toHaveAttribute('target', '_blank');
  });

  it('hiện phòng, vị trí và giờ dự kiến của kết quả; null thì "Đang cập nhật"', () => {
    const expectedAt = new Date(2026, 11, 3, 9, 30).toISOString();
    render(
      <AppointmentJourneyPanel
        journey={{
          ...BASE_JOURNEY,
          pendingResults: [
            {
              orderCode: 'DIA-901',
              serviceName: 'X-quang ngực',
              roomName: 'Phòng X-quang',
              roomLocation: 'Tầng 1 - Khu B',
              expectedAt,
            },
            {
              orderCode: 'DIA-902',
              serviceName: 'Siêu âm tim',
              roomName: null,
              roomLocation: null,
              expectedAt: null,
            },
          ],
          returnQueue: null,
        }}
      />,
    );

    const block = screen.getByTestId('journey-pending-results');
    expect(block).toHaveTextContent('Phòng X-quang • Tầng 1 - Khu B');
    expect(block).toHaveTextContent('Dự kiến: 09:30 03/12/2026');
    expect(block).toHaveTextContent('Dự kiến: Đang cập nhật');
  });

  it('render hẹn tái khám, nút đặt lịch và link hồ sơ bệnh án khi có dữ liệu', () => {
    render(
      <AppointmentJourneyPanel
        journey={{
          ...BASE_JOURNEY,
          followUp: {
            date: '2026-12-10',
            doctorName: 'BS. An',
            bookingUrl: '/appointments/book',
          },
          medicalRecordId: 321,
        }}
      />,
    );

    const block = screen.getByTestId('journey-follow-up');
    expect(block).toHaveTextContent('Hẹn tái khám 10/12/2026');
    expect(block).toHaveTextContent('BS. An');
    expect(screen.getByRole('link', { name: 'Đặt lịch' })).toHaveAttribute(
      'href',
      '/appointments/book',
    );
    expect(screen.getByRole('link', { name: 'Xem hồ sơ bệnh án' })).toHaveAttribute(
      'href',
      '/patient/emr/321',
    );
  });

  it('bỏ nút đặt lịch khi bookingUrl sai contract và ẩn khối khi không có followUp/medicalRecordId', () => {
    const { rerender } = render(
      <AppointmentJourneyPanel
        journey={{
          ...BASE_JOURNEY,
          followUp: { date: '2026-12-10', doctorName: null, bookingUrl: 'javascript:alert(1)' },
        }}
      />,
    );

    expect(screen.getByTestId('journey-follow-up')).toHaveTextContent('Hẹn tái khám');
    expect(screen.queryByRole('link', { name: 'Đặt lịch' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Xem hồ sơ bệnh án' })).toBeNull();

    rerender(<AppointmentJourneyPanel journey={BASE_JOURNEY} />);
    expect(screen.queryByTestId('journey-follow-up')).toBeNull();
  });

  it('payment null: không render khối thanh toán', () => {
    render(<AppointmentJourneyPanel journey={BASE_JOURNEY} />);
    expect(screen.queryByTestId('journey-payment')).toBeNull();
  });

  it('journey.payment có dữ liệu: hiện khối thanh toán thay cho tổng CLS cũ', () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <AppointmentJourneyPanel
          journey={{
            ...BASE_JOURNEY,
            pendingDiagnostics: [
              {
                orderCode: 'DIA-701',
                serviceName: 'Siêu âm ổ bụng',
                orderStatus: 'ORDERED',
                paymentStatus: 'UNPAID',
                amount: 120000,
              },
            ],
            payment: {
              stage: 'CLS',
              charges: [
                {
                  chargeId: 701,
                  chargeType: 'DIAGNOSTIC',
                  serviceName: 'Siêu âm ổ bụng',
                  amount: 120000,
                  paidAmount: 0,
                  outstandingAmount: 120000,
                  status: 'UNPAID',
                  canPayByQr: true,
                },
              ],
              totalAmount: 120000,
              paidAmount: 0,
              outstandingAmount: 120000,
              qrAvailable: true,
              qrEndpoint: '/api/v1/visits/VIS-2026-1202-001/payments/qr',
              reason: null,
            },
          }}
        />
      </QueryClientProvider>,
    );

    expect(screen.getByTestId('journey-payment')).toHaveTextContent('Cần thanh toán cận lâm sàng');
    expect(screen.queryByTestId('journey-diagnostics-total')).toBeNull();
  });

  it('hiển thị chưa xác nhận có mặt và hướng dẫn quét QR khi presenceConfirmed=false', () => {
    render(
      <AppointmentJourneyPanel
        journey={{
          ...BASE_JOURNEY,
          nextAction: {
            instruction:
              'Đã đủ kết quả — STT R012, quay lại phòng Phòng khám Nội 102; quét QR khi đến.',
          },
          pendingResults: [],
          returnQueue: {
            queueEntryId: 77,
            ticketNo: 'R012',
            status: 'WAITING',
            roomName: 'Phòng khám Nội 102',
            roomLocation: 'Tầng 1 - Khu A',
            presenceConfirmed: false,
          },
        }}
      />,
    );

    expect(screen.getByTestId('journey-return-presence-unconfirmed')).toHaveTextContent(
      'Chưa xác nhận có mặt',
    );
    expect(screen.getByTestId('journey-return-presence-guidance')).toHaveTextContent(
      'Đã đủ kết quả — STT R012, quay lại phòng Phòng khám Nội 102; quét QR khi đến.',
    );
    expect(screen.queryByTestId('journey-return-presence-confirmed')).toBeNull();
  });

  it('hiển thị đã xác nhận có mặt và không còn hướng dẫn QR khi presenceConfirmed=true', () => {
    render(
      <AppointmentJourneyPanel
        journey={{
          ...BASE_JOURNEY,
          pendingResults: [],
          returnQueue: {
            queueEntryId: 78,
            ticketNo: 'R013',
            status: 'WAITING',
            roomName: 'Phòng khám Nội 102',
            roomLocation: null,
            presenceConfirmed: true,
          },
        }}
      />,
    );

    expect(screen.getByTestId('journey-return-presence-confirmed')).toHaveTextContent(
      'Đã xác nhận có mặt',
    );
    expect(screen.queryByTestId('journey-return-presence-unconfirmed')).toBeNull();
    expect(screen.queryByTestId('journey-return-presence-guidance')).toBeNull();
  });

  it('không hiển thị nhãn xác nhận khi payload cũ thiếu presenceConfirmed', () => {
    render(
      <AppointmentJourneyPanel
        journey={{
          ...BASE_JOURNEY,
          pendingResults: [],
          returnQueue: {
            queueEntryId: 79,
            ticketNo: 'R014',
            status: 'WAITING',
          },
        }}
      />,
    );

    expect(screen.queryByTestId('journey-return-presence-unconfirmed')).toBeNull();
    expect(screen.queryByTestId('journey-return-presence-confirmed')).toBeNull();
  });
});

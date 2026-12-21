import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { AppointmentJourneyDiagnostics } from '../components/appointment-journey-diagnostics';
import type { AppointmentJourneyPendingDiagnosticDto } from '../types/appointment-journey.types';

function renderDiagnostic(diagnostic: AppointmentJourneyPendingDiagnosticDto) {
  return render(
    <AppointmentJourneyDiagnostics
      visitCode="VIS-2026-1202-001"
      diagnostics={[
        {
          orderCode: 'DIA-801',
          serviceName: 'Xét nghiệm máu',
          orderStatus: 'ORDERED',
          paymentStatus: 'UNPAID',
          amount: 120000,
          ...diagnostic,
        },
      ]}
    />,
  );
}

describe('DiagnosticRow — STT và trạng thái hàng đợi CLS', () => {
  it('hiển thị STT thật, nhãn trạng thái và số người chờ trước', () => {
    renderDiagnostic({
      ticketNo: 'A012',
      queueStatus: 'WAITING',
      waitingAhead: 3,
      hasQr: true,
    });

    expect(screen.getByTestId('journey-diagnostic-ticket')).toHaveTextContent('STT A012');
    expect(screen.getByText('Chờ tiếp nhận')).toBeInTheDocument();
    expect(screen.getByText('Còn 3 người trước')).toBeInTheDocument();
  });

  it('ticketNo null -> STT —, không mượn orderId làm số thứ tự', () => {
    renderDiagnostic({
      orderId: 999999,
      ticketNo: null,
      queueStatus: 'WAITING',
      waitingAhead: 0,
    });

    const ticket = screen.getByTestId('journey-diagnostic-ticket');
    expect(ticket).toHaveTextContent('STT —');
    expect(ticket).not.toHaveTextContent('999999');
    expect(screen.queryByText(/Còn 0 người trước/)).toBeNull();
    expect(screen.queryByText('Đến lượt')).toBeNull();
  });

  it('mã trạng thái lạ bị ẩn thay vì bịa nhãn', () => {
    renderDiagnostic({ queueStatus: 'SOME_FUTURE_STATUS' });

    expect(screen.queryByText('Không xác định')).toBeNull();
    expect(screen.queryByText('SOME_FUTURE_STATUS')).toBeNull();
  });

  it('vẫn render thanh toán, tổng tiền và QR khi có dữ liệu hàng đợi', () => {
    renderDiagnostic({
      ticketNo: 'A013',
      queueStatus: 'READY',
      waitingAhead: 0,
      amount: 120000,
      totalAmount: 150000,
      hasQr: true,
    });

    expect(screen.getByText('Sẵn sàng')).toBeInTheDocument();
    expect(screen.getByText('Chưa thanh toán')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Xem QR thanh toán/i })).toHaveAttribute(
      'href',
      '/patient/payments/visits/VIS-2026-1202-001',
    );
    expect(screen.getByTestId('journey-diagnostics-total')).toHaveTextContent('150.000 VNĐ');
  });
});

describe('AppointmentJourneyDiagnostics — tiêu đề theo trạng thái chỉ định CLS', () => {
  it('diagnostics rỗng -> tiêu đề đã hoàn tất và không còn cảnh báo chưa hoàn tất', () => {
    render(<AppointmentJourneyDiagnostics visitCode="VIS-2026-1202-001" diagnostics={[]} />);

    expect(screen.getByText('Chỉ định cận lâm sàng đã hoàn tất')).toBeInTheDocument();
    expect(screen.queryByText('Chỉ định cận lâm sàng chưa hoàn tất')).toBeNull();
    expect(screen.getByText('Không còn chỉ định cận lâm sàng chờ xử lý.')).toBeInTheDocument();
  });

  it('còn diagnostics -> giữ tiêu đề chưa hoàn tất', () => {
    renderDiagnostic({});

    expect(screen.getByText('Chỉ định cận lâm sàng chưa hoàn tất')).toBeInTheDocument();
    expect(screen.queryByText('Chỉ định cận lâm sàng đã hoàn tất')).toBeNull();
  });
});

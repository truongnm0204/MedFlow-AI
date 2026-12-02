import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { AppointmentJourneyPharmacy } from '../components/appointment-journey-pharmacy';
import type { AppointmentJourneyPharmacyQueueDto } from '../types/appointment-journey.types';

function renderQueue(queue: AppointmentJourneyPharmacyQueueDto) {
  return render(<AppointmentJourneyPharmacy pharmacyQueue={queue} />);
}

describe('AppointmentJourneyPharmacy — 5 trạng thái nhà thuốc', () => {
  it('WAITING_PAYMENT hướng dẫn đến quầy thanh toán và không hiện số thứ tự', () => {
    const { container } = renderQueue({
      state: 'WAITING_PAYMENT',
      ticketNo: null,
      roomLocation: 'Tầng 1 - Khu B',
    });

    const block = screen.getByTestId('journey-pharmacy');
    expect(block).toHaveTextContent(
      'Có đơn thuốc — đến quầy nhà thuốc Tầng 1 - Khu B để thanh toán',
    );
    expect(container).not.toHaveTextContent('STT');
  });

  it('PREPARING hiển thị số thứ tự và trạng thái đang soạn thuốc', () => {
    renderQueue({ state: 'PREPARING', ticketNo: 'PHA-012' });

    const block = screen.getByTestId('journey-pharmacy');
    expect(block).toHaveTextContent('STT PHA-012');
    expect(block).toHaveTextContent('Đang soạn thuốc');
  });

  it('READY hiển thị số thứ tự, lời mời đến quầy và giờ sẵn sàng', () => {
    renderQueue({
      state: 'READY',
      ticketNo: 'PHA-013',
      readyAt: '2026-12-02T09:30:00+07:00',
    });

    const block = screen.getByTestId('journey-pharmacy');
    expect(block).toHaveTextContent('Thuốc đã sẵn sàng — mời PHA-013 đến quầy');
    expect(block).toHaveTextContent('Sẵn sàng lúc 09:30');
  });

  it('DISPENSED hiển thị đã nhận thuốc và giờ nhận', () => {
    renderQueue({
      state: 'DISPENSED',
      ticketNo: 'PHA-014',
      dispensedAt: '2026-12-02T10:05:00+07:00',
    });

    const block = screen.getByTestId('journey-pharmacy');
    expect(block).toHaveTextContent('Đã nhận thuốc');
    expect(block).toHaveTextContent('Nhận lúc 10:05');
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('NOT_COLLECTED là trạng thái kết thúc, không có thao tác', () => {
    renderQueue({ state: 'NOT_COLLECTED' });

    expect(screen.getByTestId('journey-pharmacy')).toHaveTextContent('Không lấy thuốc tại viện');
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('state lạ không render để payload tương lai không làm vỡ UI', () => {
    renderQueue({ state: 'FUTURE_STATE' });

    expect(screen.queryByTestId('journey-pharmacy')).toBeNull();
  });
});

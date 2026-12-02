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
});

import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { AppointmentJourneyDiagnostics } from '../components/appointment-journey-diagnostics';
import { AppointmentJourneyPharmacy } from '../components/appointment-journey-pharmacy';
import { appointmentJourneyStepLabel } from '../utils/appointment-journey-label';
import { normalizeAppointmentJourney } from '../utils/appointment-journey-normalize';
import type {
  AppointmentJourneyPendingDiagnosticDto,
  AppointmentJourneyPharmacyQueueDto,
} from '../types/appointment-journey.types';

function renderDiagnostic(diagnostic: AppointmentJourneyPendingDiagnosticDto) {
  return render(
    <AppointmentJourneyDiagnostics
      visitCode="VIS-2026-1202-001"
      diagnostics={[
        {
          orderCode: 'DIA-801',
          serviceName: 'Xét nghiệm máu',
          orderStatus: 'ORDERED',
          paymentStatus: 'PAID',
          amount: 120000,
          ...diagnostic,
        },
      ]}
    />,
  );
}

describe('appointmentJourneyStepLabel — 3 bước re-queue mới', () => {
  it('map đúng nhãn tiếng Việt', () => {
    expect(appointmentJourneyStepLabel('NEED_REQUEUE_EXAM')).toBe('Cần xếp lại lượt khám');
    expect(appointmentJourneyStepLabel('NEED_REQUEUE_CLS')).toBe('Cần xếp lại lượt cận lâm sàng');
    expect(appointmentJourneyStepLabel('NEED_DOCTOR_REVIEW')).toBe('Cần bác sĩ xem lại');
  });

  it('giữ nguyên AWAITING_RESULTS và fallback mã lạ', () => {
    expect(appointmentJourneyStepLabel('AWAITING_RESULTS')).toBe('Chờ kết quả');
    expect(appointmentJourneyStepLabel('SOME_UNKNOWN_STEP')).toBe('Đang cập nhật');
  });
});

describe('DiagnosticRow — vé CLS đã đóng (#1000)', () => {
  it('isClosed true -> ẩn STT/phòng, hiện nhãn cần xếp lại', () => {
    renderDiagnostic({
      ticketNo: 'A012',
      queueStatus: 'WAITING',
      isClosed: true,
      isToday: false,
      roomName: 'Phòng xét nghiệm',
      roomLocation: 'Tầng 2',
      waitingAhead: 2,
    });

    expect(screen.getByText('Vé hàng đợi đã đóng — cần xếp lại lượt')).toBeInTheDocument();
    expect(screen.queryByTestId('journey-diagnostic-ticket')).toBeNull();
    expect(screen.queryByText('A012')).toBeNull();
    expect(screen.queryByText('Phòng xét nghiệm')).toBeNull();
    expect(screen.queryByText(/Còn 2 người trước/)).toBeNull();
  });

  it('fallback queueStatus DEFERRED khi isClosed thiếu -> coi như đóng', () => {
    renderDiagnostic({
      ticketNo: 'A020',
      queueStatus: 'DEFERRED',
      roomName: 'Phòng xét nghiệm',
    });

    expect(screen.getByText('Vé hàng đợi đã đóng — cần xếp lại lượt')).toBeInTheDocument();
    expect(screen.queryByText('A020')).toBeNull();
    expect(screen.queryByText('Phòng xét nghiệm')).toBeNull();
  });

  it('vé còn hiệu lực hôm nay -> vẫn hiện STT và phòng như cũ', () => {
    renderDiagnostic({
      ticketNo: 'A012',
      queueStatus: 'WAITING',
      isClosed: false,
      isToday: true,
      roomName: 'Phòng xét nghiệm',
      waitingAhead: 3,
    });

    expect(screen.getByTestId('journey-diagnostic-ticket')).toHaveTextContent('STT A012');
    expect(screen.getByText('Phòng xét nghiệm')).toBeInTheDocument();
    expect(screen.getByText('Còn 3 người trước')).toBeInTheDocument();
    expect(screen.queryByText('Vé hàng đợi đã đóng — cần xếp lại lượt')).toBeNull();
  });

  it('vé mở nhưng isToday false -> ẩn STT/phòng', () => {
    renderDiagnostic({
      ticketNo: 'A099',
      queueStatus: 'WAITING',
      isClosed: false,
      isToday: false,
      roomName: 'Phòng xét nghiệm',
    });

    expect(screen.queryByText('A099')).toBeNull();
    expect(screen.queryByText('Phòng xét nghiệm')).toBeNull();
    // Không phải vé đóng -> không hiện nhãn xếp lại, STT rơi về '—'.
    expect(screen.queryByText('Vé hàng đợi đã đóng — cần xếp lại lượt')).toBeNull();
  });
});

describe('AppointmentJourneyPharmacy — vé nhà thuốc đã đóng (#1000)', () => {
  function renderQueue(queue: AppointmentJourneyPharmacyQueueDto) {
    return render(<AppointmentJourneyPharmacy pharmacyQueue={queue} />);
  }

  it('PREPARING + vé đóng -> không hiện STT, hiện nhãn đã đóng', () => {
    renderQueue({
      state: 'PREPARING',
      ticketNo: 'PHA-012',
      queueStatus: 'DEFERRED',
    });

    const block = screen.getByTestId('journey-pharmacy');
    expect(block).toHaveTextContent('Vé hàng đợi đã đóng — cần xếp lại');
    expect(block).not.toHaveTextContent('PHA-012');
    expect(block).not.toHaveTextContent('STT PHA-012');
  });

  it('READY + vé đóng + needsNewTicket -> hướng dẫn đến nhà thuốc lấy số mới', () => {
    renderQueue({
      state: 'READY',
      ticketNo: 'PHA-013',
      isClosed: true,
      needsNewTicket: true,
    });

    const block = screen.getByTestId('journey-pharmacy');
    expect(block).toHaveTextContent('Vé hàng đợi đã đóng — cần xếp lại');
    expect(block).toHaveTextContent('Đến nhà thuốc lấy số mới');
    expect(block).not.toHaveTextContent('mời PHA-013');
  });

  it('READY + vé còn live -> giữ nguyên hành vi cũ', () => {
    renderQueue({
      state: 'READY',
      ticketNo: 'PHA-013',
      isClosed: false,
      isToday: true,
    });

    const block = screen.getByTestId('journey-pharmacy');
    expect(block).toHaveTextContent('STT PHA-013');
    expect(block).toHaveTextContent('Thuốc đã sẵn sàng — mời PHA-013 đến quầy');
  });

  it('PREPARING + vé mở nhưng không phải hôm nay -> ẩn số, giữ trạng thái soạn', () => {
    renderQueue({
      state: 'PREPARING',
      ticketNo: 'PHA-020',
      isClosed: false,
      isToday: false,
    });

    const block = screen.getByTestId('journey-pharmacy');
    expect(block).not.toHaveTextContent('PHA-020');
    expect(block).toHaveTextContent('Đang soạn thuốc');
    expect(block).not.toHaveTextContent('Vé hàng đợi đã đóng');
  });

  it('payload không có field machine-state (BE cũ) -> giữ nguyên hành vi hiện tại', () => {
    renderQueue({ state: 'PREPARING', ticketNo: 'PHA-012' });

    const block = screen.getByTestId('journey-pharmacy');
    expect(block).toHaveTextContent('STT PHA-012');
    expect(block).toHaveTextContent('Đang soạn thuốc');
  });
});

describe('normalizeAppointmentJourney — machine-state fields', () => {
  it('giữ isClosed/isToday/queueDate/needsNewTicket/presenceStatus khi BE trả', () => {
    const normalized = normalizeAppointmentJourney({
      visitCode: 'VIS-1',
      visitStatus: 'COMPLETED',
      currentStep: 'NEED_REQUEUE_CLS',
      pharmacyQueue: {
        state: 'PREPARING',
        ticketNo: 'PHA-1',
        queueStatus: 'DEFERRED',
        isClosed: true,
        queueDate: '2026-12-12',
        isToday: false,
        closedReason: 'DAY_CLOSE',
        needsNewTicket: true,
        presenceStatus: 'LEFT',
      },
      pendingDiagnostics: [
        {
          orderCode: 'DIA-1',
          queueStatus: 'DEFERRED',
          isClosed: true,
          isToday: false,
          queueDate: '2026-12-12',
          closedReason: 'DAY_CLOSE',
          presenceStatus: 'LEFT',
        },
      ],
    });

    expect(normalized.pharmacyQueue?.isClosed).toBe(true);
    expect(normalized.pharmacyQueue?.needsNewTicket).toBe(true);
    expect(normalized.pharmacyQueue?.queueDate).toBe('2026-12-12');
    expect(normalized.pharmacyQueue?.closedReason).toBe('DAY_CLOSE');
    expect(normalized.pharmacyQueue?.presenceStatus).toBe('LEFT');
    expect(normalized.pendingDiagnostics?.[0]?.isClosed).toBe(true);
    expect(normalized.pendingDiagnostics?.[0]?.isToday).toBe(false);
    expect(normalized.pendingDiagnostics?.[0]?.presenceStatus).toBe('LEFT');
  });
});

import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AppointmentCard } from '../components/appointment-card';
import { MOCK_APPOINTMENTS } from '../data/appointment-list-mock';

// Giờ server cố định 13/10/2026 08:30 → lịch 09:00 - 09:30 vẫn "trước lateAfter".
beforeEach(() => {
  vi.spyOn(Date, 'now').mockReturnValue(new Date(2026, 9, 13, 8, 30).getTime());
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('AppointmentCard (SCR-APT-08)', () => {
  it('renders upcoming confirmed appointment card with queue number, reception warning, and hides staff-only actions', () => {
    const onViewTicketModal = vi.fn();
    const upcomingApt = MOCK_APPOINTMENTS[0];

    render(<AppointmentCard appointment={upcomingApt} onViewTicketModal={onViewTicketModal} />);

    expect(screen.getByText('ĐÃ XÁC NHẬN - SẮP ĐẾN GIỜ KHÁM')).toBeInTheDocument();
    expect(screen.getByText('#APT-2026-1013-0902')).toBeInTheDocument();
    expect(screen.getByText('012')).toBeInTheDocument();
    expect(screen.getByText('BS.CKII Trần Quốc Tuấn')).toBeInTheDocument();
    expect(screen.getByText(/PAT-8921/)).toBeInTheDocument();
    expect(screen.getByText(/Vui lòng có mặt lúc/)).toBeInTheDocument();

    // Unauthorized clinical/reception staff actions must never be rendered on Patient card
    expect(screen.queryByText(/Tiếp nhận Check-in/i)).toBeNull();
    expect(screen.queryByText(/Gọi số vào phòng/i)).toBeNull();

    fireEvent.click(screen.getByText(/Xem chi tiết phiếu hẹn & Mã QR/i));
    expect(onViewTicketModal).toHaveBeenCalledWith(upcomingApt);
  });

  it('renders the resolved price source label on the fee block', () => {
    const appointment = {
      ...MOCK_APPOINTMENTS[0],
      priceSource: 'DOCTOR_SERVICE' as const,
    };

    render(<AppointmentCard appointment={appointment} onViewTicketModal={vi.fn()} />);

    expect(screen.getByText('Giá khám theo bác sĩ')).toBeInTheDocument();
  });

  it('renders paid VietQR status with success styling instead of the waiting state', () => {
    const appointment = {
      ...MOCK_APPOINTMENTS[0],
      paymentStatus: 'PAID_VIETQR' as const,
      paymentStatusLabel: 'Đã thanh toán 290.000 VNĐ qua VietQR',
      paymentMethod: 'VIETQR',
      paymentMethodLabel: 'VietQR',
    };

    render(<AppointmentCard appointment={appointment} onViewTicketModal={vi.fn()} />);

    const statusRow = screen.getByText(/Đã thanh toán 290\.000 VNĐ qua VietQR/).closest('p');
    expect(statusRow).toHaveClass('text-emerald-700');
    expect(statusRow).not.toHaveClass('text-amber-700');
    expect(statusRow?.querySelector('svg')).not.toBeNull();
  });

  it('renders the real payment method label for non-VietQR payments instead of assuming VietQR', () => {
    // paymentStatus key vẫn là PAID_VIETQR cho backward-compat (#1105) — method thật
    // phải đọc từ paymentMethodLabel/paymentMethod, không suy từ paymentStatus.
    const appointment = {
      ...MOCK_APPOINTMENTS[0],
      paymentStatus: 'PAID_VIETQR' as const,
      paymentStatusLabel: 'Đã thanh toán 250.000 VNĐ qua tiền mặt',
      paymentMethod: 'CASH',
      paymentMethodLabel: 'tiền mặt',
    };

    render(<AppointmentCard appointment={appointment} onViewTicketModal={vi.fn()} />);

    expect(screen.getByText(/• tiền mặt/)).toBeInTheDocument();
    expect(screen.queryByText(/• VietQR/)).toBeNull();
  });

  it('falls back to — when a legacy paid row has no payment method', () => {
    const appointment = {
      ...MOCK_APPOINTMENTS[0],
      paymentStatus: 'PAID_VIETQR' as const,
      paymentStatusLabel: 'Đã thanh toán 250.000 VNĐ',
      paymentMethod: null,
      paymentMethodLabel: null,
    };

    render(<AppointmentCard appointment={appointment} onViewTicketModal={vi.fn()} />);

    expect(screen.getByText(/• —/)).toBeInTheDocument();
  });

  it('does not render a payment method suffix while the appointment is unpaid', () => {
    render(<AppointmentCard appointment={MOCK_APPOINTMENTS[0]} onViewTicketModal={vi.fn()} />);

    expect(screen.queryByText(/• VietQR/)).toBeNull();
    expect(screen.queryByText(/• tiền mặt/)).toBeNull();
  });

  it('renders the visit journey only when the BE payload includes it', () => {
    const appointment = {
      ...MOCK_APPOINTMENTS[0],
      journey: {
        visitCode: 'VIS-2026-1013-0902',
        visitStatus: 'AWAITING_RESULTS',
        currentStep: 'CLS_IN_PROGRESS',
        nextAction: {
          instruction: 'Đến phòng siêu âm để thực hiện chỉ định',
          destinationType: 'DIAGNOSTIC_ROOM',
          destinationName: 'Khu Cận lâm sàng',
          roomCode: 'P.SA-205',
          roomLocation: 'Tầng 2 - Nhà B',
        },
        pendingDiagnostics: [
          {
            orderId: 501,
            orderCode: 'DIA-202611-0501',
            serviceId: 304,
            serviceCode: 'CLS-SA-205',
            serviceName: 'Siêu âm ổ bụng tổng quát',
            roomCode: 'P.SA-205B',
            roomName: 'Phòng Siêu âm Tổng quát 205',
            roomLocation: 'Tầng 2 - Khu B',
            orderStatus: 'ORDERED',
            paymentStatus: 'PENDING',
            paymentStatusLabel: 'Chờ thanh toán',
            amount: 220000,
            hasQr: true,
          },
        ],
      },
    };

    const { unmount } = render(
      <AppointmentCard appointment={appointment} onViewTicketModal={vi.fn()} />,
    );

    expect(screen.getByText('Lộ trình lượt khám')).toBeInTheDocument();
    expect(screen.getAllByText('Đang làm cận lâm sàng').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('Bước tiếp theo')).toBeInTheDocument();
    expect(screen.getByText('Đến phòng siêu âm để thực hiện chỉ định')).toBeInTheDocument();
    expect(screen.getByText('Khu Cận lâm sàng')).toBeInTheDocument();
    expect(screen.getByText('Tầng 2 - Nhà B')).toBeInTheDocument();
    expect(screen.getByText('P.SA-205')).toBeInTheDocument();
    expect(screen.getByText('DIA-202611-0501')).toBeInTheDocument();
    expect(screen.getByText('Siêu âm ổ bụng tổng quát')).toBeInTheDocument();
    expect(screen.getByText('Phòng Siêu âm Tổng quát 205')).toBeInTheDocument();
    expect(screen.getByText('Tầng 2 - Khu B')).toBeInTheDocument();
    expect(screen.getAllByText('220.000 VNĐ').length).toBeGreaterThan(0);
    expect(screen.getByText('Chờ thanh toán')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Xem QR thanh toán/i })).toBeInTheDocument();

    unmount();
    render(<AppointmentCard appointment={MOCK_APPOINTMENTS[0]} onViewTicketModal={vi.fn()} />);
    expect(screen.queryByText('Lộ trình lượt khám')).toBeNull();
  });

  it('maps CANCELLED and NO_SHOW journey steps to Vietnamese labels', () => {
    const baseJourney = {
      visitCode: 'VIS-2026-1013-0902',
      visitStatus: 'CANCELLED',
      nextAction: null,
      pendingDiagnostics: [],
    };

    const { unmount } = render(
      <AppointmentCard
        appointment={{
          ...MOCK_APPOINTMENTS[0],
          journey: { ...baseJourney, currentStep: 'CANCELLED' },
        }}
        onViewTicketModal={vi.fn()}
      />,
    );
    expect(screen.getAllByText('Đã hủy').length).toBeGreaterThanOrEqual(1);

    unmount();
    render(
      <AppointmentCard
        appointment={{
          ...MOCK_APPOINTMENTS[0],
          journey: {
            ...baseJourney,
            visitStatus: 'NO_SHOW',
            currentStep: 'NO_SHOW',
          },
        }}
        onViewTicketModal={vi.fn()}
      />,
    );
    expect(screen.getAllByText('Không đến khám').length).toBeGreaterThanOrEqual(1);
  });

  it('uses the visit journey label as the card header instead of the appointment CHECKED_IN label', () => {
    const onViewJourney = vi.fn();
    const appointment = {
      ...MOCK_APPOINTMENTS[0],
      status: 'CHECKED_IN' as const,
      statusBannerLabel: 'Đã check-in – đang chờ khám',
      visitCode: 'VIS-2026-1013-0902',
      journey: {
        visitCode: 'VIS-2026-1013-0902',
        visitStatus: 'CLS_IN_PROGRESS',
        currentStep: 'CLS_IN_PROGRESS' as const,
        nextAction: null,
        pendingDiagnostics: [],
      },
    };

    render(
      <AppointmentCard
        appointment={appointment}
        onViewTicketModal={vi.fn()}
        onViewJourney={onViewJourney}
      />,
    );

    expect(screen.queryByText('Đã check-in – đang chờ khám')).toBeNull();
    expect(screen.getAllByText('Đang làm cận lâm sàng').length).toBeGreaterThanOrEqual(2);

    fireEvent.click(screen.getByRole('button', { name: /Xem lộ trình/i }));
    expect(onViewJourney).toHaveBeenCalledWith(appointment);
  });

  it('renders completed appointment card with clinical summary and VietQR payment badge', () => {
    const onViewTicketModal = vi.fn();
    const completedApt = MOCK_APPOINTMENTS[1];

    render(<AppointmentCard appointment={completedApt} onViewTicketModal={onViewTicketModal} />);

    expect(screen.getByText('ĐÃ HOÀN TẤT KHÁM')).toBeInTheDocument();
    expect(screen.getByText('#APT-2026-0815-0830')).toBeInTheDocument();
    expect(screen.getByText('Đã thanh toán 250.000 VNĐ qua VietQR')).toBeInTheDocument();
    expect(screen.getByText(/Viêm dạ dày trợt hang vị mức độ nhẹ/)).toBeInTheDocument();

    fireEvent.click(screen.getByText('Xem hồ sơ kết quả'));
    expect(onViewTicketModal).toHaveBeenCalledWith(completedApt);
  });

  it('renders cancelled appointment card with cancellation reason and rebook specialty action', () => {
    const onViewTicketModal = vi.fn();
    const onRebookSpecialty = vi.fn();
    const cancelledApt = MOCK_APPOINTMENTS[2];

    render(
      <AppointmentCard
        appointment={cancelledApt}
        onViewTicketModal={onViewTicketModal}
        onRebookSpecialty={onRebookSpecialty}
      />,
    );

    expect(screen.getByText('ĐÃ HỦY BỞI NGƯỜI BỆNH')).toBeInTheDocument();
    expect(screen.getByText('#APT-2026-0610-1400')).toBeInTheDocument();
    expect(screen.getByText(/Người bệnh bận công tác đột xuất/)).toBeInTheDocument();

    fireEvent.click(screen.getByText('Đặt lại chuyên khoa Tim Mạch'));
    expect(onRebookSpecialty).toHaveBeenCalledWith(cancelledApt);
  });

  it('không bịa kết luận lâm sàng khi COMPLETED thiếu clinicalSummary', () => {
    const completedApt = { ...MOCK_APPOINTMENTS[1], clinicalSummary: null };

    render(<AppointmentCard appointment={completedApt} onViewTicketModal={vi.fn()} />);

    expect(screen.queryByText('Kết luận lâm sàng tóm tắt:')).toBeNull();
    expect(screen.queryByText('Đã hoàn tất khám và lưu hồ sơ bệnh án ngoại trú.')).toBeNull();
  });

  it('hiện nút Đặt lịch lại cho lịch COMPLETED và gọi handler REBOOK', () => {
    const onRebookSpecialty = vi.fn();
    const completedApt = MOCK_APPOINTMENTS[1];

    render(
      <AppointmentCard
        appointment={completedApt}
        onViewTicketModal={vi.fn()}
        onRebookSpecialty={onRebookSpecialty}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Đặt lịch lại' }));
    expect(onRebookSpecialty).toHaveBeenCalledWith(completedApt);
  });
});

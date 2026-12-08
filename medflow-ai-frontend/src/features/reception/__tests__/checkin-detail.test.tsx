import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { CheckInAppointmentSummary } from '../components/checkin-appointment-summary';
import { CheckInModal } from '../components/checkin-modal';
import type { CheckInSuccessResult, ScheduledCheckInAppointment } from '../types/checkin.types';

vi.mock('@/shared/lib/server-clock', () => ({
  getNow: () => new Date(2026, 11, 2, 9, 20, 0),
  getServerClockVersion: () => 0,
  subscribeServerClock: () => () => {},
}));

const LATE_APPOINTMENT: ScheduledCheckInAppointment = {
  id: '77',
  appointmentId: 77,
  appointmentCode: 'APT-2026-0077',
  patientCode: 'BN-000091',
  patientName: 'Trần Quốc Bảo',
  gender: 'MALE',
  birthYear: 1986,
  identityCard: '****** (Đã xác thực CCCD)',
  dateOfBirth: '1986-05-14',
  phoneNumber: '0912 345 678',
  doctorName: 'BS.CKII Nguyễn Văn Hùng',
  department: 'Khoa Nội',
  roomName: 'Phòng 205',
  time: '09:00 - 09:30',
  date: 'Thứ Tư, 02/12/2026',
  status: 'BOOKED',
  reason: 'Tái khám tăng huyết áp định kỳ',
  appointmentDate: '2026-12-02',
  scheduledAt: '2026-12-02T09:00:00',
  timeRange: '09:00 - 09:30',
  lateAfter: '2026-12-02T09:15:00',
  slotEndsAt: '2026-12-02T09:30:00',
};

const SUCCESS: CheckInSuccessResult = {
  visitId: '12',
  visitCode: 'VIS-2026-0012',
  ticketNo: 'A018',
  patientName: LATE_APPOINTMENT.patientName,
  roomName: LATE_APPOINTMENT.roomName,
  doctorName: LATE_APPOINTMENT.doctorName,
  checkedInAt: '09:20',
};

function renderModal(appointment: ScheduledCheckInAppointment = LATE_APPOINTMENT) {
  const onSubmit = vi.fn(async () => SUCCESS);
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <CheckInModal isOpen onClose={vi.fn()} appointment={appointment} onSubmit={onSubmit} />
    </QueryClientProvider>,
  );
  return { onSubmit };
}

describe('Check-in — lý do khám prefill', () => {
  it('điền sẵn Reason của lịch hẹn và cho phép sửa', () => {
    renderModal();

    const reason = screen.getByLabelText(/Lý do đến khám hôm nay/i);
    expect(reason).toHaveValue('Tái khám tăng huyết áp định kỳ');

    fireEvent.change(reason, { target: { value: 'Tái khám huyết áp, ho 3 ngày' } });
    expect(reason).toHaveValue('Tái khám huyết áp, ho 3 ngày');
  });

  it('Reason null/rỗng thì để trống', () => {
    renderModal({ ...LATE_APPOINTMENT, reason: null });

    expect(screen.getByLabelText(/Lý do đến khám hôm nay/i)).toHaveValue('');
  });
});

describe('Check-in — CCCD và ngày sinh đối chiếu', () => {
  it('hiển thị nguyên chuỗi CCCD BE trả cạnh ngày sinh dd/MM/yyyy', () => {
    render(<CheckInAppointmentSummary appointment={LATE_APPOINTMENT} />);

    expect(screen.getByText('****** (Đã xác thực CCCD)')).toBeInTheDocument();
    expect(screen.getByText('14/05/1986')).toBeInTheDocument();
  });

  it('dateOfBirth null hiển thị —', () => {
    render(<CheckInAppointmentSummary appointment={{ ...LATE_APPOINTMENT, dateOfBirth: null }} />);

    expect(screen.getByText('Ngày sinh:').parentElement).toHaveTextContent('Ngày sinh: —');
  });
});

describe('Check-in — cảnh báo đến muộn', () => {
  it('quá 15 phút nhưng trước cuối slot: cảnh báo và bắt buộc tick xác nhận', async () => {
    const { onSubmit } = renderModal();

    expect(
      screen.getByText('Đến muộn 20 phút — mất ưu tiên giờ hẹn, giữ STT, hạn chót 09:30'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Giữ STT nhưng xếp theo giờ check-in (09:20), sau các lịch hẹn đúng giờ.'),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText(/Đã đối chiếu thông tin CCCD \/ VNeID trùng khớp/i));
    fireEvent.click(screen.getByRole('button', { name: /Xác nhận Check-in & Cấp STT/i }));

    expect(
      await screen.findByText('Bắt buộc xác nhận bệnh nhân đến muộn trước khi check-in'),
    ).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();

    fireEvent.click(screen.getByLabelText(/Tôi xác nhận bệnh nhân đến muộn/i));
    fireEvent.click(screen.getByRole('button', { name: /Xác nhận Check-in & Cấp STT/i }));

    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledWith(
        expect.objectContaining({
          reasonForVisit: 'Tái khám tăng huyết áp định kỳ',
          lateArrivalConfirmed: true,
        }),
      );
    });
  });

  it('trước ân hạn 15 phút thì không hiện cảnh báo và không cần tick', async () => {
    const { onSubmit } = renderModal({
      ...LATE_APPOINTMENT,
      scheduledAt: '2026-12-02T09:10:00',
      timeRange: '09:10 - 09:40',
      time: '09:10 - 09:40',
      lateAfter: '2026-12-02T09:25:00',
      slotEndsAt: '2026-12-02T09:40:00',
    });

    expect(screen.queryByText(/Đến muộn .* phút/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByLabelText(/Đã đối chiếu thông tin CCCD \/ VNeID trùng khớp/i));
    fireEvent.click(screen.getByRole('button', { name: /Xác nhận Check-in & Cấp STT/i }));

    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalled();
    });
  });
});

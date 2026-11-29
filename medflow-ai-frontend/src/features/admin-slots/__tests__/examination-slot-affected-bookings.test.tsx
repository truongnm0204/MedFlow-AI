import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { apiClient } from '@/shared/lib/axios';

import { SlotAffectedBookingsModal } from '../components/slot-affected-bookings-modal';
import { useExaminationSlotStore } from '../store/examination-slot.store';
import type { ExaminationSlot } from '../types/examination-slot.types';

vi.mock('@/shared/lib/axios', () => ({
  apiClient: {
    get: vi.fn(),
    post: vi.fn(),
  },
}));

const AFFECTED_SLOT_A: ExaminationSlot = {
  id: '101',
  code: 'SLT-A',
  doctorId: '1',
  doctorName: 'BS. Nguyễn Thu Lan',
  serviceId: '5',
  serviceName: 'Khám Nội tiết',
  serviceCode: 'EX-1-01',
  serviceType: 'OUTPATIENT',
  specialty: 'Nội tiết',
  room: 'PK-102',
  capacityBooked: 4,
  capacityMax: 8,
  date: '2026-11-27',
  dateDisplay: '27/11',
  startTime: '08:00',
  endTime: '08:30',
  status: 'CLOSED',
};

const AFFECTED_SLOT_B: ExaminationSlot = {
  id: '102',
  code: 'SLT-B',
  doctorId: '2',
  doctorName: 'BS. Trần Hoài Nam',
  serviceId: '6',
  serviceName: 'Khám Tim mạch',
  serviceCode: 'EX-2-03',
  serviceType: 'OUTPATIENT',
  specialty: 'Tim mạch',
  room: 'PK-108',
  capacityBooked: 2,
  capacityMax: 8,
  date: '2026-11-27',
  dateDisplay: '27/11',
  startTime: '08:30',
  endTime: '09:00',
  status: 'CLOSED',
};

const TARGET_SLOT: ExaminationSlot = {
  id: '209',
  code: 'SLT-TARGET',
  doctorId: '3',
  doctorName: 'BS. Vũ Thị Bích Lan',
  serviceId: '5',
  serviceName: 'Khám Nội tiết',
  serviceCode: 'EX-1-01',
  serviceType: 'OUTPATIENT',
  specialty: 'Nội tiết',
  room: 'PK-102',
  capacityBooked: 1,
  capacityMax: 8,
  date: '2026-11-28',
  dateDisplay: '28/11',
  startTime: '09:00',
  endTime: '09:30',
  status: 'OPEN',
};

const REASON = 'Bác sĩ nghỉ đột xuất, điều phối lại lịch hẹn trong ca';

describe('SlotAffectedBookingsModal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useExaminationSlotStore.setState({
      slots: [AFFECTED_SLOT_A, AFFECTED_SLOT_B, TARGET_SLOT],
      selectedIds: [],
    });
  });

  it('requires a reason, sends slotIds with the notify toggle, and renders the cancel result', async () => {
    vi.mocked(apiClient.post).mockResolvedValue({
      data: {
        action: 'CANCEL',
        success: true,
        requestedCount: 6,
        succeededCount: 6,
        items: [
          {
            appointmentId: 301,
            appointmentCode: 'APT-2026-0001',
            status: 'CANCELLED',
          },
        ],
        message: 'Đã hủy 6 lịch hẹn bị ảnh hưởng.',
      },
    });

    const onSuccess = vi.fn();
    render(
      <SlotAffectedBookingsModal
        slots={[AFFECTED_SLOT_A, AFFECTED_SLOT_B]}
        open={true}
        onClose={vi.fn()}
        onSuccess={onSuccess}
      />,
    );

    expect(screen.getByText('SLT-A')).toBeInTheDocument();
    expect(screen.getByText('SLT-B')).toBeInTheDocument();

    const submitButton = screen.getByRole('button', { name: /Xác nhận hủy 6 lượt đặt/i });
    expect(submitButton).toBeDisabled();

    fireEvent.change(screen.getByLabelText(/Lý do xử lý/i), {
      target: { value: 'Quá ngắn' },
    });
    expect(submitButton).toBeDisabled();

    fireEvent.change(screen.getByLabelText(/Lý do xử lý/i), {
      target: { value: REASON },
    });
    expect(submitButton).not.toBeDisabled();

    fireEvent.click(screen.getByLabelText(/Thông báo bệnh nhân/i));
    fireEvent.click(submitButton);

    await waitFor(() => {
      expect(apiClient.post).toHaveBeenCalledWith(
        '/admin/examination-slots/affected-bookings/cancel',
        expect.objectContaining({
          slotIds: ['101', '102'],
          appointmentIds: null,
          reasonText: REASON,
          notifyPatients: false,
        }),
      );
      expect(onSuccess).toHaveBeenCalled();
    });

    expect(await screen.findByText('Đã hủy 6 lịch hẹn bị ảnh hưởng.')).toBeInTheDocument();
    expect(screen.getByText('APT-2026-0001')).toBeInTheDocument();
    expect(screen.getByText('Đã hủy')).toBeInTheDocument();
  });

  it('reschedules affected appointments to the chosen target slot', async () => {
    vi.mocked(apiClient.post).mockResolvedValue({
      data: {
        action: 'RESCHEDULE',
        success: true,
        requestedCount: 6,
        succeededCount: 6,
        items: [
          {
            appointmentId: 301,
            appointmentCode: 'APT-2026-0007',
            status: 'CANCELLED',
            newAppointmentId: 401,
            newAppointmentCode: 'APT-2026-0008',
            targetSlotId: 209,
          },
        ],
        message: 'Đã đổi 6 lịch hẹn sang khung giờ mới.',
      },
    });

    render(
      <SlotAffectedBookingsModal
        slots={[AFFECTED_SLOT_A, AFFECTED_SLOT_B]}
        open={true}
        onClose={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByLabelText(/Đổi sang khung giờ khác/i));
    fireEvent.change(screen.getByRole('combobox', { name: /Khung giờ đích/i }), {
      target: { value: '209' },
    });
    fireEvent.change(screen.getByLabelText(/Mã lịch hẹn 1/i), {
      target: { value: 'APT-2026-0007' },
    });
    fireEvent.change(screen.getByLabelText(/Lý do xử lý/i), {
      target: { value: REASON },
    });

    fireEvent.click(screen.getByRole('button', { name: /Xác nhận đổi lịch 6 lượt đặt/i }));

    await waitFor(() => {
      expect(apiClient.post).toHaveBeenCalledWith(
        '/admin/examination-slots/affected-bookings/reschedule',
        expect.objectContaining({
          items: [{ appointmentId: null, appointmentCode: 'APT-2026-0007', targetSlotId: '209' }],
          reasonText: REASON,
          notifyPatients: true,
        }),
      );
    });

    expect(await screen.findByText('Đã đổi 6 lịch hẹn sang khung giờ mới.')).toBeInTheDocument();
    expect(screen.getByText('APT-2026-0008')).toBeInTheDocument();
  });

  it('shows the all-or-nothing error message when the bulk action fails', async () => {
    vi.mocked(apiClient.post).mockRejectedValue(
      new Error('Khung giờ SLT-209 không đủ chỗ: sức chứa 8, đã đặt 7, cần thêm 6.'),
    );

    render(<SlotAffectedBookingsModal slots={[AFFECTED_SLOT_A]} open={true} onClose={vi.fn()} />);

    fireEvent.change(screen.getByLabelText(/Lý do xử lý/i), {
      target: { value: REASON },
    });
    fireEvent.click(screen.getByRole('button', { name: /Xác nhận hủy 4 lượt đặt/i }));

    expect(await screen.findByText(/Khung giờ SLT-209 không đủ chỗ/i)).toBeInTheDocument();
    expect(screen.getByText(/Không thể hoàn tất xử lý lịch hẹn/i)).toBeInTheDocument();
  });
});

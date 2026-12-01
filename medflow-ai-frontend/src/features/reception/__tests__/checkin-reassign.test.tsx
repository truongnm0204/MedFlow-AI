import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AxiosError, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { apiClient } from '@/shared/lib/axios';

import { CheckInModal } from '../components/checkin-modal';
import type { ScheduledCheckInAppointment } from '../types/checkin.types';

const appointment: ScheduledCheckInAppointment = {
  id: '77',
  appointmentId: 77,
  appointmentCode: 'APT-2026-0077',
  patientCode: 'BN-000091',
  patientName: 'Trần Quốc Bảo',
  gender: 'MALE',
  birthYear: 1986,
  identityCard: '079******123',
  phoneNumber: '0912 345 678',
  doctorName: 'BS. Trần Văn Cũ',
  department: 'Khoa Nội',
  roomName: 'Phòng 205',
  time: '09:00 - 09:30',
  date: '2026-12-02',
  status: 'BOOKED',
};

const slotsPayload = {
  slots: [
    {
      slotId: 12,
      doctorId: 5,
      doctorName: 'BS. CKII Nguyễn Văn A',
      roomCode: 'P201',
      roomName: 'Phòng 201',
      startsAt: '2026-12-02T10:00:00',
      timeRange: '10:00 - 10:30',
      shift: 'MORNING',
      remainingSlots: 2,
    },
  ],
};

function makeAxiosError(status: number, detail: string): AxiosError {
  const config = { headers: {} } as InternalAxiosRequestConfig;
  const response: AxiosResponse = {
    data: { detail },
    status,
    statusText: String(status),
    headers: {},
    config,
  };
  return new AxiosError(detail, `ERR_BAD_REQUEST_${status}`, config, {}, response);
}

function renderModal(
  onSubmit: () => Promise<never>,
  onReassigned = vi.fn(),
  appointmentOverride: ScheduledCheckInAppointment = appointment,
) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <CheckInModal
        isOpen
        onClose={() => {}}
        appointment={appointmentOverride}
        onSubmit={onSubmit}
        onReassigned={onReassigned}
      />
    </QueryClientProvider>,
  );
  return { onReassigned };
}

async function submitValidCheckIn() {
  fireEvent.change(screen.getByLabelText(/Lý do đến khám hôm nay/i), {
    target: { value: 'Tái khám cao huyết áp định kỳ' },
  });
  fireEvent.click(screen.getByLabelText(/Đã đối chiếu thông tin CCCD/i));
  fireEvent.click(screen.getByRole('button', { name: /Xác nhận Check-in & Cấp STT/i }));
}

describe('CheckInModal — xử lý 409 cần đổi ca/huỷ', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('409 do bác sĩ tạm ngưng → hiện nút Đổi/Huỷ, đổi ca xong mở lại form với lịch mới', async () => {
    const detail = 'Bác sĩ phụ trách lịch hẹn hiện đang tạm ngưng hoạt động.';
    vi.spyOn(apiClient, 'get').mockResolvedValue({ data: slotsPayload });
    vi.spyOn(apiClient, 'post').mockResolvedValue({
      data: {
        appointmentId: 77,
        appointmentCode: 'APT-2026-0077',
        newAppointmentId: 88,
        newAppointmentCode: 'APT-2026-0088',
        targetSlotId: 12,
        doctorId: 5,
        doctorName: 'BS. CKII Nguyễn Văn A',
        roomCode: 'P201',
        roomName: 'Phòng 299',
        startsAt: '2026-12-02T10:15:00',
        timeRange: '10:15 - 10:45',
        status: 'BOOKED',
      },
    });

    const { onReassigned } = renderModal(async () => {
      throw makeAxiosError(409, detail);
    });

    await submitValidCheckIn();

    expect(await screen.findByText(detail)).toBeInTheDocument();
    const changeButton = screen.getByRole('button', { name: /Đổi bác sĩ \/ ca khác/i });
    expect(changeButton).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Huỷ lịch hẹn/i })).toBeInTheDocument();

    fireEvent.click(changeButton);
    fireEvent.click(await screen.findByRole('radio', { name: /BS\. CKII Nguyễn Văn A/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Bác sĩ nghỉ' }));
    fireEvent.click(screen.getByRole('button', { name: /Xác nhận đổi lịch hẹn/i }));

    await waitFor(() => {
      expect(apiClient.post).toHaveBeenCalledWith('/reception/appointments/77/reassign-slot', {
        targetSlotId: 12,
        reason: 'Bác sĩ nghỉ',
      });
    });

    // Form check-in vẫn mở và đã cập nhật theo booking MỚI (newAppointmentId/Code + room/time response).
    expect(await screen.findByText('BS. CKII Nguyễn Văn A')).toBeInTheDocument();
    expect(screen.getByText('10:15 - 10:45')).toBeInTheDocument();
    expect(screen.getByText('APT-2026-0088')).toBeInTheDocument();
    expect(screen.getByText('Phòng 299')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /Xác nhận Check-in & Cấp STT/i }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /Đổi bác sĩ \/ ca khác/i }),
    ).not.toBeInTheDocument();
    expect(onReassigned).toHaveBeenCalledWith(
      expect.objectContaining({ appointmentId: 88, appointmentCode: 'APT-2026-0088' }),
    );
  });

  it('409 errorCode APPOINTMENT_REQUIRES_RESCHEDULE → hiện nút đổi/huỷ', async () => {
    const config = { headers: {} } as InternalAxiosRequestConfig;
    const response: AxiosResponse = {
      data: {
        code: 'APPOINTMENT_REQUIRES_RESCHEDULE',
        detail: 'Lịch hẹn cần được dời sang bác sĩ/ca khác.',
      },
      status: 409,
      statusText: '409',
      headers: {},
      config,
    };
    const error = new AxiosError(
      'APPOINTMENT_REQUIRES_RESCHEDULE',
      'ERR_BAD_REQUEST_409',
      config,
      {},
      response,
    );

    renderModal(async () => {
      throw error;
    });

    await submitValidCheckIn();

    expect(
      await screen.findByText('Lịch hẹn cần được dời sang bác sĩ/ca khác.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Đổi bác sĩ \/ ca khác/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Huỷ lịch hẹn/i })).toBeInTheDocument();
  });

  it('rescheduleRequired từ detail → hiện cảnh báo + nút đổi/huỷ ngay khi mở', () => {
    renderModal(
      async () => {
        throw new Error('không submit trong test này');
      },
      vi.fn(),
      { ...appointment, rescheduleRequired: true },
    );

    expect(screen.getByText(/Bác sĩ\/ca hiện tại không khả dụng/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Đổi bác sĩ \/ ca khác/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Huỷ lịch hẹn/i })).toBeInTheDocument();
  });

  it('409 không thuộc lý do vận hành (đã check-in) → không hiện nút đổi ca', async () => {
    renderModal(async () => {
      throw makeAxiosError(409, 'Lịch hẹn đã được check-in trước đó.');
    });

    await submitValidCheckIn();

    expect(await screen.findByText('Lịch hẹn đã được check-in trước đó.')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /Đổi bác sĩ \/ ca khác/i }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Huỷ lịch hẹn/i })).not.toBeInTheDocument();
  });
});

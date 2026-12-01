import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AxiosError, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { apiClient } from '@/shared/lib/axios';

import { ReassignSlotModal } from '../components/reassign-slot-modal';
import type { AppointmentActionContext } from '../types/reassign-slot.types';

const appointment: AppointmentActionContext = {
  idOrCode: '77',
  appointmentCode: 'APT-2026-0077',
  patientName: 'Trần Quốc Bảo',
  patientCode: 'BN-000091',
  doctorName: 'BS. Trần Văn Cũ',
  timeRange: '09:00 - 09:30',
  appointmentDate: '2026-12-02',
  serviceId: 3,
  serviceName: 'Khám Nội tổng quát',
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
    {
      slotId: 13,
      doctorId: 6,
      doctorName: 'BS. Lê Thị B',
      roomCode: 'P202',
      roomName: 'Phòng 202',
      startsAt: '2026-12-02T11:00:00',
      timeRange: '11:00 - 11:30',
      shift: 'MORNING',
      remainingSlots: 0,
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

function renderModal(onReassigned = vi.fn()) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const onClose = vi.fn();
  render(
    <QueryClientProvider client={queryClient}>
      <ReassignSlotModal
        open
        onClose={onClose}
        appointment={appointment}
        onReassigned={onReassigned}
      />
    </QueryClientProvider>,
  );
  return { onReassigned, onClose };
}

describe('ReassignSlotModal', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('tải slot, bắt buộc lý do rồi submit đúng endpoint + payload', async () => {
    vi.spyOn(apiClient, 'get').mockResolvedValue({ data: slotsPayload });
    const postSpy = vi.spyOn(apiClient, 'post').mockResolvedValue({
      data: {
        appointmentId: 77,
        appointmentCode: 'APT-2026-0077',
        newAppointmentId: 88,
        newAppointmentCode: 'APT-2026-0088',
        targetSlotId: 12,
        doctorId: 5,
        doctorName: 'BS. CKII Nguyễn Văn A',
        roomCode: 'P201',
        roomName: 'Phòng 201',
        startsAt: '2026-12-02T10:00:00',
        timeRange: '10:00 - 10:30',
        status: 'BOOKED',
      },
    });

    const { onReassigned } = renderModal();

    expect(await screen.findByText('BS. CKII Nguyễn Văn A')).toBeInTheDocument();
    expect(screen.getByText('10:00 - 10:30')).toBeInTheDocument();
    expect(screen.getByText('Phòng 201 (P201)')).toBeInTheDocument();
    expect(screen.getByText('Còn 2 chỗ')).toBeInTheDocument();
    expect(screen.getByText('Hết chỗ')).toBeInTheDocument();
    expect(apiClient.get).toHaveBeenCalledWith('/reception/appointments/77/alternative-slots');

    fireEvent.click(screen.getByRole('radio', { name: /BS\. CKII Nguyễn Văn A/ }));

    const confirmButton = screen.getByRole('button', { name: /Xác nhận đổi lịch hẹn/i });
    expect(confirmButton).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'Bác sĩ nghỉ' }));
    expect(confirmButton).toBeEnabled();
    fireEvent.click(confirmButton);

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith('/reception/appointments/77/reassign-slot', {
        targetSlotId: 12,
        reason: 'Bác sĩ nghỉ',
      });
    });
    expect(onReassigned).toHaveBeenCalledTimes(1);
    expect(onReassigned.mock.calls[0][0]).toMatchObject({
      appointmentId: 77,
      newAppointmentId: 88,
      newAppointmentCode: 'APT-2026-0088',
      targetSlotId: 12,
      roomName: 'Phòng 201',
      timeRange: '10:00 - 10:30',
      slot: { slotId: 12, doctorName: 'BS. CKII Nguyễn Văn A' },
    });
  });

  it('lý do "Khác" bắt buộc nhập nội dung mới cho xác nhận', async () => {
    vi.spyOn(apiClient, 'get').mockResolvedValue({ data: slotsPayload });
    renderModal();

    fireEvent.click(await screen.findByRole('radio', { name: /BS\. CKII Nguyễn Văn A/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Khác' }));

    const confirmButton = screen.getByRole('button', { name: /Xác nhận đổi lịch hẹn/i });
    expect(confirmButton).toBeDisabled();

    fireEvent.change(screen.getByLabelText(/Lý do cụ thể/i), {
      target: { value: 'Bác sĩ phải mổ cấp cứu' },
    });
    expect(confirmButton).toBeEnabled();
  });

  it('chấp nhận mảng slot trực tiếp thay vì { slots }', async () => {
    const getSpy = vi.spyOn(apiClient, 'get').mockResolvedValue({ data: [slotsPayload.slots[0]] });
    renderModal();

    expect(await screen.findByText('BS. CKII Nguyễn Văn A')).toBeInTheDocument();
    expect(getSpy).toHaveBeenCalled();
  });

  it('sắp slot theo độ lệch giờ so với giờ hẹn hiện tại', async () => {
    vi.spyOn(apiClient, 'get').mockResolvedValue({ data: slotsPayload });
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    render(
      <QueryClientProvider client={queryClient}>
        <ReassignSlotModal
          open
          onClose={() => {}}
          appointment={{ ...appointment, timeRange: '11:20 - 11:50' }}
        />
      </QueryClientProvider>,
    );

    const radios = await screen.findAllByRole('radio');
    expect(radios[0]).toHaveAccessibleName(/BS\. Lê Thị B/);
    expect(radios[1]).toHaveAccessibleName(/BS\. CKII Nguyễn Văn A/);
  });

  it('lỗi 409 hiện message tiếng Việt và giữ modal để chọn lại', async () => {
    vi.spyOn(apiClient, 'get').mockResolvedValue({ data: slotsPayload });
    vi.spyOn(apiClient, 'post').mockRejectedValue(
      makeAxiosError(409, 'Khung giờ vừa được đặt hết chỗ. Vui lòng chọn khung giờ khác.'),
    );

    renderModal();

    fireEvent.click(await screen.findByRole('radio', { name: /BS\. CKII Nguyễn Văn A/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Bác sĩ bận' }));
    fireEvent.click(screen.getByRole('button', { name: /Xác nhận đổi lịch hẹn/i }));

    expect(
      await screen.findByText('Khung giờ vừa được đặt hết chỗ. Vui lòng chọn khung giờ khác.'),
    ).toBeInTheDocument();
    expect(screen.getByText('BS. CKII Nguyễn Văn A')).toBeInTheDocument();
  });

  it('không gọi API khi không có slot', async () => {
    vi.spyOn(apiClient, 'get').mockResolvedValue({ data: { slots: [] } });
    renderModal();

    expect(
      await screen.findByText(/Không còn khung giờ phù hợp trong ngày hẹn/i),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Xác nhận đổi lịch hẹn/i })).toBeDisabled();
  });
});

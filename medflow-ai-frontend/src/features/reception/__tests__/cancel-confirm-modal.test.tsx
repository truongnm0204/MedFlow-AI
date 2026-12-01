import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AxiosError, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { apiClient } from '@/shared/lib/axios';

import { CancelConfirmModal } from '../components/cancel-confirm-modal';
import type { AppointmentActionContext } from '../types/reassign-slot.types';

const appointment: AppointmentActionContext = {
  idOrCode: 'APT-2026-0077',
  appointmentCode: 'APT-2026-0077',
  patientName: 'Trần Quốc Bảo',
  patientCode: 'BN-000091',
  doctorName: 'BS. CKII Nguyễn Văn Hùng',
  timeRange: '09:00 - 09:30',
  appointmentDate: '2026-12-02',
  serviceId: 3,
  serviceName: 'Khám Nội tổng quát',
};

function makeAxiosError(status: number, detail: string, code?: string): AxiosError {
  const config = { headers: {} } as InternalAxiosRequestConfig;
  const response: AxiosResponse = {
    data: { detail, ...(code ? { code } : {}) },
    status,
    statusText: String(status),
    headers: {},
    config,
  };
  return new AxiosError(detail, `ERR_BAD_REQUEST_${status}`, config, {}, response);
}

function renderModal(onCancelled = vi.fn()) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const onClose = vi.fn();
  render(
    <QueryClientProvider client={queryClient}>
      <CancelConfirmModal
        open
        onClose={onClose}
        appointment={appointment}
        onCancelled={onCancelled}
      />
    </QueryClientProvider>,
  );
  return { onCancelled, onClose };
}

describe('CancelConfirmModal', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('bắt buộc lý do ở bước 1 rồi mới cho sang bước xác nhận', () => {
    renderModal();

    expect(screen.getByText(/Bước 1\/2/i)).toBeInTheDocument();
    const continueButton = screen.getByRole('button', { name: 'Tiếp tục' });
    expect(continueButton).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'Bệnh nhân không thể đến khám' }));
    expect(continueButton).toBeEnabled();
    fireEvent.click(continueButton);

    expect(screen.getByText(/Bước 2\/2/i)).toBeInTheDocument();
    expect(screen.getByText(/Sau khi huỷ, lịch hẹn không thể khôi phục/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Xác nhận huỷ lịch hẹn/i })).toBeInTheDocument();
  });

  it('lý do "Khác" bắt buộc nhập nội dung', () => {
    renderModal();

    fireEvent.click(screen.getByRole('button', { name: 'Khác' }));
    const continueButton = screen.getByRole('button', { name: 'Tiếp tục' });
    expect(continueButton).toBeDisabled();

    fireEvent.change(screen.getByLabelText(/Lý do cụ thể/i), {
      target: { value: 'Bệnh nhân xin về' },
    });
    expect(continueButton).toBeEnabled();
  });

  it('lý do quá 500 ký tự → báo lỗi và chặn tiếp tục', () => {
    renderModal();

    fireEvent.click(screen.getByRole('button', { name: 'Khác' }));
    const input = screen.getByLabelText(/Lý do cụ thể/i);
    expect(input).toHaveAttribute('maxlength', '500');
    fireEvent.change(input, { target: { value: 'x'.repeat(501) } });

    expect(screen.getByText(/Lý do huỷ tối đa 500 ký tự/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Tiếp tục' })).toBeDisabled();
  });

  it('BE 400 code CANCEL_REASON_TOO_LONG → hiện message theo code', async () => {
    vi.spyOn(apiClient, 'post').mockRejectedValue(
      makeAxiosError(400, 'Reason too long.', 'CANCEL_REASON_TOO_LONG'),
    );
    renderModal();

    fireEvent.click(screen.getByRole('button', { name: 'Bệnh nhân không thể đến khám' }));
    fireEvent.click(screen.getByRole('button', { name: 'Tiếp tục' }));
    fireEvent.click(screen.getByRole('button', { name: /Xác nhận huỷ lịch hẹn/i }));

    expect(await screen.findByText('Lý do huỷ tối đa 500 ký tự.')).toBeInTheDocument();
  });

  it('BE 409 code CANCEL_QUEUE_ACTIVE → hiện message theo code', async () => {
    vi.spyOn(apiClient, 'post').mockRejectedValue(
      makeAxiosError(409, 'Queue active.', 'CANCEL_QUEUE_ACTIVE'),
    );
    renderModal();

    fireEvent.click(screen.getByRole('button', { name: 'Bệnh nhân không thể đến khám' }));
    fireEvent.click(screen.getByRole('button', { name: 'Tiếp tục' }));
    fireEvent.click(screen.getByRole('button', { name: /Xác nhận huỷ lịch hẹn/i }));

    expect(
      await screen.findByText('Bệnh nhân đang chờ hoặc hàng đợi đang hoạt động, không thể huỷ.'),
    ).toBeInTheDocument();
  });

  it('xác nhận bước 2 gọi đúng endpoint cancel với lý do', async () => {
    const postSpy = vi.spyOn(apiClient, 'post').mockResolvedValue({ data: { message: 'Đã huỷ' } });
    const { onCancelled } = renderModal();

    fireEvent.click(
      screen.getByRole('button', { name: 'Bệnh nhân không đồng ý đổi lịch / ca khác' }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Tiếp tục' }));
    fireEvent.click(screen.getByRole('button', { name: /Xác nhận huỷ lịch hẹn/i }));

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith('/reception/appointments/APT-2026-0077/cancel', {
        reason: 'Bệnh nhân không đồng ý đổi lịch / ca khác',
      });
    });
    expect(onCancelled).toHaveBeenCalledTimes(1);
    expect(await screen.findByText(/Đã huỷ lịch hẹn/i)).toBeInTheDocument();
  });
});

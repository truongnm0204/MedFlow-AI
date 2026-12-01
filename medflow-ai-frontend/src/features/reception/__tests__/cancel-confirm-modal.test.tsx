import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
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

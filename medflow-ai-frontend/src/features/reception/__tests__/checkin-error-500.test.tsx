import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AxiosError, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useToastStore } from '@/shared/ui/toast';

import { CheckInModal } from '../components/checkin-modal';
import type { ScheduledCheckInAppointment } from '../types/checkin.types';

/**
 * Regression: lễ tân xác nhận check-in, API trả 500 — modal không được nuốt lỗi.
 * Trước fix: body rỗng → message rỗng (không render gì) hoặc modal bị realtime refetch
 * unmount mất state lỗi; lễ tân không biết đã lỗi, lịch hẹn vẫn BOOKED.
 */
const mockAppointment: ScheduledCheckInAppointment = {
  id: 'ap-001',
  appointmentCode: 'APT-2024-0012',
  patientCode: 'BN-2024-0018',
  patientName: 'Đỗ Gia Huy',
  gender: 'MALE',
  birthYear: 1990,
  identityCard: '001090012345',
  phoneNumber: '0912345678',
  doctorName: 'BS. CKII Trần Khánh',
  department: 'Nội tổng quát',
  roomName: 'P.102',
  time: '09:00',
  date: '2026-10-30',
  status: 'BOOKED',
};

function makeServerError(status: number, data: unknown): AxiosError {
  const config = { headers: {} } as InternalAxiosRequestConfig;
  const response: AxiosResponse = {
    data,
    status,
    statusText: String(status),
    headers: {},
    config,
  };
  return new AxiosError(
    'Request failed with status code 500',
    'ERR_BAD_RESPONSE',
    config,
    {},
    response,
  );
}

function fillValidForm() {
  fireEvent.change(screen.getByLabelText(/Lý do đến khám hôm nay/i), {
    target: { value: 'Tái khám định kỳ' },
  });
  fireEvent.click(
    screen.getByRole('checkbox', {
      name: /Đã đối chiếu thông tin CCCD \/ VNeID trùng khớp/i,
    }),
  );
}

// Không render ToastViewport: viewport tự dismiss toast sau durationMs (4.5s) và toast card cũng
// có role=alert — gây nhiễu findByRole. Assert trực tiếp zustand store (viewport chỉ là renderer).
function renderModal(onSubmit: () => Promise<never>) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <CheckInModal isOpen onClose={vi.fn()} appointment={mockAppointment} onSubmit={onSubmit} />
    </QueryClientProvider>,
  );
}

describe('CheckInModal — lỗi 500 không bị nuốt', () => {
  afterEach(() => {
    useToastStore.getState().clear();
  });

  it('500 body rỗng → modal giữ mở, hiện thông báo hệ thống tiếng Việt (role=alert) + toast.error', async () => {
    renderModal(async () => {
      throw makeServerError(500, null);
    });

    fillValidForm();
    fireEvent.click(screen.getByRole('button', { name: /Xác nhận Check-in & Cấp STT/i }));

    // Modal vẫn mở (chỉ đóng khi thành công)
    expect(await screen.findByRole('dialog')).toBeInTheDocument();

    // Alert trong modal hiện fallback tiếng Việt — không phải chuỗi rỗng, không phải axios message
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Lỗi hệ thống, vui lòng thử lại.');
    expect(alert).not.toHaveTextContent('Request failed with status code');

    // Toast error đã push vào store (sống ngoài vòng đời modal)
    await waitFor(() => {
      expect(useToastStore.getState().toasts.some((t) => t.tone === 'error')).toBe(true);
    });
    const errorToast = useToastStore.getState().toasts.find((t) => t.tone === 'error');
    expect(errorToast?.message).toContain('Lỗi hệ thống, vui lòng thử lại.');
  });

  it('500 có ProblemDetails.detail → ưu tiên detail của BE', async () => {
    renderModal(async () => {
      throw makeServerError(500, { detail: 'Lỗi cơ sở dữ liệu khi cấp số thứ tự.' });
    });

    fillValidForm();
    fireEvent.click(screen.getByRole('button', { name: /Xác nhận Check-in & Cấp STT/i }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Lỗi cơ sở dữ liệu khi cấp số thứ tự.');
  });

  it('modal bị unmount giữa chừng (realtime refetch thay/xoá dòng) → toast vẫn giữ lỗi sau unmount', async () => {
    const { unmount } = renderModal(async () => {
      throw makeServerError(500, null);
    });

    fillValidForm();
    fireEvent.click(screen.getByRole('button', { name: /Xác nhận Check-in & Cấp STT/i }));

    // Chờ submit reject xong — toast đã push
    await waitFor(() => {
      expect(useToastStore.getState().toasts.some((t) => t.tone === 'error')).toBe(true);
    });

    // Mô phỏng realtime refetch unmount toàn bộ cây modal
    unmount();

    // Store vẫn giữ lỗi — người dùng thấy toast dù modal đã biến mất
    const errorToasts = useToastStore.getState().toasts.filter((t) => t.tone === 'error');
    expect(errorToasts.length).toBeGreaterThan(0);
    expect(errorToasts[0]?.message).toContain('Lỗi hệ thống');
  });
});

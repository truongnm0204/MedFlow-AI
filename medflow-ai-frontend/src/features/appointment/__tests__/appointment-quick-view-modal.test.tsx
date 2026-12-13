import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { apiClient } from '@/shared/lib/axios';

import { AppointmentQuickViewModal } from '../components/appointment-quick-view-modal';
import { MOCK_APPOINTMENTS } from '../data/appointment-list-mock';
import type { AppointmentListItem } from '../types/appointment-list.types';

const listAppointment: AppointmentListItem = {
  ...MOCK_APPOINTMENTS[0],
  scanUrl: null,
  scanCode: null,
};

function renderModal(appointment: AppointmentListItem) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <AppointmentQuickViewModal appointment={appointment} onClose={() => {}} />
    </QueryClientProvider>,
  );
}

describe('AppointmentQuickViewModal — QR check-in', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('list không có scanUrl nhưng detail có → tự tải detail và render QR thật', async () => {
    const detail: AppointmentListItem = {
      ...listAppointment,
      scanUrl: 'https://medflow.vn/s/AP-7K2MPQ9XTB',
      scanCode: 'AP-7K2MPQ9XTB',
    };
    const getSpy = vi.spyOn(apiClient, 'get').mockResolvedValue({ data: detail });

    renderModal(listAppointment);

    const qr = await screen.findByRole('img', { name: 'Mã QR check-in #AP-7K2MPQ9XTB' });
    expect(screen.queryByRole('img', { name: /minh họa/i })).not.toBeInTheDocument();
    expect(qr.querySelector('svg title')).toHaveTextContent('QR check-in AP-7K2MPQ9XTB');
    expect(getSpy).toHaveBeenCalledWith(
      `/appointments/${encodeURIComponent(listAppointment.appointmentCode)}`,
    );
  });

  it('detail trả scanUrl null → giữ placeholder minh họa', async () => {
    vi.spyOn(apiClient, 'get').mockResolvedValue({ data: { ...listAppointment } });

    renderModal(listAppointment);

    const placeholder = await screen.findByRole('img', { name: /Mã QR check-in minh họa #/ });
    expect(placeholder.querySelector('svg title')).toBeNull();
  });

  it('detail query lỗi → vẫn hiển thị modal với dữ liệu list', async () => {
    vi.spyOn(apiClient, 'get').mockRejectedValue(new Error('boom'));

    renderModal(listAppointment);

    expect(await screen.findByText(`#${listAppointment.appointmentCode}`)).toBeInTheDocument();
    expect(screen.getByRole('img', { name: /Mã QR check-in minh họa #/ })).toBeInTheDocument();
  });

  it('ẩn trang nền bằng display: none khi in để không tràn chiều cao (#1028)', async () => {
    vi.spyOn(apiClient, 'get').mockResolvedValue({ data: { ...listAppointment } });

    renderModal(listAppointment);

    const printArea = await screen.findByText(`#${listAppointment.appointmentCode}`);
    const container = printArea.closest('#appointment-slip-print-area');
    const styleText = container?.querySelector('style')?.textContent ?? '';
    expect(styleText).toContain('display: none !important');
    expect(styleText).not.toContain('body * { visibility: hidden');
    expect(styleText).toContain('position: static !important');
  });
});

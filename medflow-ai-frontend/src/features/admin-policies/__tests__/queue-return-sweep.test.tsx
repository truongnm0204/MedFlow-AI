import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useAuthStore } from '@/features/auth/store/auth.store';
import { ToastViewport, toast } from '@/shared/ui/toast';

import * as queueMaintenanceApi from '../api/queue-maintenance.api';
import * as queuePolicyApi from '../api/queue-policy.api';
import { QueuePolicyPage } from '../pages/queue-policy-page';
import type { QueuePolicyDto } from '../types/queue-policy.types';

const LOADED_QUEUE_POLICY_DTO: QueuePolicyDto = {
  graceMinutes: 10,
  expectedDurationMinutes: 25,
  safetyBufferMinutes: 5,
  walkinPriorityRatio: { priority: 2, normal: 1 },
  publicNumberImmutable: true,
  manualPriorityRequiresVerification: false,
  lastUpdatedAt: '2026-12-01T03:00:00Z',
};

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/admin/queue-policy']}>
        <QueuePolicyPage />
        <ToastViewport />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('QueuePolicyPage — quét lượt quay lại', () => {
  beforeEach(() => {
    toast.clear();
    useAuthStore.setState({
      isAuthenticated: true,
      user: {
        id: 1,
        email: 'admin@medflow.vn',
        fullName: 'Quản trị Bệnh viện',
        roles: ['HOSPITAL_ADMIN'],
        patientCode: null,
      },
    });
    vi.spyOn(queuePolicyApi, 'fetchQueuePolicyApi').mockResolvedValue(LOADED_QUEUE_POLICY_DTO);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    toast.clear();
  });

  it('xác nhận nhẹ rồi gọi sweep API và toast số liệu thật', async () => {
    const sweepSpy = vi
      .spyOn(queueMaintenanceApi, 'sweepReturnQueueApi')
      .mockResolvedValueOnce({ scanned: 12, created: 5, skipped: 7 });

    renderPage();

    await screen.findByLabelText(/Thời gian ân hạn đúng giờ/i);
    fireEvent.click(screen.getByRole('button', { name: /^Quét lượt quay lại$/i }));

    expect(screen.getByRole('heading', { name: /Quét lượt quay lại/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Quét ngay/i }));

    await waitFor(() => expect(sweepSpy).toHaveBeenCalledTimes(1));
    expect(await screen.findByTestId('toast-success')).toHaveTextContent(
      'Quét 12, tạo 5, bỏ qua 7',
    );
  });

  it('hiện lỗi và không toast thành công khi sweep thất bại', async () => {
    vi.spyOn(queueMaintenanceApi, 'sweepReturnQueueApi').mockRejectedValueOnce(
      new Error('Không đủ quyền quét lượt quay lại.'),
    );

    renderPage();

    await screen.findByLabelText(/Thời gian ân hạn đúng giờ/i);
    fireEvent.click(screen.getByRole('button', { name: /^Quét lượt quay lại$/i }));
    fireEvent.click(screen.getByRole('button', { name: /Quét ngay/i }));

    expect(await screen.findByTestId('toast-error')).toHaveTextContent(
      'Không đủ quyền quét lượt quay lại.',
    );
    expect(screen.queryByText(/Quét \d+, tạo \d+, bỏ qua \d+/)).not.toBeInTheDocument();
  });
});

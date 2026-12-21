import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { toast } from '@/shared/ui/toast';

import * as returnCoordinationApi from '../api/return-coordination.api';
import {
  ConfirmVisitPresenceModal,
  type ConfirmVisitPresenceTarget,
} from '../components/confirm-visit-presence-modal';
import type { VisitQueueEnrollmentTicketDto } from '../types/return-coordination.types';

const TARGET: ConfirmVisitPresenceTarget = {
  visitCode: 'VIS-2026-1203-001',
  patientName: 'Nguyễn Văn A',
  ticketNo: 'R012',
  roomCode: 'P102',
};

const CONFIRMED_TICKET: VisitQueueEnrollmentTicketDto = {
  queueEntryId: '91',
  visitId: 401,
  queueType: 'RETURN_CONSULTATION',
  queueNumber: 12,
  queueDate: '2026-12-03',
  status: 'WAITING',
  presenceStatus: 'PRESENT',
  servicePointId: 7,
  servicePointName: 'Phòng khám Nội 102',
  coordinationPurpose: 'RESULT_CONCLUSION',
  presenceConfirmed: true,
  presenceConfirmedAt: '2026-12-03T03:00:00Z',
};

function renderModal(onConfirmed = vi.fn()) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');
  render(
    <QueryClientProvider client={queryClient}>
      <ConfirmVisitPresenceModal
        open
        target={TARGET}
        onClose={() => undefined}
        onConfirmed={onConfirmed}
      />
    </QueryClientProvider>,
  );
  return { queryClient, invalidateSpy, onConfirmed };
}

describe('ConfirmVisitPresenceModal', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    toast.clear();
  });

  it('không còn lựa chọn QR, chỉ hiển thị cố định điều dưỡng xác nhận', () => {
    renderModal();

    // Không còn control chọn phương thức (radio) nào.
    expect(screen.queryByRole('radio')).toBeNull();
    // Không hiển thị lựa chọn quét QR.
    expect(screen.queryByText(/Quét QR tại phòng/i)).toBeNull();
    // Hiển thị cố định điều dưỡng xác nhận.
    expect(screen.getByTestId('presence-method-fixed')).toHaveTextContent('Điều dưỡng xác nhận');
  });

  it('gửi method NURSE + note tùy chọn, gọi onConfirmed và refetch hàng đợi', async () => {
    const apiSpy = vi
      .spyOn(returnCoordinationApi, 'confirmVisitPresenceApi')
      .mockResolvedValueOnce(CONFIRMED_TICKET);
    const { invalidateSpy, onConfirmed } = renderModal();

    fireEvent.change(screen.getByLabelText(/Ghi chú/i), {
      target: { value: '  Điều dưỡng xác nhận bệnh nhân đã có mặt  ' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Xác nhận có mặt/i }));

    await waitFor(() => {
      expect(apiSpy).toHaveBeenCalledWith(TARGET.visitCode, {
        method: 'NURSE',
        note: 'Điều dưỡng xác nhận bệnh nhân đã có mặt',
      });
    });
    await waitFor(() => expect(onConfirmed).toHaveBeenCalledWith(CONFIRMED_TICKET));
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ['reception', 'examination-queue'],
    });
  });

  it('gửi method NURSE và bỏ note rỗng', async () => {
    const apiSpy = vi
      .spyOn(returnCoordinationApi, 'confirmVisitPresenceApi')
      .mockResolvedValueOnce(CONFIRMED_TICKET);
    renderModal();

    fireEvent.click(screen.getByRole('button', { name: /Xác nhận có mặt/i }));

    await waitFor(() => {
      expect(apiSpy).toHaveBeenCalledWith(TARGET.visitCode, {
        method: 'NURSE',
        note: undefined,
      });
    });
  });

  it('chặn gửi và báo lỗi khi note vượt 500 ký tự', () => {
    const apiSpy = vi.spyOn(returnCoordinationApi, 'confirmVisitPresenceApi');
    renderModal();

    fireEvent.change(screen.getByLabelText(/Ghi chú/i), {
      target: { value: 'a'.repeat(501) },
    });

    expect(screen.getByText('Ghi chú tối đa 500 ký tự.')).toBeInTheDocument();
    const submit = screen.getByRole('button', { name: /Xác nhận có mặt/i });
    expect(submit).toBeDisabled();
    fireEvent.click(submit);
    expect(apiSpy).not.toHaveBeenCalled();
  });
});

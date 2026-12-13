import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AxiosError, type InternalAxiosRequestConfig } from 'axios';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { apiClient } from '@/shared/lib/axios';

import { ReceptionVisitResumeModal } from '../components/reception-visit-resume-modal';
import type { VisitResumeContextResponseDto } from '../types/visit-cross-day.types';

const visitCode = 'VIS-202611-0042';

const mockContext: VisitResumeContextResponseDto = {
  visitId: 42,
  visitCode,
  checkedInAt: '2026-11-24T08:15:00',
  visitStatus: 'IN_PROGRESS',
  presenceState: 'LEFT',
  lastPresentDate: '2026-11-24',
  lastResumedAt: null,
  isPresentToday: false,
  readyForReturnAt: null,
  isReadyForReturn: false,
  assignedDoctorId: 11,
  assignedDoctorName: 'BS.CKII Nguyễn Minh Khôi',
  examinationRoomId: 101,
  isOverdueForReview: false,
  overdueReviewReasons: [],
  isAssignedDoctorActive: true,
  chargesSummary: { payableTotal: 150000, recognizedPaidTotal: 150000, amountDue: 0 },
  diagnosticOrders: [],
  activeTodayQueues: [],
};

function renderWithProviders(ui: React.ReactElement) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
}

function conflictError(code: string): AxiosError {
  const config = { headers: {} } as InternalAxiosRequestConfig;
  const error = new AxiosError('conflict', 'ERR_BAD_REQUEST', config);
  error.response = {
    status: 409,
    statusText: 'Conflict',
    data: { code, detail: code },
    headers: {},
    config,
  };
  return error;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('ReceptionVisitResumeModal — Tiếp tục khám lần đầu (EXAMINATION, #1002)', () => {
  it('gọi POST /visits/{id}/queue-enrollments target EXAMINATION và đóng modal khi thành công', async () => {
    const user = userEvent.setup();
    vi.spyOn(apiClient, 'get').mockResolvedValue({ data: mockContext });
    const postSpy = vi.spyOn(apiClient, 'post').mockResolvedValue({
      data: {
        queueEntryId: 555,
        ticketNo: 'P.101-007',
        queueNumber: 7,
        queueDate: '2026-12-13',
        servicePointId: 101,
        roomCode: 'P.101',
        roomName: 'Buồng khám Nội 101',
        status: 'WAITING',
        idempotentReplay: false,
      },
    });
    const onClose = vi.fn();

    renderWithProviders(
      <ReceptionVisitResumeModal open initialVisitCode={visitCode} onClose={onClose} />,
    );

    await screen.findByText(visitCode);
    await user.click(screen.getByRole('tab', { name: /Tiếp tục khám lần đầu/i }));
    await user.click(screen.getByRole('button', { name: /Xếp lại lượt khám/i }));

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith(
        `/visits/${visitCode}/queue-enrollments`,
        expect.objectContaining({ target: 'EXAMINATION' }),
      );
    });
    // KHÔNG được gọi endpoint /resume cho mode này.
    expect(postSpy).not.toHaveBeenCalledWith(
      `/reception/visits/${visitCode}/resume`,
      expect.anything(),
    );
    await waitFor(() => {
      expect(onClose).toHaveBeenCalled();
    });
  });

  it('map lỗi 409 ACTIVE_QUEUE_EXISTS sang tiếng Việt', async () => {
    const user = userEvent.setup();
    vi.spyOn(apiClient, 'get').mockResolvedValue({ data: mockContext });
    vi.spyOn(apiClient, 'post').mockRejectedValue(conflictError('ACTIVE_QUEUE_EXISTS'));

    renderWithProviders(
      <ReceptionVisitResumeModal open initialVisitCode={visitCode} onClose={vi.fn()} />,
    );

    await screen.findByText(visitCode);
    await user.click(screen.getByRole('tab', { name: /Tiếp tục khám lần đầu/i }));
    await user.click(screen.getByRole('button', { name: /Xếp lại lượt khám/i }));

    expect(await screen.findByText(/đã có vé hàng đợi còn hiệu lực/i)).toBeInTheDocument();
  });

  it('map lỗi 409 VISIT_TERMINAL sang tiếng Việt', async () => {
    const user = userEvent.setup();
    vi.spyOn(apiClient, 'get').mockResolvedValue({ data: mockContext });
    vi.spyOn(apiClient, 'post').mockRejectedValue(conflictError('VISIT_TERMINAL'));

    renderWithProviders(
      <ReceptionVisitResumeModal open initialVisitCode={visitCode} onClose={vi.fn()} />,
    );

    await screen.findByText(visitCode);
    await user.click(screen.getByRole('tab', { name: /Tiếp tục khám lần đầu/i }));
    await user.click(screen.getByRole('button', { name: /Xếp lại lượt khám/i }));

    expect(await screen.findByText(/trạng thái kết thúc/i)).toBeInTheDocument();
  });

  it('map lỗi 409 DOCTOR_PRICE_CHANGE_BLOCKED sang tiếng Việt', async () => {
    const user = userEvent.setup();
    vi.spyOn(apiClient, 'get').mockResolvedValue({ data: mockContext });
    vi.spyOn(apiClient, 'post').mockRejectedValue(conflictError('DOCTOR_PRICE_CHANGE_BLOCKED'));

    renderWithProviders(
      <ReceptionVisitResumeModal open initialVisitCode={visitCode} onClose={vi.fn()} />,
    );

    await screen.findByText(visitCode);
    await user.click(screen.getByRole('tab', { name: /Tiếp tục khám lần đầu/i }));
    await user.click(screen.getByRole('button', { name: /Xếp lại lượt khám/i }));

    expect(await screen.findByText(/Giá khám của bác sĩ/i)).toBeInTheDocument();
  });

  it('không tự chặn client — bấm nút gọi API ngay cả khi visitStatus lạ', async () => {
    const user = userEvent.setup();
    vi.spyOn(apiClient, 'get').mockResolvedValue({
      data: { ...mockContext, visitStatus: 'COMPLETED' },
    });
    const postSpy = vi.spyOn(apiClient, 'post').mockRejectedValue(conflictError('VISIT_TERMINAL'));

    renderWithProviders(
      <ReceptionVisitResumeModal open initialVisitCode={visitCode} onClose={vi.fn()} />,
    );

    await screen.findByText(visitCode);
    await user.click(screen.getByRole('tab', { name: /Tiếp tục khám lần đầu/i }));
    await user.click(screen.getByRole('button', { name: /Xếp lại lượt khám/i }));

    // FE không tự chặn COMPLETED/terminal — quyết định thuộc BE (409 trả về hiển thị lỗi).
    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith(
        `/visits/${visitCode}/queue-enrollments`,
        expect.objectContaining({ target: 'EXAMINATION' }),
      );
    });
    expect(await screen.findByText(/trạng thái kết thúc/i)).toBeInTheDocument();
  });
});

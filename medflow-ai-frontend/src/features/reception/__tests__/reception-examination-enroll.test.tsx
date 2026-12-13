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

function mockGetWithDoctors() {
  return vi.spyOn(apiClient, 'get').mockImplementation(async (url) => {
    if (String(url).includes('/assignable-doctors')) {
      return {
        data: {
          doctors: [
            {
              doctorId: 22,
              doctorCode: 'DOC-022',
              fullName: 'BS.CKI Trần Thu Hà',
              roomCode: 'P.103',
            },
          ],
        },
      };
    }
    return { data: mockContext };
  });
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

    expect(await screen.findByText(/có giá khám khác với lần khám trước/i)).toBeInTheDocument();
  });

  it('map lỗi 409 DOCTOR_NOT_ELIGIBLE sang tiếng Việt', async () => {
    const user = userEvent.setup();
    vi.spyOn(apiClient, 'get').mockResolvedValue({ data: mockContext });
    vi.spyOn(apiClient, 'post').mockRejectedValue(conflictError('DOCTOR_NOT_ELIGIBLE'));

    renderWithProviders(
      <ReceptionVisitResumeModal open initialVisitCode={visitCode} onClose={vi.fn()} />,
    );

    await screen.findByText(visitCode);
    await user.click(screen.getByRole('tab', { name: /Tiếp tục khám lần đầu/i }));
    await user.click(screen.getByRole('button', { name: /Xếp lại lượt khám/i }));

    expect(await screen.findByText(/không còn hoạt động, đã chuyển cơ sở/i)).toBeInTheDocument();
  });

  it('map lỗi 409 DOCTOR_NOT_AUTHORIZED_FOR_SERVICE sang tiếng Việt', async () => {
    const user = userEvent.setup();
    vi.spyOn(apiClient, 'get').mockResolvedValue({ data: mockContext });
    vi.spyOn(apiClient, 'post').mockRejectedValue(
      conflictError('DOCTOR_NOT_AUTHORIZED_FOR_SERVICE'),
    );

    renderWithProviders(
      <ReceptionVisitResumeModal open initialVisitCode={visitCode} onClose={vi.fn()} />,
    );

    await screen.findByText(visitCode);
    await user.click(screen.getByRole('tab', { name: /Tiếp tục khám lần đầu/i }));
    await user.click(screen.getByRole('button', { name: /Xếp lại lượt khám/i }));

    expect(await screen.findByText(/chưa được phân quyền dịch vụ khám/i)).toBeInTheDocument();
  });

  it('map lỗi 409 NO_ACTIVE_EXAMINATION_SERVICE_POINT sang tiếng Việt', async () => {
    const user = userEvent.setup();
    vi.spyOn(apiClient, 'get').mockResolvedValue({ data: mockContext });
    vi.spyOn(apiClient, 'post').mockRejectedValue(
      conflictError('NO_ACTIVE_EXAMINATION_SERVICE_POINT'),
    );

    renderWithProviders(
      <ReceptionVisitResumeModal open initialVisitCode={visitCode} onClose={vi.fn()} />,
    );

    await screen.findByText(visitCode);
    await user.click(screen.getByRole('tab', { name: /Tiếp tục khám lần đầu/i }));
    await user.click(screen.getByRole('button', { name: /Xếp lại lượt khám/i }));

    expect(await screen.findByText(/Chưa có phòng khám nào đang hoạt động/i)).toBeInTheDocument();
  });

  it('chọn bác sĩ khác -> gửi replacementDoctorId trong body', async () => {
    const user = userEvent.setup();
    mockGetWithDoctors();
    const postSpy = vi.spyOn(apiClient, 'post').mockResolvedValue({
      data: {
        queueEntryId: 556,
        ticketNo: 'P.103-001',
        status: 'WAITING',
        idempotentReplay: false,
      },
    });

    renderWithProviders(
      <ReceptionVisitResumeModal open initialVisitCode={visitCode} onClose={vi.fn()} />,
    );

    await screen.findByText(visitCode);
    await user.click(screen.getByRole('tab', { name: /Tiếp tục khám lần đầu/i }));

    const select = await screen.findByLabelText(/Bác sĩ khám \(mặc định giữ nguyên/i);
    await waitFor(() => {
      expect(screen.getByRole('option', { name: /BS\.CKI Trần Thu Hà/i })).toBeInTheDocument();
    });
    await user.selectOptions(select, '22');
    await user.click(screen.getByRole('button', { name: /Xếp lại lượt khám/i }));

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith(
        `/visits/${visitCode}/queue-enrollments`,
        expect.objectContaining({ target: 'EXAMINATION', replacementDoctorId: 22 }),
      );
    });
  });

  it('giữ nguyên bác sĩ phụ trách -> KHÔNG gửi replacementDoctorId', async () => {
    const user = userEvent.setup();
    mockGetWithDoctors();
    const postSpy = vi.spyOn(apiClient, 'post').mockResolvedValue({
      data: {
        queueEntryId: 557,
        ticketNo: 'P.101-008',
        status: 'WAITING',
        idempotentReplay: false,
      },
    });

    renderWithProviders(
      <ReceptionVisitResumeModal open initialVisitCode={visitCode} onClose={vi.fn()} />,
    );

    await screen.findByText(visitCode);
    await user.click(screen.getByRole('tab', { name: /Tiếp tục khám lần đầu/i }));
    await user.click(screen.getByRole('button', { name: /Xếp lại lượt khám/i }));

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith(
        `/visits/${visitCode}/queue-enrollments`,
        expect.objectContaining({ target: 'EXAMINATION', replacementDoctorId: null }),
      );
    });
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

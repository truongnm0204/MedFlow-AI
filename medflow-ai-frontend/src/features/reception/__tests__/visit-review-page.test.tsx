import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AxiosError, AxiosHeaders } from 'axios';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useAuthStore } from '@/features/auth/store/auth.store';

import * as visitReviewApi from '../api/visit-review.api';
import { VisitReviewPage } from '../pages/visit-review-page';
import type {
  PendingVisitReviewItemDto,
  PendingVisitReviewResponseDto,
} from '../types/visit-review.types';

const FULL_ITEM: PendingVisitReviewItemDto = {
  visitId: 123,
  visitCode: 'VIS-202612-0123',
  patientId: 10,
  patientCode: 'PAT-0010',
  patientName: 'Nguyễn Văn An',
  status: 'WAITING',
  statusLabel: 'Đang chờ khám',
  presenceState: 'PRESENT',
  checkedInAt: '2026-12-01T08:00:00',
  lastActivityAt: '2026-12-01T08:30:00',
  daysPending: 12,
  assignedDoctorName: 'BS. Trần B',
  examinationRoomName: 'Phòng 102',
  queueTicket: {
    queueEntryId: 9001,
    ticketNo: 'A012',
    queueNumber: 12,
    queueType: 'EXAMINATION',
    status: 'WAITING',
    queueDate: '2026-12-01',
    servicePointName: 'Quầy khám 1',
    roomCode: 'P102',
    roomName: 'Phòng 102',
  },
};

const NO_TICKET_ITEM: PendingVisitReviewItemDto = {
  ...FULL_ITEM,
  visitId: 124,
  visitCode: 'VIS-202612-0124',
  patientId: 11,
  patientCode: 'PAT-0011',
  patientName: 'Trần Thị Bình',
  status: 'IN_PROGRESS',
  statusLabel: null,
  lastActivityAt: null,
  daysPending: 8,
  assignedDoctorName: null,
  examinationRoomName: null,
  queueTicket: null,
};

const LIST_RESPONSE: PendingVisitReviewResponseDto = {
  items: [FULL_ITEM, NO_TICKET_ITEM],
  total: 2,
  page: 1,
  pageSize: 20,
  thresholdDays: 7,
  generatedAt: '2026-12-13T19:00:00',
};

function mockFetchTotal45() {
  vi.mocked(visitReviewApi.fetchPendingVisitReview).mockResolvedValue({
    ...LIST_RESPONSE,
    total: 45,
  });
}

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/reception/visit-review']}>
        <VisitReviewPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function axiosErrorWithStatus(status: number, code?: string): AxiosError {
  return new AxiosError('Request failed', undefined, undefined, undefined, {
    status,
    statusText: '',
    headers: {},
    config: { headers: new AxiosHeaders() },
    data: code ? { code, detail: 'server detail' } : { detail: 'server detail' },
  });
}

describe('VisitReviewPage (#1006)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useAuthStore.setState({
      isAuthenticated: true,
      accessToken: 'tok-reception',
      user: {
        id: 30,
        email: 'rec@medflow.test',
        fullName: 'Lễ tân Anh',
        roles: ['RECEPTION'],
        patientCode: null,
        staffCode: 'STF-030',
        permissions: [],
      },
    });
    vi.spyOn(visitReviewApi, 'fetchPendingVisitReview').mockResolvedValue(LIST_RESPONSE);
  });

  it('hien thi bang voi item day du va item queueTicket null', async () => {
    renderPage();

    expect(await screen.findByText('VIS-202612-0123')).toBeInTheDocument();
    expect(screen.getByText('Nguyễn Văn An')).toBeInTheDocument();
    expect(screen.getByText('PAT-0010')).toBeInTheDocument();
    expect(screen.getAllByText('Đang chờ khám').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Phòng 102').length).toBeGreaterThan(0);
    expect(screen.getByText('BS. Trần B')).toBeInTheDocument();
    expect(screen.getByText('12 ngày')).toBeInTheDocument();
    expect(screen.getByText('A012')).toBeInTheDocument();
    expect(screen.getAllByText(/01\/12\/2026/).length).toBeGreaterThan(0);

    // Item thứ hai: queueTicket null -> "—", statusLabel null -> fallback map
    expect(screen.getByText('VIS-202612-0124')).toBeInTheDocument();
    expect(screen.getByText('Trần Thị Bình')).toBeInTheDocument();
    expect(screen.getAllByText('Đang khám').length).toBeGreaterThan(0);

    // thresholdDays hiển thị trong header
    expect(screen.getByText('7')).toBeInTheDocument();

    // Read-only: không có nút đóng/xử lý
    expect(screen.queryByRole('button', { name: /đóng lượt|xử lý|close/i })).toBeNull();
  });

  it('chi hien thi dung allowlist trang thai cua BE', async () => {
    renderPage();

    await screen.findByText('VIS-202612-0123');
    const select = screen.getByLabelText(/trạng thái/i) as HTMLSelectElement;
    const values = Array.from(select.options)
      .map((option) => option.value)
      .filter(Boolean);

    expect(values).toEqual([
      'CHECKED_IN',
      'WAITING',
      'CALLED',
      'IN_PROGRESS',
      'IN_CONSULTATION',
      'AWAITING_DIAGNOSTIC',
      'AWAITING_RESULTS',
      'RETURN_CONSULTATION',
    ]);
  });

  it('gui page/pageSize mac dinh khi tai trang', async () => {
    renderPage();

    await screen.findByText('VIS-202612-0123');
    expect(visitReviewApi.fetchPendingVisitReview).toHaveBeenCalledWith({ page: 1, pageSize: 20 });
  });

  it('gui page=2 khi bam trang tiep', async () => {
    mockFetchTotal45();
    renderPage();

    await screen.findByText('VIS-202612-0123');
    fireEvent.click(screen.getAllByRole('button', { name: /trang tiếp/i })[0]);

    await waitFor(() => {
      expect(visitReviewApi.fetchPendingVisitReview).toHaveBeenCalledWith({
        page: 2,
        pageSize: 20,
      });
    });
  });

  it('reset ve trang 1 khi doi filter trang thai', async () => {
    mockFetchTotal45();
    renderPage();

    await screen.findByText('VIS-202612-0123');
    fireEvent.click(screen.getAllByRole('button', { name: /trang tiếp/i })[0]);
    await waitFor(() => {
      expect(visitReviewApi.fetchPendingVisitReview).toHaveBeenCalledWith({
        page: 2,
        pageSize: 20,
      });
    });

    fireEvent.change(screen.getByLabelText(/trạng thái/i), { target: { value: 'WAITING' } });

    await waitFor(() => {
      expect(visitReviewApi.fetchPendingVisitReview).toHaveBeenCalledWith({
        page: 1,
        pageSize: 20,
        status: 'WAITING',
      });
    });
  });

  it('hien thi message tieng Viet khi 403', async () => {
    vi.mocked(visitReviewApi.fetchPendingVisitReview).mockRejectedValue(axiosErrorWithStatus(403));
    renderPage();

    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(
      screen.getByText(/chưa được cấp quyền rà soát lượt khám tại cơ sở này/i),
    ).toBeInTheDocument();
  });

  it('uu tien error.response.data.code khi 400 filter sai', async () => {
    vi.mocked(visitReviewApi.fetchPendingVisitReview).mockRejectedValue(
      axiosErrorWithStatus(400, 'VISIT_REVIEW_INVALID_STATUS'),
    );
    renderPage();

    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.getByText(/Bộ lọc trạng thái không hợp lệ/i)).toBeInTheDocument();
  });
});

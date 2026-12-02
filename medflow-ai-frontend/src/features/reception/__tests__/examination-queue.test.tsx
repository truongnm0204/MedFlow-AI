import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AxiosError, type InternalAxiosRequestConfig } from 'axios';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AppRouter } from '@/app/router/app-router';
import { useAuthStore } from '@/features/auth/store/auth.store';
import { ACCESS_TOKEN_KEY } from '@/shared/lib/auth-storage';
import { apiClient } from '@/shared/lib/axios';
import { getHospitalTodayIso } from '@/shared/lib/hospital-date';

import { updateExaminationQueueStatus } from '../api/examination-queue.api';
import {
  applyQueueStatusUpdateToResponse,
  buildMockEarlyArrivalBackfillResponse,
  buildMockExaminationQueueResponse,
  buildMockUpdateExaminationQueueStatusResponse,
  getAllowedNextQueueStatuses,
} from '../data/examination-queue-mock';
import { ExaminationQueuePage } from '../pages/examination-queue-page';
import type {
  EarlyArrivalBackfillRequestPayload,
  ExaminationQueueResponseDto,
  UpdateExaminationQueueStatusPayload,
} from '../types/examination-queue.types';
import { recalculateServicePointServingOrder } from '../utils/early-arrival-backfill.utils';

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location-probe">{location.pathname + location.search}</div>;
}

function renderQueuePage() {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/reception/queue']}>
        <ExaminationQueuePage />
        <LocationProbe />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

/** Mô phỏng filter + servingOrder server cho mock, để FE không phải lọc lại mảng trang. */
function filterQueueResponse(
  response: ExaminationQueueResponseDto,
  params: Record<string, unknown>,
): ExaminationQueueResponseDto {
  const keyword = String(params.keyword ?? '')
    .trim()
    .toLowerCase();
  const activeOnly = params.activeOnly === true;
  const hasEntryFilter =
    Boolean(params.status) ||
    Boolean(params.priority) ||
    Boolean(params.queueType) ||
    Boolean(params.visitType) ||
    Boolean(keyword) ||
    activeOnly;

  const servicePoints = response.servicePoints
    .filter((sp) => !params.servicePointId || sp.servicePointId === params.servicePointId)
    .map((sp) => {
      const entries = sp.entries
        .filter((entry) => {
          if (activeOnly && !['WAITING', 'READY', 'CALLED', 'IN_PROGRESS'].includes(entry.status)) {
            return false;
          }
          if (params.status && entry.status !== params.status) return false;
          if (params.priority && entry.priority !== params.priority) return false;
          if (params.queueType && entry.queueType !== params.queueType) return false;
          if (params.visitType && entry.visitType !== params.visitType) return false;
          if (keyword) {
            const haystack = [
              entry.ticketNo,
              entry.patientName,
              entry.patientCode,
              entry.visitCode,
              entry.roomCode,
            ]
              .join(' ')
              .toLowerCase();
            if (!haystack.includes(keyword)) return false;
          }
          return true;
        })
        .map((entry, index) => ({ ...entry, servingOrder: index + 1 }));
      return { ...sp, entries };
    })
    .filter((sp) => sp.entries.length > 0 || !hasEntryFilter);

  return {
    ...response,
    servicePoints,
    total: servicePoints.reduce((acc, sp) => acc + sp.entries.length, 0),
  };
}

describe('ExaminationQueuePage (UC28 - Issue #87 & #89)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();

    let mockQueueState = buildMockExaminationQueueResponse();
    vi.spyOn(apiClient, 'get').mockImplementation(async (url, config) => {
      if (url === '/reception/examination-queue') {
        const params = (config as { params?: Record<string, unknown> } | undefined)?.params ?? {};
        return { data: filterQueueResponse(mockQueueState, params) };
      }
      if (url === '/reception/room-summary') {
        return {
          data: {
            queueDate: getHospitalTodayIso(),
            generatedAtUtc: '2026-11-04T01:50:00Z',
            totalRooms: 0,
            activeRooms: 0,
            suspendedRooms: 0,
            waitingCount: 0,
            inProgressCount: 0,
            completedCount: 0,
            rooms: [],
          },
        };
      }
      if (url === '/reception/walk-in/catalog') {
        return { data: { departments: [], symptomOptions: [] } };
      }
      const statusMatch = String(url).match(
        /^\/reception\/examination-queue\/entries\/([^/]+)\/status$/,
      );
      if (statusMatch) {
        const entryId = decodeURIComponent(statusMatch[1]!);
        const entry = mockQueueState.servicePoints
          .flatMap((sp) => sp.entries)
          .find((item) => item.id === entryId);
        return {
          data: {
            queueEntryId: Number(entryId.replace(/\D/g, '')) || 1,
            currentStatus: entry?.status ?? 'WAITING',
            stateVersion: 2,
            allowedTargetStatuses: entry ? [...getAllowedNextQueueStatuses(entry.status)] : [],
            statusHistory: [],
          },
        };
      }
      throw new Error(`Unexpected GET ${url}`);
    });

    vi.spyOn(apiClient, 'patch').mockImplementation(async (url, body) => {
      const entryStatusMatch = String(url).match(
        /^\/reception\/examination-queue\/entries\/([^/]+)\/status$/,
      );
      if (entryStatusMatch) {
        const entryId = decodeURIComponent(entryStatusMatch[1]!);
        const payload = body as UpdateExaminationQueueStatusPayload;
        const res = buildMockUpdateExaminationQueueStatusResponse(entryId, payload, mockQueueState);
        mockQueueState = applyQueueStatusUpdateToResponse(mockQueueState, res.entry);
        return {
          data: {
            queueEntryId: Number(entryId.replace(/\D/g, '')) || 1,
            visitCode: res.entry.visitCode,
            ticketNo: res.entry.ticketNo,
            patientName: res.entry.patientName,
            previousStatus: res.previousStatus,
            currentStatus: res.entry.status,
            presenceStatus: res.entry.presenceStatus,
            blockedReason: res.entry.blockedReason,
            reason: payload.reason ?? null,
          },
        };
      }
      const directStatusMatch = String(url).match(
        /^\/reception\/examination-queue\/([^/]+)\/status$/,
      );
      if (directStatusMatch) {
        const entryId = decodeURIComponent(directStatusMatch[1]!);
        const payload = body as UpdateExaminationQueueStatusPayload;
        const res = buildMockUpdateExaminationQueueStatusResponse(entryId, payload, mockQueueState);
        mockQueueState = applyQueueStatusUpdateToResponse(mockQueueState, res.entry);
        return { data: res };
      }
      throw new Error(`Unexpected PATCH ${url}`);
    });

    vi.spyOn(apiClient, 'post').mockImplementation(async (url, body) => {
      const backfillMatch = String(url).match(
        /^\/reception\/examination-queue\/entries\/([^/]+)\/early-arrival-backfill$/,
      );
      if (backfillMatch) {
        const entryId = decodeURIComponent(backfillMatch[1]!);
        const res = buildMockEarlyArrivalBackfillResponse(
          entryId,
          body as EarlyArrivalBackfillRequestPayload,
        );
        mockQueueState = {
          ...mockQueueState,
          servicePoints: mockQueueState.servicePoints.map((sp) =>
            sp.servicePointId === res.servicePointId
              ? {
                  ...sp,
                  entries: recalculateServicePointServingOrder(
                    sp.entries.map((e) => (e.id === entryId ? res.updatedEntry : e)),
                  ),
                }
              : sp,
          ),
        };
        return { data: res };
      }
      throw new Error(`Unexpected POST ${url}`);
    });

    useAuthStore.setState({
      user: {
        id: 5,
        email: 'letan@medflow.test',
        fullName: 'Lê Tân Tiếp Đón',
        roles: ['RECEPTION'],
        patientCode: null,
      },
      accessToken: 'tok-reception',
      refreshToken: 'rtok-reception',
      isAuthenticated: true,
    });
  });

  it('renders KPI stat cards, service point groups, current serving tickets, and 1-based serving order', async () => {
    renderQueuePage();
    expect(screen.getByText('Hàng đợi khám theo phòng & điểm dịch vụ')).toBeInTheDocument();

    // KPI stat cards (wait for async query resolution)
    await waitFor(() => {
      expect(screen.getByText('Tổng lượt trong hàng đợi')).toBeInTheDocument();
    });
    expect(screen.getByText('Đang chờ gọi khám')).toBeInTheDocument();
    expect(screen.getByText('Đang gọi & Đang khám')).toBeInTheDocument();
    expect(screen.getByText('Hoàn tất / Qua lượt')).toBeInTheDocument();

    // Service points & room headers
    expect(screen.getAllByText('P.102').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Phòng khám Nội tổng quát 1').length).toBeGreaterThan(0);
    expect(screen.getAllByText('P.103').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Phòng khám Tim mạch 1').length).toBeGreaterThan(0);
    expect(screen.getAllByText('P.104').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Phòng khám Tai Mũi Họng').length).toBeGreaterThan(0);

    // Current serving tickets & entries
    expect(screen.getAllByText('A012').length).toBeGreaterThan(0);
    expect(screen.getAllByText('B005').length).toBeGreaterThan(0);
    expect(screen.getByText('Nguyễn Văn An')).toBeInTheDocument();
    expect(screen.getByText('Trần Thị Bích')).toBeInTheDocument();
    expect(screen.getByText('Lê Minh Cường')).toBeInTheDocument();
    expect(screen.getByText('Hoàng Đức Em')).toBeInTheDocument();

    // 1-based serving order badges
    expect(screen.getAllByText('#1').length).toBe(3);
    expect(screen.getAllByText('#2').length).toBe(2);
    expect(screen.getAllByText('#3').length).toBe(2);
    expect(screen.getAllByText('#4').length).toBe(1);
  });

  it('dieu huong toi lo trinh luot kham tu the hang doi le tan', async () => {
    renderQueuePage();

    const journeyButtons = await screen.findAllByRole('button', {
      name: /Xem lộ trình lượt khám của/i,
    });
    fireEvent.click(journeyButtons[0]);

    expect(screen.getByTestId('location-probe')).toHaveTextContent(
      /^\/reception\/visits\/.+\/timeline$/,
    );
  });

  it('filters queue entries by service point, status, priority, visitType, and keyword and resets filters from empty state', async () => {
    renderQueuePage();

    await waitFor(() => {
      expect(screen.getByText('Nguyễn Văn An')).toBeInTheDocument();
    });

    // 1. Filter by service point P.103
    fireEvent.click(screen.getByRole('tab', { name: /P\.103 • Tim mạch 1/i }));
    await waitFor(() => {
      expect(screen.getByText('Lê Minh Cường')).toBeInTheDocument();
      expect(screen.queryByText('Nguyễn Văn An')).not.toBeInTheDocument();
    });

    // 2. Filter by status SKIPPED within P.103
    fireEvent.click(screen.getByRole('tab', { name: /Qua lượt/i }));
    await waitFor(() => {
      expect(screen.getByText('Ngô Minh Tuấn')).toBeInTheDocument();
      expect(screen.getByText('Gọi 3 lần chưa có mặt tại cửa phòng khám')).toBeInTheDocument();
      expect(screen.queryByText('Lê Minh Cường')).not.toBeInTheDocument();
    });

    // Reset back to ALL rooms & ALL statuses
    fireEvent.click(screen.getByRole('button', { name: /Đặt lại bộ lọc/i }));
    await waitFor(() => {
      expect(screen.getByText('Nguyễn Văn An')).toBeInTheDocument();
    });

    // 3. Filter by priority ELDERLY and visitType WALK_IN
    fireEvent.change(screen.getByLabelText('Lọc theo độ ưu tiên'), {
      target: { value: 'ELDERLY' },
    });
    fireEvent.change(screen.getByLabelText('Lọc theo phân loại khám'), {
      target: { value: 'WALK_IN' },
    });
    await waitFor(() => {
      expect(screen.getByText('Hoàng Đức Em')).toBeInTheDocument();
      expect(screen.queryByText('Nguyễn Văn An')).not.toBeInTheDocument();
      expect(screen.queryByText('Trần Thị Bích')).not.toBeInTheDocument();
    });
    // 4. Filter by keyword with no matches -> empty state -> reset
    const searchInput = screen.getByLabelText('Tìm kiếm trong hàng đợi khám');
    fireEvent.change(searchInput, { target: { value: 'KHONG_CO_BENH_NHAN_999' } });

    expect(
      await screen.findByText('Không có lượt khám nào trong hàng đợi khớp với bộ lọc'),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Xóa bộ lọc' }));
    await waitFor(() => {
      expect(screen.getByText('Nguyễn Văn An')).toBeInTheDocument();
    });
  });

  it('validates filter form inputs with Zod and displays inline error message for invalid keyword', async () => {
    renderQueuePage();

    await waitFor(() => {
      expect(screen.getByText('Nguyễn Văn An')).toBeInTheDocument();
    });

    const searchInput = screen.getByLabelText('Tìm kiếm trong hàng đợi khám');

    // Invalid keyword with angle brackets
    fireEvent.change(searchInput, { target: { value: '<script>alert(1)</script>' } });
    expect(screen.getByText('Từ khóa tìm kiếm chứa ký tự không hợp lệ.')).toBeInTheDocument();

    // Invalid keyword exceeding 100 chars
    fireEvent.change(searchInput, { target: { value: 'A'.repeat(101) } });
    expect(screen.getByText('Từ khóa tìm kiếm không được vượt quá 100 ký tự.')).toBeInTheDocument();

    // Valid keyword clears validation error
    fireEvent.change(searchInput, { target: { value: 'Hoàng Đức Em' } });
    expect(
      screen.queryByText('Từ khóa tìm kiếm không được vượt quá 100 ký tự.'),
    ).not.toBeInTheDocument();
    expect(screen.getByText('Hoàng Đức Em')).toBeInTheDocument();
  });

  it('enforces RBAC route guard on /reception/queue and hides management actions when QUEUE_MANAGE permission is absent', async () => {
    // 1. Unauthenticated user -> redirects to /login?returnUrl=%2Freception%2Fqueue
    useAuthStore.setState({
      user: null,
      accessToken: null,
      refreshToken: null,
      isAuthenticated: false,
    });

    const qc1 = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { unmount: unmount1 } = render(
      <QueryClientProvider client={qc1}>
        <MemoryRouter initialEntries={['/reception/queue']}>
          <AppRouter />
          <LocationProbe />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(screen.getByTestId('location-probe')).toHaveTextContent(
      '/login?returnUrl=%2Freception%2Fqueue',
    );
    unmount1();

    // 2. Unauthorized role (DOCTOR) -> redirected away from /reception/queue
    useAuthStore.setState({
      user: {
        id: 12,
        email: 'doctor@medflow.test',
        fullName: 'BS. Hùng',
        roles: ['DOCTOR'],
        patientCode: null,
      },
      accessToken: 'tok-doc',
      refreshToken: 'rtok-doc',
      isAuthenticated: true,
    });

    const qc2 = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { unmount: unmount2 } = render(
      <QueryClientProvider client={qc2}>
        <MemoryRouter initialEntries={['/reception/queue']}>
          <AppRouter />
          <LocationProbe />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(screen.getByTestId('location-probe')).toHaveTextContent('/doctor');
    unmount2();

    // 3. User without QUEUE_MANAGE permission -> hides "Thao tác" column & "Xem hồ sơ" buttons
    useAuthStore.setState({
      user: {
        id: 99,
        email: 'auditor@medflow.test',
        fullName: 'Kiểm Toán Viên',
        roles: ['SECURITY_AUDITOR'],
        patientCode: null,
      },
      accessToken: 'tok-auditor',
      refreshToken: 'rtok-auditor',
      isAuthenticated: true,
    });
    renderQueuePage();

    await waitFor(() => {
      expect(screen.getByText('Nguyễn Văn An')).toBeInTheDocument();
      expect(screen.getByText('Chế độ chỉ xem')).toBeInTheDocument();
    });
    expect(screen.queryByText('Thao tác')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Xem hồ sơ' })).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /Xử lý đến sớm \/ Backfill/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /Cập nhật trạng thái hàng đợi cho/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /Gọi bệnh nhân tiếp theo tại/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /Tạo lượt khám lại đọc kết quả CLS cho/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /Kích hoạt lượt khám lại đọc kết quả CLS cho/i }),
    ).not.toBeInTheDocument();
  });

  it('calls GET /reception/examination-queue when token is present and handles HTTP 500 error + retry', async () => {
    window.localStorage.setItem(ACCESS_TOKEN_KEY, 'jwt-reception-token');

    const serverError = new AxiosError(
      'Request failed with status code 500',
      'ERR_BAD_RESPONSE',
      undefined,
      undefined,
      {
        status: 500,
        statusText: 'Internal Server Error',
        headers: {},
        config: { headers: {} } as InternalAxiosRequestConfig,
        data: { message: 'Lỗi máy chủ hàng đợi khám (HTTP 500)' },
      },
    );

    const mockApiResponse = buildMockExaminationQueueResponse();
    let queueCallCount = 0;
    const getSpy = vi.spyOn(apiClient, 'get').mockImplementation(async (url) => {
      if (url === '/reception/room-summary') {
        return {
          data: {
            queueDate: getHospitalTodayIso(),
            generatedAtUtc: '2026-11-04T01:50:00Z',
            totalRooms: 0,
            activeRooms: 0,
            suspendedRooms: 0,
            waitingCount: 0,
            inProgressCount: 0,
            completedCount: 0,
            rooms: [],
          },
        } as never;
      }
      if (url === '/reception/walk-in/catalog') {
        return { data: { departments: [], symptomOptions: [] } } as never;
      }
      if (url === '/reception/examination-queue') {
        queueCallCount += 1;
        if (queueCallCount === 1) throw serverError;
        return {
          data: {
            ...mockApiResponse,
            facilityName: 'Bệnh viện MedFlow Cơ sở API Live',
          },
        };
      }
      throw new Error(`Unexpected GET ${url}`);
    });

    renderQueuePage();

    await waitFor(() => {
      expect(screen.getByText('Lỗi máy chủ hàng đợi khám (HTTP 500)')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Thử lại' }));

    await waitFor(() => {
      expect(screen.getByText(/Bệnh viện MedFlow Cơ sở API Live/i)).toBeInTheDocument();
    });
    expect(getSpy).toHaveBeenCalledWith('/reception/examination-queue', {
      params: { date: getHospitalTodayIso(), page: 1, pageSize: 20 },
    });
  });

  it('renders arrival-class and Safe Backfill badges, filters by arrivalClass, and applies Early Arrival / Safe Backfill workflow', async () => {
    renderQueuePage();

    await waitFor(() => {
      expect(screen.getByText('Phạm Thu Dung')).toBeInTheDocument();
    });

    // Arrival class & Safe Backfill badges on the queue table
    expect(screen.getAllByText('Đúng giờ').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Đến sớm').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Đến muộn').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Vãng lai').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Safe Backfill').length).toBeGreaterThan(0);

    // Filter by arrivalClass = EARLY
    fireEvent.change(screen.getByLabelText('Lọc theo phân loại đến'), {
      target: { value: 'EARLY' },
    });
    expect(screen.getByText('Phạm Thu Dung')).toBeInTheDocument();
    expect(screen.queryByText('Nguyễn Văn An')).not.toBeInTheDocument();
    expect(screen.queryByText('Vũ Thị Phương')).not.toBeInTheDocument();

    // Open EarlyArrivalBackfillModal for Phạm Thu Dung (A015)
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Xử lý đến sớm hoặc Safe Backfill cho Phạm Thu Dung',
      }),
    );

    expect(screen.getByText('Xử lý bệnh nhân đến sớm & Safe Backfill')).toBeInTheDocument();

    // Select preset reason and submit Safe Backfill
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Tận dụng khoảng trống giữa các ca hẹn để Safe Backfill',
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận điều phối' }));

    await waitFor(() => {
      expect(
        screen.getByText(
          /Đã áp dụng Safe Backfill cho phiếu A015 \(Phạm Thu Dung\) tại P\.102 — Thứ tự phục vụ: #3, giữ nguyên số phiếu #15\./i,
        ),
      ).toBeInTheDocument();
    });
    expect(
      screen.getByText('Tận dụng khoảng trống giữa các ca hẹn để Safe Backfill'),
    ).toBeInTheDocument();
  });

  it('opens UpdateQueueStatusModal with valid transitions, transitions CALLED -> IN_PROGRESS and SKIPPED -> WAITING, and disables COMPLETED entries', async () => {
    renderQueuePage();

    await waitFor(() => {
      expect(screen.getByText('Trần Thị Bích')).toBeInTheDocument();
    });

    // COMPLETED entry (Đặng Quốc Bảo - A011) has disabled update button
    const completedBtn = screen.getByRole('button', {
      name: 'Cập nhật trạng thái hàng đợi cho Đặng Quốc Bảo',
    });
    expect(completedBtn).toBeDisabled();

    // Open modal for Trần Thị Bích (A013 - currently CALLED)
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Cập nhật trạng thái hàng đợi cho Trần Thị Bích',
      }),
    );

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('Cập nhật trạng thái hàng đợi khám')).toBeInTheDocument();

    // Only valid next transitions for CALLED: IN_PROGRESS, READY, WAITING, SKIPPED
    const radioGroup = within(dialog).getByRole('radiogroup', {
      name: 'Chọn trạng thái hàng đợi mới',
    });
    const radioButtons = within(radioGroup).getAllByRole('radio');
    expect(radioButtons).toHaveLength(4);
    expect(within(radioGroup).getByText('Đang khám')).toBeInTheDocument();
    expect(within(radioGroup).getByText('Sẵn sàng')).toBeInTheDocument();
    expect(within(radioGroup).getByText('Đang chờ')).toBeInTheDocument();
    expect(within(radioGroup).getByText('Qua lượt')).toBeInTheDocument();
    expect(within(radioGroup).queryByText('Hoàn tất')).not.toBeInTheDocument();

    // Submit default first valid transition (IN_PROGRESS - Đang khám)
    fireEvent.click(within(dialog).getByRole('button', { name: /Xác nhận cập nhật/i }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    expect(screen.getByRole('status')).toHaveTextContent(
      'Đã cập nhật trạng thái phiếu A013 (Trần Thị Bích) từ Đã gọi số sang Đang khám.',
    );

    // Now transition Ngô Minh Tuấn (B004 - currently SKIPPED) back to WAITING
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Cập nhật trạng thái hàng đợi cho Ngô Minh Tuấn',
      }),
    );

    const skippedDialog = screen.getByRole('dialog');
    fireEvent.change(within(skippedDialog).getByLabelText('Trạng thái hiện diện'), {
      target: { value: 'PRESENT' },
    });
    fireEvent.change(
      within(skippedDialog).getByLabelText(/Lý do hoặc ghi chú cập nhật trạng thái/i),
      { target: { value: '' } },
    );
    fireEvent.click(within(skippedDialog).getByRole('button', { name: /Xác nhận cập nhật/i }));

    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent(
        'Đã cập nhật trạng thái phiếu B004 (Ngô Minh Tuấn) từ Qua lượt sang Đang chờ.',
      );
    });
  });

  it('enforces client Zod validation when skipping without a reason or calling/starting when patient is not present', async () => {
    renderQueuePage();

    await waitFor(() => {
      expect(screen.getByText('Vũ Thị Phương')).toBeInTheDocument();
    });

    // Open modal for Vũ Thị Phương (B006 - currently WAITING)
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Cập nhật trạng thái hàng đợi cho Vũ Thị Phương',
      }),
    );

    const dialog = screen.getByRole('dialog');
    const radioGroup = within(dialog).getByRole('radiogroup', {
      name: 'Chọn trạng thái hàng đợi mới',
    });

    // 1. Select CALLED ("Đã gọi số") while changing presence to NOT_ARRIVED ("Chưa đến")
    fireEvent.click(within(radioGroup).getByRole('radio', { name: /Đã gọi số/i }));
    fireEvent.change(within(dialog).getByLabelText('Trạng thái hiện diện'), {
      target: { value: 'NOT_ARRIVED' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: /Xác nhận cập nhật/i }));

    expect(
      within(dialog).getByText(
        'Chỉ có thể gọi số hoặc bắt đầu khám khi bệnh nhân đang có mặt (Có mặt).',
      ),
    ).toBeInTheDocument();

    // 2. Select SKIPPED ("Qua lượt") with empty reason -> validation error
    fireEvent.click(within(radioGroup).getByRole('radio', { name: /Qua lượt/i }));
    fireEvent.click(within(dialog).getByRole('button', { name: /Xác nhận cập nhật/i }));

    expect(within(dialog).getByText(/Vui lòng nhập lý do qua lượt/i)).toBeInTheDocument();

    // 3. Click quick-fill reason chip and submit -> succeeds
    fireEvent.click(
      within(dialog).getByRole('button', {
        name: 'Gọi 3 lần chưa có mặt tại cửa phòng khám',
      }),
    );
    fireEvent.click(within(dialog).getByRole('button', { name: /Xác nhận cập nhật/i }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    expect(screen.getByRole('status')).toHaveTextContent(
      'Đã cập nhật trạng thái phiếu B006 (Vũ Thị Phương) từ Đang chờ sang Qua lượt.',
    );
  });

  it('calls PATCH status endpoint when token is present and surfaces HTTP 409 Conflict in modal alert', async () => {
    window.localStorage.setItem(ACCESS_TOKEN_KEY, 'jwt-reception-token');

    const mockQueue = buildMockExaminationQueueResponse();
    vi.spyOn(apiClient, 'get').mockResolvedValue({ data: mockQueue });

    const conflictError = new AxiosError(
      'Request failed with status code 409',
      'ERR_BAD_REQUEST',
      undefined,
      undefined,
      {
        status: 409,
        statusText: 'Conflict',
        headers: {},
        config: { headers: {} } as InternalAxiosRequestConfig,
        data: { message: 'Bệnh nhân đã được bác sĩ khác gọi khám (HTTP 409)' },
      },
    );

    const mockPatchSuccess = buildMockUpdateExaminationQueueStatusResponse(
      'q-002',
      {
        targetStatus: 'IN_PROGRESS',
        presenceStatus: 'PRESENT',
        reason: null,
      },
      mockQueue,
    );

    const patchSpy = vi
      .spyOn(apiClient, 'patch')
      .mockRejectedValueOnce(conflictError)
      .mockResolvedValueOnce({
        data: {
          queueEntryId: 2,
          visitCode: 'VIS-2026-0102',
          ticketNo: 'A013',
          patientName: 'Trần Thị Bích',
          previousStatus: 'CALLED',
          currentStatus: 'IN_PROGRESS',
          presenceStatus: 'PRESENT',
          blockedReason: null,
          reason: null,
        },
      })
      .mockResolvedValueOnce({ data: mockPatchSuccess });

    renderQueuePage();

    await waitFor(() => {
      expect(screen.getByText('Trần Thị Bích')).toBeInTheDocument();
    });

    fireEvent.click(
      screen.getByRole('button', {
        name: 'Cập nhật trạng thái hàng đợi cho Trần Thị Bích',
      }),
    );

    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: /Xác nhận cập nhật/i }));

    // First attempt -> HTTP 409 Conflict surfaced in modal alert
    await waitFor(() => {
      expect(within(dialog).getByRole('alert')).toHaveTextContent(
        'Bệnh nhân đã được bác sĩ khác gọi khám (HTTP 409)',
      );
    });
    expect(patchSpy).toHaveBeenCalledWith(
      '/reception/examination-queue/entries/q-002/status',
      expect.objectContaining({
        targetStatus: 'IN_PROGRESS',
        presenceStatus: 'PRESENT',
      }),
    );

    // Second attempt -> resolves and closes modal
    fireEvent.click(within(dialog).getByRole('button', { name: /Xác nhận cập nhật/i }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    expect(screen.getByRole('status')).toHaveTextContent(
      'Đã cập nhật trạng thái phiếu A013 (Trần Thị Bích) từ Đã gọi số sang Đang khám.',
    );

    // Direct API helper contract check
    await updateExaminationQueueStatus('q-002', {
      targetStatus: 'IN_PROGRESS',
      presenceStatus: 'PRESENT',
      reason: null,
    });
    expect(patchSpy).toHaveBeenCalledWith('/reception/examination-queue/entries/q-002/status', {
      targetStatus: 'IN_PROGRESS',
      presenceStatus: 'PRESENT',
      reason: null,
    });
  });

  it('disables Update Status action for COMPLETED entries and recalculates KPI & room counters when completing an IN_PROGRESS entry', async () => {
    renderQueuePage();

    await waitFor(() => {
      expect(screen.getByText('Đặng Quốc Bảo')).toBeInTheDocument();
    });

    // COMPLETED entry (Đặng Quốc Bảo - A011) must have disabled "Cập nhật TT" button
    const completedBtn = screen.getByRole('button', {
      name: 'Cập nhật trạng thái hàng đợi cho Đặng Quốc Bảo',
    });
    expect(completedBtn).toBeDisabled();

    // Complete IN_PROGRESS entry (Nguyễn Văn An - A012) -> only COMPLETED transition is available
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Cập nhật trạng thái hàng đợi cho Nguyễn Văn An',
      }),
    );

    const dialog = screen.getByRole('dialog');
    const radioGroup = within(dialog).getByRole('radiogroup', {
      name: 'Chọn trạng thái hàng đợi mới',
    });
    const radios = within(radioGroup).getAllByRole('radio');
    expect(radios).toHaveLength(1);
    expect(within(radioGroup).getByText('Hoàn tất')).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: /Xác nhận cập nhật/i }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    expect(screen.getByRole('status')).toHaveTextContent(
      'Đã cập nhật trạng thái phiếu A012 (Nguyễn Văn An) từ Đang khám sang Hoàn tất.',
    );

    // Now Nguyễn Văn An's update button should also be disabled
    expect(
      screen.getByRole('button', {
        name: 'Cập nhật trạng thái hàng đợi cho Nguyễn Văn An',
      }),
    ).toBeDisabled();
  });

  it('displays RETURN_CONSULTATION badge, filters by queueType, and disables Apply Priority for IN_PROGRESS entries in mock mode', async () => {
    renderQueuePage();

    await waitFor(() => {
      expect(screen.getByText('Lê Minh Cường')).toBeInTheDocument();
    });

    const cuongRow = screen.getByText('Lê Minh Cường').closest('tr');
    expect(cuongRow).not.toBeNull();
    expect(within(cuongRow!).getByText('Đọc KQ CLS')).toBeInTheDocument();

    const applyPriorityBtn = screen.getByRole('button', {
      name: 'Áp dụng ưu tiên khám ngoại trú cho Lê Minh Cường',
    });
    expect(applyPriorityBtn).toBeDisabled();

    fireEvent.change(screen.getByLabelText('Lọc theo loại lượt khám'), {
      target: { value: 'RETURN_CONSULTATION' },
    });

    await waitFor(() => {
      expect(screen.getByText('Lê Minh Cường')).toBeInTheDocument();
      expect(screen.queryByText('Nguyễn Văn An')).not.toBeInTheDocument();
      expect(screen.queryByText('Vũ Thị Phương')).not.toBeInTheDocument();
    });
  });

  it('applies clinical priority via live API and refetches examination queue with backend servingOrder', async () => {
    window.localStorage.setItem(ACCESS_TOKEN_KEY, 'jwt-reception-token');

    const initialList = buildMockExaminationQueueResponse();
    const refetchedList = buildMockExaminationQueueResponse();
    const room103 = refetchedList.servicePoints.find((sp) => sp.servicePointId === 'sp-room-103')!;
    room103.entries = room103.entries.map((entry) =>
      entry.id === 'q-006'
        ? { ...entry, priority: 'ELDERLY', servingOrder: 1 }
        : entry.id === 'q-003'
          ? { ...entry, servingOrder: 2 }
          : entry,
    );

    let listCallCount = 0;
    const getSpy = vi.spyOn(apiClient, 'get').mockImplementation(async (url: string) => {
      if (url === '/reception/examination-queue') {
        listCallCount += 1;
        return { data: listCallCount === 1 ? initialList : refetchedList };
      }
      if (url === '/reception/examination-queue/entries/q-006/status') {
        return {
          data: {
            queueEntryId: 6,
            currentStatus: 'WAITING',
            stateVersion: 2,
            allowedTargetStatuses: ['READY', 'CALLED', 'SKIPPED'],
            statusHistory: [],
          },
        };
      }
      throw new Error(`Unexpected GET ${url}`);
    });

    const patchSpy = vi.spyOn(apiClient, 'patch').mockResolvedValueOnce({
      data: {
        queueEntryId: 6,
        visitId: 106,
        visitCode: 'VIS-2026-0106',
        ticketNo: 'B006',
        queueNumber: 6,
        queueType: 'EXAMINATION',
        currentStatus: 'WAITING',
        previousPriority: 'NORMAL',
        priority: 'ELDERLY',
        verificationRequired: true,
        verificationConfirmed: true,
        reason: 'Đã kiểm tra CCCD, bệnh nhân sinh năm 1945',
        previousStateVersion: 2,
        stateVersion: 3,
        updatedByUserId: 5,
        updatedByStaffCode: 'STF-005',
        updatedByName: 'Lê Tân Tiếp Đón',
        updatedAtUtc: '2026-11-04T02:00:00Z',
      },
    });

    renderQueuePage();

    await waitFor(() => {
      expect(screen.getByText('Vũ Thị Phương')).toBeInTheDocument();
    });

    fireEvent.click(
      screen.getByRole('button', {
        name: 'Áp dụng ưu tiên khám ngoại trú cho Vũ Thị Phương',
      }),
    );

    const dialog = screen.getByRole('dialog');
    await waitFor(() => {
      expect(
        within(dialog).getByRole('button', { name: 'Xác nhận áp dụng ưu tiên' }),
      ).not.toBeDisabled();
    });

    fireEvent.click(within(dialog).getByRole('button', { name: 'Người cao tuổi' }));
    fireEvent.change(within(dialog).getByLabelText('Lý do xác minh đối tượng ưu tiên (bắt buộc)'), {
      target: { value: 'Đã kiểm tra CCCD, bệnh nhân sinh năm 1945' },
    });
    fireEvent.click(
      within(dialog).getByLabelText(/Tôi đã kiểm tra giấy tờ chứng minh đối tượng ưu tiên/i),
    );
    fireEvent.click(within(dialog).getByRole('button', { name: 'Xác nhận áp dụng ưu tiên' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    expect(patchSpy).toHaveBeenCalledWith('/reception/examination-queue/entries/q-006/priority', {
      priority: 'ELDERLY',
      reason: 'Đã kiểm tra CCCD, bệnh nhân sinh năm 1945',
      verificationConfirmed: true,
      expectedStateVersion: 2,
    });

    await waitFor(() => {
      expect(listCallCount).toBe(2);
    });
    expect(getSpy).toHaveBeenCalledWith('/reception/examination-queue', {
      params: { date: getHospitalTodayIso(), page: 1, pageSize: 20 },
    });

    expect(screen.getByRole('status')).toHaveTextContent(
      /Đã áp dụng mức ưu tiên Người cao tuổi cho phiếu B006/i,
    );

    const phuongRow = screen.getByText('Vũ Thị Phương').closest('tr');
    expect(phuongRow).not.toBeNull();
    expect(within(phuongRow!).getByText('Người cao tuổi')).toBeInTheDocument();
  });

  it('displays LATE appointment-protection loss badge and executes Missed Turn (CALLED -> SKIPPED) & Restore Turn (SKIPPED -> READY) via live API (Issue #97)', async () => {
    window.localStorage.setItem(ACCESS_TOKEN_KEY, 'jwt-reception-token');

    const initialList = buildMockExaminationQueueResponse();
    const afterMissedList = buildMockExaminationQueueResponse();
    const room102AfterMissed = afterMissedList.servicePoints.find(
      (sp) => sp.servicePointId === 'sp-room-102',
    )!;
    room102AfterMissed.entries = room102AfterMissed.entries.map((entry) =>
      entry.id === 'q-002'
        ? {
            ...entry,
            status: 'SKIPPED',
            presenceStatus: 'LEFT',
            servingOrder: 4,
            blockedReason: 'Gọi 3 lần chưa có mặt tại cửa phòng khám',
          }
        : entry,
    );

    const afterRestoreList = buildMockExaminationQueueResponse();
    const room103AfterRestore = afterRestoreList.servicePoints.find(
      (sp) => sp.servicePointId === 'sp-room-103',
    )!;
    room103AfterRestore.entries = room103AfterRestore.entries.map((entry) =>
      entry.id === 'q-008'
        ? {
            ...entry,
            status: 'READY',
            presenceStatus: 'PRESENT',
            arrivalClass: 'LATE',
            isAppointmentProtected: false,
            servingOrder: 2,
            blockedReason: null,
          }
        : entry.id === 'q-006'
          ? { ...entry, servingOrder: 3 }
          : entry,
    );

    let listCallCount = 0;
    vi.spyOn(apiClient, 'get').mockImplementation(async (url: string) => {
      if (url === '/reception/examination-queue') {
        listCallCount += 1;
        if (listCallCount === 1) return { data: initialList };
        if (listCallCount === 2) return { data: afterMissedList };
        return { data: afterRestoreList };
      }
      if (url === '/reception/examination-queue/entries/q-002/status') {
        return {
          data: {
            queueEntryId: 2,
            currentStatus: 'CALLED',
            stateVersion: 2,
            allowedTargetStatuses: ['IN_PROGRESS', 'SKIPPED', 'WAITING'],
            statusHistory: [],
          },
        };
      }
      if (url === '/reception/examination-queue/entries/q-008/status') {
        return {
          data: {
            queueEntryId: 8,
            currentStatus: 'SKIPPED',
            stateVersion: 3,
            allowedTargetStatuses: ['READY', 'WAITING', 'CALLED'],
            statusHistory: [],
          },
        };
      }
      throw new Error(`Unexpected GET ${url}`);
    });

    const postSpy = vi
      .spyOn(apiClient, 'post')
      .mockResolvedValueOnce({
        data: {
          queueEntryId: 'q-002',
          ticketNo: 'A013',
          queueNumber: 13,
          visitCode: 'VIS-2026-0102',
          patientCode: 'BN-2024-0042',
          patientName: 'Trần Thị Bích',
          servicePointId: 'sp-room-102',
          action: 'MISSED_TURN',
          previousStatus: 'CALLED',
          currentStatus: 'SKIPPED',
          presenceStatus: 'LEFT',
          arrivalClass: 'ON_TIME_OR_GRACE',
          previousServingOrder: 2,
          servingOrder: 4,
          isAppointmentProtected: false,
          blockedReason: 'Gọi 3 lần chưa có mặt tại cửa phòng khám',
          reason: 'Gọi 3 lần chưa có mặt tại cửa phòng khám',
          notes: null,
          previousStateVersion: 2,
          stateVersion: 3,
          updatedAtUtc: '2026-11-04T02:10:00Z',
          updatedEntry: room102AfterMissed.entries.find((e) => e.id === 'q-002')!,
        },
      })
      .mockResolvedValueOnce({
        data: {
          queueEntryId: 'q-008',
          ticketNo: 'B004',
          queueNumber: 4,
          visitCode: 'VIS-2026-0099',
          patientCode: 'BN-2024-0055',
          patientName: 'Ngô Minh Tuấn',
          servicePointId: 'sp-room-103',
          action: 'RESTORE_TURN',
          previousStatus: 'SKIPPED',
          currentStatus: 'READY',
          presenceStatus: 'PRESENT',
          arrivalClass: 'LATE',
          previousServingOrder: 3,
          servingOrder: 2,
          isAppointmentProtected: false,
          blockedReason: null,
          reason: 'Bệnh nhân đã có mặt trở lại tại phòng khám, xác nhận sẵn sàng khám',
          notes: null,
          previousStateVersion: 3,
          stateVersion: 4,
          updatedAtUtc: '2026-11-04T02:15:00Z',
          updatedEntry: room103AfterRestore.entries.find((e) => e.id === 'q-008')!,
        },
      });

    renderQueuePage();

    await waitFor(() => {
      expect(screen.getByText('Ngô Minh Tuấn')).toBeInTheDocument();
    });

    // Scheduled LATE entry (Ngô Minh Tuấn - B004) shows "Đến muộn" and "Mất bảo vệ giờ hẹn"
    const tuanRow = screen.getByText('Ngô Minh Tuấn').closest('tr');
    expect(tuanRow).not.toBeNull();
    expect(within(tuanRow!).getByText('Đến muộn')).toBeInTheDocument();
    expect(within(tuanRow!).getByText(/Xếp theo giờ check-in \d{2}:\d{2}/)).toBeInTheDocument();
    expect(within(tuanRow!).getByText('Mất bảo vệ giờ hẹn')).toBeInTheDocument();
    expect(within(tuanRow!).getByText('Qua lượt')).toBeInTheDocument();

    // 1. Mark CALLED entry (Trần Thị Bích - A013) as Missed Turn (CALLED -> SKIPPED)
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Đánh dấu qua lượt khám cho Trần Thị Bích',
      }),
    );

    const missedDialog = screen.getByRole('dialog');
    await waitFor(() => {
      expect(
        within(missedDialog).getByRole('button', { name: 'Xác nhận đánh dấu qua lượt' }),
      ).not.toBeDisabled();
    });

    fireEvent.click(
      within(missedDialog).getByRole('button', {
        name: 'Gọi 3 lần chưa có mặt tại cửa phòng khám',
      }),
    );
    fireEvent.click(
      within(missedDialog).getByRole('button', { name: 'Xác nhận đánh dấu qua lượt' }),
    );

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    expect(postSpy).toHaveBeenCalledWith('/reception/examination-queue/entries/q-002/missed-turn', {
      servicePointId: 'sp-room-102',
      reason: 'Gọi 3 lần chưa có mặt tại cửa phòng khám',
      notes: null,
      expectedStateVersion: 2,
    });
    expect(screen.getByRole('status')).toHaveTextContent(
      /Đã đánh dấu Qua lượt cho phiếu A013 \(Trần Thị Bích\) — Thứ tự hiển thị: #4, giữ nguyên số phiếu #13\./i,
    );

    // 2. Restore SKIPPED entry (Ngô Minh Tuấn - B004) back to READY
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Khôi phục lượt khám cho Ngô Minh Tuấn',
      }),
    );

    const restoreDialog = screen.getByRole('dialog');
    await waitFor(() => {
      expect(
        within(restoreDialog).getByRole('button', { name: 'Xác nhận khôi phục lượt khám' }),
      ).not.toBeDisabled();
    });

    fireEvent.click(
      within(restoreDialog).getByRole('button', {
        name: 'Bệnh nhân đã có mặt trở lại tại phòng khám, xác nhận sẵn sàng khám',
      }),
    );
    fireEvent.click(
      within(restoreDialog).getByLabelText(/Tôi xác nhận bệnh nhân đã có mặt trực tiếp/i),
    );
    fireEvent.click(
      within(restoreDialog).getByRole('button', { name: 'Xác nhận khôi phục lượt khám' }),
    );

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    expect(postSpy).toHaveBeenCalledWith(
      '/reception/examination-queue/entries/q-008/restore-turn',
      {
        servicePointId: 'sp-room-103',
        confirmPresent: true,
        reason: 'Bệnh nhân đã có mặt trở lại tại phòng khám, xác nhận sẵn sàng khám',
        notes: null,
        expectedStateVersion: 3,
      },
    );
    expect(screen.getByRole('status')).toHaveTextContent(
      /Đã khôi phục lượt khám sang Sẵn sàng cho phiếu B004 \(Ngô Minh Tuấn\) — Phân loại: Đến muộn \(mất bảo vệ giờ hẹn cũ\), thứ tự phục vụ mới: #2, giữ nguyên số phiếu #4\./i,
    );
  });

  it('shows Cancel Queue Entry only for WAITING/READY/CALLED/SKIPPED entries (Issue #103)', async () => {
    renderQueuePage();

    await waitFor(() => {
      expect(screen.getByText('Vũ Thị Phương')).toBeInTheDocument();
    });

    for (const name of ['Trần Thị Bích', 'Phạm Thu Dung', 'Vũ Thị Phương', 'Ngô Minh Tuấn']) {
      expect(screen.getByRole('button', { name: `Hủy lượt khám cho ${name}` })).toBeInTheDocument();
    }
    for (const name of ['Nguyễn Văn An', 'Lê Minh Cường', 'Đặng Quốc Bảo']) {
      expect(
        screen.queryByRole('button', { name: `Hủy lượt khám cho ${name}` }),
      ).not.toBeInTheDocument();
    }
  });

  it('cancels a queue entry via live API and shows the backend-refetched queue without it (Issue #103)', async () => {
    window.localStorage.setItem(ACCESS_TOKEN_KEY, 'jwt-reception-token');

    const initialList = buildMockExaminationQueueResponse();
    const refetchedList = buildMockExaminationQueueResponse();
    const room103 = refetchedList.servicePoints.find((sp) => sp.servicePointId === 'sp-room-103')!;
    room103.entries = room103.entries
      .filter((entry) => entry.id !== 'q-006')
      .map((entry) => (entry.id === 'q-008' ? { ...entry, servingOrder: 2 } : entry));

    let listCallCount = 0;
    vi.spyOn(apiClient, 'get').mockImplementation(async (url: string) => {
      if (url === '/reception/examination-queue') {
        listCallCount += 1;
        return { data: listCallCount === 1 ? initialList : refetchedList };
      }
      if (url === '/reception/examination-queue/entries/q-006/status') {
        return {
          data: {
            queueEntryId: 6,
            currentStatus: 'WAITING',
            stateVersion: 4,
            allowedTargetStatuses: ['READY', 'CALLED', 'SKIPPED'],
            statusHistory: [],
          },
        };
      }
      throw new Error(`Unexpected GET ${url}`);
    });
    const postSpy = vi.spyOn(apiClient, 'post').mockResolvedValueOnce({
      data: {
        queueEntryId: 6,
        ticketNo: 'B006',
        queueNumber: 6,
        previousStatus: 'WAITING',
        currentStatus: 'CANCELLED',
        presenceStatus: 'LEFT',
        previousStateVersion: 4,
        stateVersion: 5,
        allowedTargetStatuses: [],
        statusHistory: [],
      },
    });

    renderQueuePage();

    await waitFor(() => {
      expect(screen.getByText('Vũ Thị Phương')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Hủy lượt khám cho Vũ Thị Phương' }));

    const dialog = screen.getByRole('dialog');
    await waitFor(() => {
      expect(within(dialog).getByRole('button', { name: 'Xác nhận hủy lượt' })).not.toBeDisabled();
    });
    fireEvent.change(within(dialog).getByLabelText('Lý do hủy lượt (bắt buộc)'), {
      target: { value: 'Bệnh nhân xin về, không tiếp tục khám' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Xác nhận hủy lượt' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    expect(postSpy).toHaveBeenCalledWith('/reception/examination-queue/entries/q-006/cancel', {
      reason: 'Bệnh nhân xin về, không tiếp tục khám',
      expectedStateVersion: 4,
      notes: null,
      disposition: 'PATIENT_ABANDONED',
    });

    await waitFor(() => {
      expect(screen.queryByText('Vũ Thị Phương')).not.toBeInTheDocument();
    });
    expect(listCallCount).toBe(2);
    expect(screen.getByRole('status')).toHaveTextContent(
      /Đã hủy lượt khám phiếu B006 \(Vũ Thị Phương\) tại P\.103 — giữ nguyên số phiếu #6/i,
    );

    const tuanRow = screen.getByText('Ngô Minh Tuấn').closest('tr');
    expect(tuanRow).not.toBeNull();
    expect(within(tuanRow!).getByText('#2')).toBeInTheDocument();
  });

  it('calls POST /queue/service-points/sp-room-104/call-next from Reception Queue, shows selection reason, and updates service point entries (Issue #93 / UC31)', async () => {
    renderQueuePage();

    await waitFor(() => {
      expect(screen.getByText('Hoàng Đức Em')).toBeInTheDocument();
    });

    const calledEntry = {
      id: 'q-005',
      queueNumber: 1,
      ticketNo: 'C001',
      servingOrder: 1,
      visitCode: 'VIS-2026-0105',
      patientName: 'Hoàng Đức Em',
      patientCode: 'BN-2024-0103',
      visitType: 'WALK_IN' as const,
      servicePointId: 'sp-room-104',
      roomCode: 'P.104',
      roomName: 'Phòng khám Tai Mũi Họng',
      departmentName: 'Khoa Tai Mũi Họng',
      doctorName: 'BS.CKI Đinh Long',
      status: 'CALLED' as const,
      priority: 'ELDERLY' as const,
      queueType: 'EXAMINATION' as const,
      presenceStatus: 'PRESENT' as const,
      arrivalClass: 'WALK_IN' as const,
      scheduledAt: null,
      checkedInAt: '08:40',
      calledAt: '08:42',
      startedAt: null,
      blockedReason: null,
      queueGroup: 'CALLED' as const,
      ineligibleReason: null,
    };

    const postSpy = vi.spyOn(apiClient, 'post').mockResolvedValueOnce({
      data: {
        servicePointId: 'sp-room-104',
        outcome: 'CALLED',
        message: 'Đã gọi bệnh nhân Hoàng Đức Em (phiếu C001) vào phòng P.104.',
        selectionReason: 'PRIORITY',
        calledEntry,
        previousStateVersion: 1,
        stateVersion: 2,
        updatedAtUtc: '2026-11-04T01:42:00Z',
        entries: [calledEntry],
      },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Gọi bệnh nhân tiếp theo tại P.104' }));

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith('/queue/service-points/sp-room-104/call-next', {});
    });

    const statusBanner = await screen.findByRole('status');
    expect(statusBanner).toHaveTextContent(
      'Đã gọi bệnh nhân Hoàng Đức Em (phiếu C001) vào phòng P.104.',
    );
    expect(statusBanner).toHaveTextContent('Lý do chọn: Ưu tiên');
    expect(statusBanner).toHaveTextContent('C001');

    const patientRow = screen
      .getAllByText('Hoàng Đức Em')
      .map((el) => el.closest('tr'))
      .find((row) => row !== null);
    expect(patientRow).toBeDefined();
    expect(within(patientRow!).getByText('Đã gọi số')).toBeInTheDocument();
  });

  it('handles HOLD_FOR_SLOT, NO_ELIGIBLE_PATIENT, and 409 Conflict responses on /reception/queue (Issue #93 / UC31)', async () => {
    renderQueuePage();

    await waitFor(() => {
      expect(screen.getByText('Hoàng Đức Em')).toBeInTheDocument();
    });

    const initialList = buildMockExaminationQueueResponse();
    const room104Entries = initialList.servicePoints.find(
      (sp) => sp.servicePointId === 'sp-room-104',
    )!.entries;

    const conflictError = new AxiosError('conflict', 'ERR_BAD_REQUEST', undefined, undefined, {
      status: 409,
      statusText: 'Conflict',
      headers: {},
      config: { headers: {} } as InternalAxiosRequestConfig,
      data: {
        detail:
          'Điểm dịch vụ P.102 đang có bệnh nhân đang khám (A012). Không thể gọi bệnh nhân tiếp theo.',
      },
    });

    vi.spyOn(apiClient, 'post')
      .mockResolvedValueOnce({
        data: {
          servicePointId: 'sp-room-104',
          outcome: 'HOLD_FOR_SLOT',
          message: 'Giữ khoảng trống bảo vệ lịch hẹn sắp tới tại phòng P.104.',
          selectionReason: null,
          calledEntry: null,
          previousStateVersion: null,
          stateVersion: null,
          updatedAtUtc: '2026-11-04T01:43:00Z',
          entries: room104Entries,
        },
      })
      .mockResolvedValueOnce({
        data: {
          servicePointId: 'sp-room-104',
          outcome: 'NO_ELIGIBLE_PATIENT',
          message: 'Chưa có bệnh nhân đủ điều kiện gọi tại phòng P.104.',
          selectionReason: null,
          calledEntry: null,
          previousStateVersion: null,
          stateVersion: null,
          updatedAtUtc: '2026-11-04T01:44:00Z',
          entries: room104Entries,
        },
      })
      .mockRejectedValueOnce(conflictError);

    fireEvent.click(screen.getByRole('button', { name: 'Gọi bệnh nhân tiếp theo tại P.104' }));

    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent(
        'Giữ khoảng trống bảo vệ lịch hẹn sắp tới tại phòng P.104.',
      );
    });

    fireEvent.click(screen.getByRole('button', { name: 'Gọi bệnh nhân tiếp theo tại P.104' }));

    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent(
        'Chưa có bệnh nhân đủ điều kiện gọi tại phòng P.104.',
      );
    });

    fireEvent.click(screen.getByRole('button', { name: 'Gọi bệnh nhân tiếp theo tại P.102' }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Điểm dịch vụ P.102 đang có bệnh nhân đang khám (A012). Không thể gọi bệnh nhân tiếp theo.',
      );
    });
  });

  it('creates a waiting RETURN_CONSULTATION entry and activates it to READY with Backend-computed servingOrder and CLS readiness badges (Issue #99 / UC28)', async () => {
    window.localStorage.setItem(ACCESS_TOKEN_KEY, 'jwt-reception-token');

    const initialQueue = buildMockExaminationQueueResponse();
    const room103Initial = initialQueue.servicePoints.find(
      (sp) => sp.servicePointId === 'sp-room-103',
    )!;
    const phuongInitial = room103Initial.entries.find((e) => e.id === 'q-006')!;

    const waitingReturnEntry = {
      ...phuongInitial,
      id: 'q-009',
      queueNumber: 7,
      ticketNo: 'B007',
      servingOrder: 3,
      status: 'WAITING' as const,
      queueType: 'RETURN_CONSULTATION' as const,
      presenceStatus: 'PRESENT' as const,
      isEligible: false,
      queueGroup: 'NOT_ELIGIBLE' as const,
      ineligibleReason: 'AWAITING_RESULTS' as const,
    };

    const readyReturnEntry = {
      ...waitingReturnEntry,
      servingOrder: 2,
      status: 'READY' as const,
      isEligible: true,
      queueGroup: 'ELIGIBLE' as const,
      ineligibleReason: null,
    };

    const queueAfterCreate = {
      ...initialQueue,
      servicePoints: initialQueue.servicePoints.map((sp) =>
        sp.servicePointId === 'sp-room-103'
          ? {
              ...sp,
              entries: [sp.entries[0]!, waitingReturnEntry, { ...sp.entries[2]!, servingOrder: 4 }],
            }
          : sp,
      ),
    };

    const queueAfterActivate = {
      ...initialQueue,
      servicePoints: initialQueue.servicePoints.map((sp) =>
        sp.servicePointId === 'sp-room-103'
          ? {
              ...sp,
              entries: [sp.entries[0]!, readyReturnEntry, { ...sp.entries[2]!, servingOrder: 3 }],
            }
          : sp,
      ),
    };

    let listCallCount = 0;
    vi.spyOn(apiClient, 'get').mockImplementation(async (url) => {
      if (url === '/reception/examination-queue') {
        listCallCount += 1;
        if (listCallCount === 1) return { data: initialQueue };
        if (listCallCount === 2) return { data: queueAfterCreate };
        return { data: queueAfterActivate };
      }
      if (url === '/reception/examination-queue/entries/q-006/status') {
        return {
          data: {
            queueEntryId: 6,
            currentStatus: 'WAITING',
            stateVersion: 2,
            allowedTargetStatuses: ['READY', 'CALLED'],
            statusHistory: [],
          },
        };
      }
      if (url === '/reception/examination-queue/entries/q-009/status') {
        return {
          data: {
            queueEntryId: 9,
            currentStatus: 'WAITING',
            stateVersion: 1,
            allowedTargetStatuses: ['READY', 'CALLED'],
            statusHistory: [],
          },
        };
      }
      throw new Error(`Unexpected GET ${url}`);
    });

    const postSpy = vi
      .spyOn(apiClient, 'post')
      .mockResolvedValueOnce({
        data: {
          queueEntryId: 'q-009',
          ticketNo: 'B007',
          queueNumber: 7,
          visitId: 106,
          visitCode: 'VIS-2026-0106',
          patientCode: 'BN-2024-0117',
          patientName: 'Vũ Thị Phương',
          servicePointId: 'sp-room-103',
          roomCode: 'P.103',
          roomName: 'Phòng khám Tim mạch 1',
          actionOutcome: 'CREATED',
          previousQueueEntryId: 'q-006',
          previousStatus: 'COMPLETED',
          currentStatus: 'WAITING',
          queueType: 'RETURN_CONSULTATION',
          priority: 'NORMAL',
          presenceStatus: 'PRESENT',
          arrivalClass: 'ON_TIME_OR_GRACE',
          finalResultRequired: true,
          allDiagnosticResultsReady: false,
          openDiagnosticCount: 1,
          isEligible: false,
          queueGroup: 'NOT_ELIGIBLE',
          ineligibleReason: 'AWAITING_RESULTS',
          canSafeBackfill: false,
          isAppointmentProtected: false,
          holdReason: null,
          previousServingOrder: 2,
          servingOrder: 3,
          reason: 'Đăng ký lượt quay lại phòng khám bác sĩ trong khi chờ trả kết quả cận lâm sàng',
          notes: null,
          previousStateVersion: 2,
          stateVersion: 1,
          updatedAtUtc: '2026-11-04T02:20:00Z',
          updatedEntry: waitingReturnEntry,
        },
      })
      .mockResolvedValueOnce({
        data: {
          queueEntryId: 'q-009',
          ticketNo: 'B007',
          queueNumber: 7,
          visitId: 106,
          visitCode: 'VIS-2026-0106',
          patientCode: 'BN-2024-0117',
          patientName: 'Vũ Thị Phương',
          servicePointId: 'sp-room-103',
          roomCode: 'P.103',
          roomName: 'Phòng khám Tim mạch 1',
          actionOutcome: 'ACTIVATED',
          previousQueueEntryId: 'q-009',
          previousStatus: 'WAITING',
          currentStatus: 'READY',
          queueType: 'RETURN_CONSULTATION',
          priority: 'NORMAL',
          presenceStatus: 'PRESENT',
          arrivalClass: 'ON_TIME_OR_GRACE',
          finalResultRequired: true,
          allDiagnosticResultsReady: true,
          openDiagnosticCount: 0,
          isEligible: true,
          queueGroup: 'ELIGIBLE',
          ineligibleReason: null,
          canSafeBackfill: false,
          isAppointmentProtected: false,
          holdReason: null,
          previousServingOrder: 3,
          servingOrder: 2,
          reason:
            'Đã có đầy đủ kết quả cận lâm sàng bắt buộc, bệnh nhân có mặt sẵn sàng đọc kết quả',
          notes: null,
          previousStateVersion: 1,
          stateVersion: 2,
          updatedAtUtc: '2026-11-04T02:25:00Z',
          updatedEntry: readyReturnEntry,
        },
      });

    renderQueuePage();

    await waitFor(() => {
      expect(screen.getByText('Lê Minh Cường')).toBeInTheDocument();
    });

    // Existing RETURN_CONSULTATION IN_PROGRESS entry (Lê Minh Cường) displays Đủ KQ CLS badge
    const cuongRow = screen.getByText('Lê Minh Cường').closest('tr');
    expect(cuongRow).not.toBeNull();
    expect(within(cuongRow!).getByText('Đọc KQ CLS')).toBeInTheDocument();
    expect(within(cuongRow!).getByText('Đủ KQ CLS')).toBeInTheDocument();

    // 1. Open CREATE_RETURN modal for Vũ Thị Phương (q-006)
    fireEvent.click(
      screen.getByRole('button', { name: 'Tạo lượt khám lại đọc kết quả CLS cho Vũ Thị Phương' }),
    );

    const submitCreateBtn = await screen.findByRole('button', {
      name: 'Xác nhận tiếp nhận lượt khám lại',
    });
    await waitFor(() => {
      expect(submitCreateBtn).not.toBeDisabled();
    });

    // Uncheck diagnosticResultsReady (awaiting CLS results), explicitly attest presence,
    // choose preset reason, submit. F-01: presence is never default-confirmed, so the
    // receptionist must tick the box for the payload to carry confirmPresent:true.
    fireEvent.click(
      screen.getByLabelText('Đã có đầy đủ kết quả cận lâm sàng bắt buộc (final_result_required)'),
    );
    fireEvent.click(
      screen.getByLabelText(
        'Tôi xác nhận bệnh nhân đã có mặt trực tiếp tại khu vực phòng khám (presenceStatus = PRESENT)',
      ),
    );
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Đăng ký lượt quay lại phòng khám bác sĩ trong khi chờ trả kết quả cận lâm sàng',
      }),
    );
    fireEvent.click(submitCreateBtn);

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith(
        '/reception/examination-queue/entries/q-006/return-to-doctor',
        {
          servicePointId: 'sp-room-103',
          confirmPresent: true,
          diagnosticResultsReady: false,
          reason: 'Đăng ký lượt quay lại phòng khám bác sĩ trong khi chờ trả kết quả cận lâm sàng',
          notes: null,
          expectedStateVersion: 2,
        },
      );
    });

    // 2. Verify refetched board shows B007 in WAITING with Chờ kết quả CLS badge
    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent(
        /Đã tạo lượt chờ đọc kết quả CLS ở trạng thái Đang chờ cho phiếu B007 \(Vũ Thị Phương\) tại P\.103/i,
      );
    });

    const phuongWaitingRow = screen.getByText('Vũ Thị Phương').closest('tr');
    expect(phuongWaitingRow).not.toBeNull();
    expect(within(phuongWaitingRow!).getByText('B007')).toBeInTheDocument();
    expect(within(phuongWaitingRow!).getByText('Đọc KQ CLS')).toBeInTheDocument();
    expect(within(phuongWaitingRow!).getByText('Chờ kết quả CLS')).toBeInTheDocument();

    // 3. Open ACTIVATE_RETURN modal for Vũ Thị Phương (q-009)
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Kích hoạt lượt khám lại đọc kết quả CLS cho Vũ Thị Phương',
      }),
    );

    const submitActivateBtn = await screen.findByRole('button', {
      name: 'Xác nhận kích hoạt lượt khám lại',
    });
    await waitFor(() => {
      expect(submitActivateBtn).not.toBeDisabled();
    });

    fireEvent.click(
      screen.getByLabelText('Đã có đầy đủ kết quả cận lâm sàng bắt buộc (final_result_required)'),
    );
    fireEvent.click(
      screen.getByLabelText(
        'Tôi xác nhận bệnh nhân đã có mặt trực tiếp tại khu vực phòng khám (presenceStatus = PRESENT)',
      ),
    );
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Đã có đầy đủ kết quả cận lâm sàng bắt buộc, bệnh nhân có mặt sẵn sàng đọc kết quả',
      }),
    );
    fireEvent.click(submitActivateBtn);

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith(
        '/reception/examination-queue/entries/q-009/return-to-doctor',
        {
          servicePointId: 'sp-room-103',
          confirmPresent: true,
          diagnosticResultsReady: true,
          reason:
            'Đã có đầy đủ kết quả cận lâm sàng bắt buộc, bệnh nhân có mặt sẵn sàng đọc kết quả',
          notes: null,
          expectedStateVersion: 1,
        },
      );
    });

    // 4. Verify refetched board shows B007 in READY with Đủ KQ CLS badge and #2 servingOrder
    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent(
        /Đã kích hoạt lượt đọc kết quả CLS sang Sẵn sàng cho phiếu B007 \(Vũ Thị Phương\) tại P\.103 — Đủ KQ CLS, thứ tự phục vụ mới: #2, giữ nguyên số phiếu #7/i,
      );
    });

    const phuongReadyRow = screen.getByText('Vũ Thị Phương').closest('tr');
    expect(phuongReadyRow).not.toBeNull();
    expect(within(phuongReadyRow!).getByText('#2')).toBeInTheDocument();
    expect(within(phuongReadyRow!).getByText('Sẵn sàng')).toBeInTheDocument();
    expect(within(phuongReadyRow!).getByText('Đủ KQ CLS')).toBeInTheDocument();
  });

  it('header hiển thị ô quét mã dùng chung', async () => {
    renderQueuePage();

    expect(await screen.findByLabelText('Quét mã')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Tra cứu mã' })).toBeInTheDocument();
  });
});

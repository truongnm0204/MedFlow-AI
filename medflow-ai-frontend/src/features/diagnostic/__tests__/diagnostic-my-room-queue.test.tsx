import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AxiosError } from 'axios';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AppRouter } from '@/app/router/app-router';
import { useAuthStore } from '@/features/auth/store/auth.store';
import { apiClient } from '@/shared/lib/axios';
import { getHospitalTodayIso } from '@/shared/lib/hospital-date';

import {
  resetDiagnosticQueueMockState,
  resolveMockDiagnosticQueueBoard,
  resolveMockDiagnosticQueueEntryDetail,
  updateMockDiagnosticQueueStatus,
} from '../data/diagnostic-queue-mock';
import { useMyDiagnosticAssignment } from '../hooks/use-my-diagnostic-assignment';
import { myRoomQueueBoardQueryKey } from '../hooks/use-my-room-queue-board';
import {
  buildMyRoomQueueActions,
  MY_ROOM_QUEUE_POINT_STORAGE_KEY,
  normalizeMyRoomQueuePagination,
} from '../lib/diagnostic-my-room-queue';
import type {
  MyDiagnosticAssignment,
  MyDiagnosticAssignmentItem,
} from '../types/diagnostic-room-scope.types';
import type { GetDiagnosticQueueParams } from '../types/diagnostic.types';
import { DiagnosticMyRoomQueuePage } from '../pages/diagnostic-my-room-queue-page';

vi.mock('../hooks/use-my-diagnostic-assignment', () => ({
  useMyDiagnosticAssignment: vi.fn(),
}));

const POINT_201: MyDiagnosticAssignmentItem = {
  assignmentId: 1,
  servicePointId: 201,
  servicePointCode: 'SP-201',
  servicePointName: 'Điểm lấy mẫu & Sinh hóa huyết học 01',
  roomId: 21,
  roomCode: 'P.XN-201',
  roomName: 'Phòng Xét nghiệm 201',
  roomLocation: 'Tầng 2 - Khu B',
  effectiveFrom: '2026-04-20',
  effectiveTo: '2026-12-31',
  isActive: true,
};

const POINT_204: MyDiagnosticAssignmentItem = {
  assignmentId: 2,
  servicePointId: 204,
  servicePointCode: 'SP-204',
  servicePointName: 'Buồng chụp X-quang & CT-Scanner 04',
  roomId: 24,
  roomCode: 'P.CDHA-204',
  roomName: 'Phòng Chẩn đoán hình ảnh 204',
  roomLocation: 'Tầng 1 - Khu C',
  effectiveFrom: '2026-04-20',
  effectiveTo: null,
  isActive: true,
};

const ASSIGNMENT: MyDiagnosticAssignment = {
  isAssigned: true,
  assignments: [POINT_201, POINT_204],
  defaultServicePointId: 201,
};

function setAssignment(overrides: Partial<MyDiagnosticAssignment> = {}) {
  vi.mocked(useMyDiagnosticAssignment).mockReturnValue({
    data: { ...ASSIGNMENT, ...overrides },
    isPending: false,
    isError: false,
    error: null,
    isSuccess: true,
    refetch: vi.fn(),
  } as never);
}

function mockBoardGet(totalOverride?: number) {
  return vi.spyOn(apiClient, 'get').mockImplementation(async (url, config) => {
    if (url === '/diagnostic/queue') {
      const board = resolveMockDiagnosticQueueBoard(
        config?.params as GetDiagnosticQueueParams | undefined,
      );
      return { data: totalOverride == null ? board : { ...board, total: totalOverride } };
    }
    const detailMatch = String(url).match(/^\/diagnostic\/queue\/([^/]+)$/);
    if (detailMatch) {
      return { data: resolveMockDiagnosticQueueEntryDetail(decodeURIComponent(detailMatch[1])) };
    }
    throw new Error(`Unexpected GET ${url}`);
  });
}

function mockQueuePost() {
  return vi.spyOn(apiClient, 'post').mockImplementation(async (url, body) => {
    const callMatch = String(url).match(/^\/diagnostic\/queue\/([^/]+)\/call$/);
    if (callMatch) {
      return {
        data: updateMockDiagnosticQueueStatus(decodeURIComponent(callMatch[1]), {
          ...(body as Record<string, unknown>),
          targetStatus: 'CALLED',
        }),
      };
    }
    throw new Error(`Unexpected POST ${url}`);
  });
}

function renderPage(existingQueryClient?: QueryClient) {
  const queryClient =
    existingQueryClient ??
    new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });

  return {
    queryClient,
    ...render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/diagnostic/my-room-queue']}>
          <DiagnosticMyRoomQueuePage />
        </MemoryRouter>
      </QueryClientProvider>,
    ),
  };
}

describe('DiagnosticMyRoomQueuePage — Hàng đợi phòng tôi', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    resetDiagnosticQueueMockState();
    setAssignment();

    useAuthStore.setState({
      user: {
        id: 304,
        email: 'diagnostic@medflow.vn',
        fullName: 'CN. Lê Hoàng Minh',
        staffCode: 'DIAG-009',
        roles: ['DIAGNOSTIC_STAFF'],
        permissions: ['DIAGNOSTIC_RESULT_READ', 'DIAGNOSTIC_RESULT_WRITE', 'QUEUE_MANAGE'],
        patientCode: null,
      },
      accessToken: 'tok-diag',
      refreshToken: 'rtok-diag',
      isAuthenticated: true,
    });
  });

  it('mặc định "Tất cả phòng của tôi", request không gửi servicePointId và hiện đủ điểm được phân công', async () => {
    const getSpy = mockBoardGet();
    renderPage();

    expect(screen.getByRole('heading', { name: 'Hàng đợi phòng tôi' })).toBeInTheDocument();
    expect(screen.getByLabelText('Chọn phòng hoặc điểm phục vụ')).toHaveValue('ALL');

    await screen.findByTestId('my-room-row-QE-00009041');

    expect(
      screen.getByRole('option', { name: /Tất cả phòng của tôi • 1 chờ/ }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('option', { name: /Điểm lấy mẫu & Sinh hóa huyết học 01/ }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('option', { name: /Buồng chụp X-quang & CT-Scanner 04/ }),
    ).toBeInTheDocument();

    const boardCalls = getSpy.mock.calls.filter(
      ([url, config]) =>
        url === '/diagnostic/queue' && (config?.params as GetDiagnosticQueueParams)?.queueDate,
    );
    expect(boardCalls.length).toBeGreaterThan(0);
    for (const [, config] of boardCalls) {
      expect(config?.params).not.toHaveProperty('servicePointId');
    }

    const nextAction = await screen.findByTestId('my-room-next-primary-action');
    expect(nextAction).not.toBeDisabled();
  });

  it('ở chế độ Tất cả vẫn cho thao tác theo servicePointId của dòng', async () => {
    mockBoardGet();
    const postSpy = mockQueuePost();
    renderPage();

    await screen.findByTestId('my-room-row-QE-00009041');
    expect(screen.getByLabelText('Chọn phòng hoặc điểm phục vụ')).toHaveValue('ALL');

    fireEvent.click(screen.getByTestId('my-room-row-QE-00009041'));

    const drawer = await screen.findByTestId('my-room-queue-drawer');
    expect(within(drawer).getByTestId('drawer-action-call')).not.toBeDisabled();
    fireEvent.click(within(drawer).getByTestId('drawer-action-call'));

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith(
        '/diagnostic/queue/QE-00009041/call',
        expect.objectContaining({ servicePointId: '201', expectedStateVersion: 2 }),
      );
    });
  });

  it('chọn điểm thứ hai trong danh sách thì tải hàng đợi theo điểm đó', async () => {
    const getSpy = mockBoardGet();
    renderPage();

    await screen.findByTestId('my-room-row-QE-00009041');

    fireEvent.change(screen.getByLabelText('Chọn phòng hoặc điểm phục vụ'), {
      target: { value: '204' },
    });

    await waitFor(() => {
      expect(getSpy).toHaveBeenCalledWith(
        '/diagnostic/queue',
        expect.objectContaining({
          params: expect.objectContaining({ servicePointId: '204' }),
        }),
      );
    });
  });

  it('chọn một điểm phục vụ thì lọc hàng đợi và bật thao tác gửi kèm servicePointId', async () => {
    const getSpy = mockBoardGet();
    const postSpy = mockQueuePost();
    renderPage();

    await screen.findByTestId('my-room-row-QE-00009041');

    fireEvent.change(screen.getByLabelText('Chọn phòng hoặc điểm phục vụ'), {
      target: { value: '201' },
    });

    await waitFor(() => {
      expect(getSpy).toHaveBeenCalledWith(
        '/diagnostic/queue',
        expect.objectContaining({
          params: expect.objectContaining({ servicePointId: '201' }),
        }),
      );
    });

    await waitFor(() => {
      expect(screen.getByTestId('my-room-next-primary-action')).not.toBeDisabled();
    });
    expect(screen.getByTestId('my-room-next-primary-action')).toHaveTextContent('Gọi bệnh nhân');

    fireEvent.click(screen.getByTestId('my-room-next-primary-action'));

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith(
        '/diagnostic/queue/QE-00009041/call',
        expect.objectContaining({ servicePointId: '201', expectedStateVersion: 2 }),
      );
    });
  });

  it('mỗi tab gửi đúng servicePointId + queueStatus và chỉ tải tab đang mở', async () => {
    const getSpy = mockBoardGet();
    renderPage();

    expect(await screen.findByTestId('my-room-row-QE-00009041')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Chọn phòng hoặc điểm phục vụ'), {
      target: { value: '201' },
    });
    await waitFor(() => {
      expect(getSpy).toHaveBeenCalledWith(
        '/diagnostic/queue',
        expect.objectContaining({
          params: expect.objectContaining({ servicePointId: '201', queueStatus: 'READY' }),
        }),
      );
    });

    expect(screen.queryByTestId('my-room-row-QE-00009043')).not.toBeInTheDocument();
    expect(screen.queryByTestId('my-room-row-QE-00009042')).not.toBeInTheDocument();
    expect(getSpy).toHaveBeenCalledWith(
      '/diagnostic/queue',
      expect.objectContaining({
        params: expect.objectContaining({
          servicePointId: '201',
          queueStatus: 'READY',
          activeOnly: true,
          page: 1,
          pageSize: 20,
          queueDate: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
        }),
      }),
    );
    const boardParams = getSpy.mock.calls
      .filter(([url]) => url === '/diagnostic/queue')
      .map(([, config]) => config?.params as GetDiagnosticQueueParams | undefined)
      .filter((params) => Boolean(params?.queueDate));
    expect(boardParams.length).toBeGreaterThan(0);
    for (const params of boardParams) {
      expect(params).not.toHaveProperty('limit');
    }

    fireEvent.click(screen.getByTestId('my-room-tab-waiting'));

    expect(await screen.findByTestId('my-room-row-QE-00009042')).toBeInTheDocument();
    expect(screen.queryByTestId('my-room-row-QE-00009041')).not.toBeInTheDocument();
    expect(getSpy).toHaveBeenCalledWith(
      '/diagnostic/queue',
      expect.objectContaining({
        params: expect.objectContaining({ servicePointId: '201', queueStatus: 'WAITING' }),
      }),
    );

    fireEvent.click(screen.getByTestId('my-room-tab-history'));

    expect(await screen.findByTestId('my-room-table-history-empty')).toBeInTheDocument();
    expect(screen.queryByTestId('my-room-row-QE-00009045')).not.toBeInTheDocument();
    expect(getSpy).toHaveBeenCalledWith(
      '/diagnostic/queue',
      expect.objectContaining({
        params: expect.objectContaining({ servicePointId: '201', queueStatus: 'COMPLETED' }),
      }),
    );
  });

  it('keepPreviousData giữ bảng cũ khi đổi tab đang tải, chỉ hiện spinner nhỏ', async () => {
    let resolveWaiting: ((value: { data: unknown }) => void) | null = null;
    const waitingPromise = new Promise<{ data: unknown }>((resolve) => {
      resolveWaiting = resolve;
    });
    vi.spyOn(apiClient, 'get').mockImplementation((url, config) => {
      const params = config?.params as GetDiagnosticQueueParams | undefined;
      if (url === '/diagnostic/queue' && params?.queueStatus === 'WAITING') {
        return waitingPromise;
      }
      return Promise.resolve({
        data: resolveMockDiagnosticQueueBoard(params),
      });
    });

    renderPage();

    expect(await screen.findByTestId('my-room-row-QE-00009041')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('my-room-tab-waiting'));

    await waitFor(() => {
      expect(screen.getByTestId('my-room-queue-fetching')).toBeInTheDocument();
    });
    expect(screen.getByTestId('my-room-row-QE-00009041')).toBeInTheDocument();
    expect(screen.queryByTestId('my-room-row-QE-00009042')).not.toBeInTheDocument();

    resolveWaiting!({
      data: resolveMockDiagnosticQueueBoard({ queueStatus: 'WAITING' }),
    });

    expect(await screen.findByTestId('my-room-row-QE-00009042')).toBeInTheDocument();
    expect(screen.queryByTestId('my-room-row-QE-00009041')).not.toBeInTheDocument();
  });

  it('đổi trang gửi page tăng và giữ dòng trang cũ khi trang mới đang tải', async () => {
    const pageOneBoard = resolveMockDiagnosticQueueBoard({ page: 1, pageSize: 100 });
    const pageOneEntry = pageOneBoard.entries[0];
    const pageTwoEntry = {
      ...pageOneEntry,
      id: 'QE-PAGE-02',
      queueEntryId: 99002,
      formattedQueueEntryId: 'QE-PAGE-02',
      ticketNo: 'T902',
      patientName: 'Bệnh nhân trang hai',
    };
    let resolvePageTwo: ((value: { data: unknown }) => void) | null = null;
    const pageTwoPromise = new Promise<{ data: unknown }>((resolve) => {
      resolvePageTwo = resolve;
    });
    const getSpy = vi.spyOn(apiClient, 'get').mockImplementation((url, config) => {
      if (url !== '/diagnostic/queue') throw new Error(`Unexpected GET ${url}`);
      const params = config?.params as GetDiagnosticQueueParams | undefined;
      if ((params?.page ?? 1) > 1) return pageTwoPromise;
      return Promise.resolve({
        data: {
          ...pageOneBoard,
          entries: [pageOneEntry],
          items: [pageOneEntry],
          total: 45,
          page: 1,
          pageSize: 20,
        },
      });
    });

    renderPage();
    expect(await screen.findByTestId('my-room-row-QE-00009041')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Trang 2' }));

    await waitFor(() => {
      expect(getSpy).toHaveBeenCalledWith(
        '/diagnostic/queue',
        expect.objectContaining({
          params: expect.objectContaining({ page: 2, pageSize: 20 }),
        }),
      );
    });
    expect(screen.getByTestId('my-room-queue-fetching')).toBeInTheDocument();
    expect(screen.getByTestId('my-room-row-QE-00009041')).toBeInTheDocument();
    expect(screen.queryByTestId('my-room-row-QE-PAGE-02')).not.toBeInTheDocument();

    resolvePageTwo!({
      data: {
        ...pageOneBoard,
        entries: [pageTwoEntry],
        items: [pageTwoEntry],
        total: 45,
        page: 2,
        pageSize: 20,
      },
    });

    expect(await screen.findByTestId('my-room-row-QE-PAGE-02')).toBeInTheDocument();
    expect(screen.queryByTestId('my-room-row-QE-00009041')).not.toBeInTheDocument();
  });

  it('đổi tab reset về trang 1 khi đang ở trang khác', async () => {
    const board = resolveMockDiagnosticQueueBoard();
    const getSpy = vi.spyOn(apiClient, 'get').mockImplementation(async (url, config) => {
      if (url !== '/diagnostic/queue') throw new Error(`Unexpected GET ${url}`);
      const params = config?.params as GetDiagnosticQueueParams | undefined;
      const pageNumber = params?.page ?? 1;
      const pageEntry = {
        ...board.entries[0],
        id: `QE-TAB-P${pageNumber}`,
        queueEntryId: 98000 + pageNumber,
        formattedQueueEntryId: `QE-TAB-P${pageNumber}`,
        ticketNo: `P${pageNumber}`,
      };
      return {
        data: {
          ...board,
          entries: [pageEntry],
          items: [pageEntry],
          total: 45,
          page: pageNumber,
          pageSize: params?.pageSize ?? 20,
        },
      };
    });

    renderPage();
    expect(await screen.findByTestId('my-room-row-QE-TAB-P1')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Trang 2' }));
    expect(await screen.findByTestId('my-room-row-QE-TAB-P2')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('my-room-tab-waiting'));

    await waitFor(() => {
      expect(getSpy).toHaveBeenCalledWith(
        '/diagnostic/queue',
        expect.objectContaining({
          params: expect.objectContaining({ queueStatus: 'WAITING', page: 1, pageSize: 20 }),
        }),
      );
    });
  });

  it('tính tổng số trang từ total của server', async () => {
    mockBoardGet(45);
    renderPage();

    expect(await screen.findByTestId('my-room-row-QE-00009041')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Trang 3' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Trang 4' })).not.toBeInTheDocument();
    expect(screen.getByText(/trong tổng số/)).toHaveTextContent('45');
  });

  it('normalizer phân trang fallback khi response thiếu total', () => {
    expect(
      normalizeMyRoomQueuePagination(
        { total: undefined, entries: [{}, {}] },
        { page: 3, pageSize: 20 },
      ),
    ).toEqual({ total: 2, page: 1, pageSize: 20 });

    expect(
      normalizeMyRoomQueuePagination(
        { total: 45, page: 2, pageSize: 20, entries: [{}] },
        { page: 1, pageSize: 20 },
      ),
    ).toEqual({ total: 45, page: 2, pageSize: 20 });
  });

  it('sau thao tác chỉ invalidate đúng query (điểm, tab, ngày) đang mở', async () => {
    mockBoardGet();
    const postSpy = mockQueuePost();
    const { queryClient } = renderPage();
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');

    await screen.findByTestId('my-room-row-QE-00009041');
    fireEvent.change(screen.getByLabelText('Chọn phòng hoặc điểm phục vụ'), {
      target: { value: '201' },
    });
    await waitFor(() => {
      expect(screen.getByTestId('my-room-next-primary-action')).toHaveTextContent('Gọi bệnh nhân');
    });

    fireEvent.click(screen.getByTestId('my-room-next-primary-action'));

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith(
        '/diagnostic/queue/QE-00009041/call',
        expect.objectContaining({ servicePointId: '201' }),
      );
    });
    await waitFor(() => {
      expect(invalidateSpy).toHaveBeenCalledWith({
        queryKey: myRoomQueueBoardQueryKey({
          servicePointId: '201',
          tab: 'ready',
          date: getHospitalTodayIso(),
          page: 1,
          pageSize: 20,
        }),
        exact: true,
      });
    });
    expect(
      invalidateSpy.mock.calls.some(
        ([arg]) => JSON.stringify(arg?.queryKey) === JSON.stringify(['diagnostic', 'queue']),
      ),
    ).toBe(false);
  });

  it('mở drawer từ dòng, hiện thông tin nghiệp vụ và nút trong drawer gọi mutation', async () => {
    mockBoardGet();
    const postSpy = mockQueuePost();
    renderPage();

    await screen.findByTestId('my-room-row-QE-00009041');
    fireEvent.change(screen.getByLabelText('Chọn phòng hoặc điểm phục vụ'), {
      target: { value: '201' },
    });
    await waitFor(() => {
      expect(screen.getByTestId('my-room-next-primary-action')).not.toBeDisabled();
    });

    fireEvent.click(screen.getByTestId('my-room-row-QE-00009041'));

    const drawer = await screen.findByTestId('my-room-queue-drawer');
    expect(within(drawer).getByText('Phạm Thu Dung')).toBeInTheDocument();
    expect(within(drawer).getByText('Chưa có thông tin thanh toán')).toBeInTheDocument();
    expect(within(drawer).queryByText(/QE-00009041|P\.XN-201|v2/)).not.toBeInTheDocument();

    fireEvent.click(within(drawer).getByTestId('drawer-action-call'));

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith(
        '/diagnostic/queue/QE-00009041/call',
        expect.objectContaining({ servicePointId: '201' }),
      );
    });
  });

  it('nút Xem chi tiết chỉ mở drawer, không gọi mutation thao tác', async () => {
    mockBoardGet();
    const postSpy = mockQueuePost();
    renderPage();

    await screen.findByTestId('my-room-row-QE-00009041');
    fireEvent.change(screen.getByLabelText('Chọn phòng hoặc điểm phục vụ'), {
      target: { value: '201' },
    });
    await waitFor(() => {
      expect(screen.getByTestId('my-room-next-primary-action')).not.toBeDisabled();
    });

    fireEvent.click(screen.getByTestId('my-room-row-detail-QE-00009041'));

    expect(await screen.findByTestId('my-room-queue-drawer')).toBeInTheDocument();
    expect(postSpy).not.toHaveBeenCalled();
  });

  it('map 409 điểm vừa bận khi bấm nhầm và làm mới hàng đợi', async () => {
    const getSpy = mockBoardGet();
    vi.spyOn(apiClient, 'post').mockRejectedValueOnce(
      new AxiosError(
        'Conflict',
        '409',
        undefined,
        {},
        {
          status: 409,
          statusText: 'Conflict',
          headers: {},
          config: {} as never,
          data: {
            detail:
              'Điểm phục vụ cận lâm sàng đang có bệnh nhân được gọi hoặc đang thực hiện kỹ thuật.',
          },
        },
      ),
    );

    renderPage();

    await screen.findByTestId('my-room-row-QE-00009041');
    fireEvent.change(screen.getByLabelText('Chọn phòng hoặc điểm phục vụ'), {
      target: { value: '201' },
    });
    await waitFor(() => {
      expect(screen.getByTestId('my-room-next-primary-action')).not.toBeDisabled();
    });

    const callsBefore = getSpy.mock.calls.length;
    fireEvent.click(screen.getByTestId('my-room-next-primary-action'));

    expect(await screen.findByTestId('my-room-action-error')).toHaveTextContent(
      'Điểm phục vụ vừa chuyển sang trạng thái bận',
    );
    await waitFor(() => expect(getSpy.mock.calls.length).toBeGreaterThan(callsBefore));
  });

  it('điểm đang bận khoá Gọi/Bắt đầu kèm lý do và link mở lượt đang chiếm điểm', async () => {
    setAssignment({ assignments: [POINT_204], defaultServicePointId: 204 });

    vi.spyOn(apiClient, 'get').mockImplementation(async () => {
      const board = resolveMockDiagnosticQueueBoard();
      const busy = board.entries.find((entry) => entry.formattedQueueEntryId === 'QE-00009043')!;
      const waiting = board.entries.find((entry) => entry.formattedQueueEntryId === 'QE-00009042')!;
      const waitingAtBusyPoint = {
        ...waiting,
        servicePointId: busy.servicePointId,
        formattedServicePointId: busy.formattedServicePointId,
        servicePointName: busy.servicePointName,
        roomId: busy.roomId,
        roomCode: busy.roomCode,
        roomName: busy.roomName,
        roomLocation: busy.roomLocation,
      };
      const entries = board.entries
        .map((entry) =>
          entry.formattedQueueEntryId === waiting.formattedQueueEntryId
            ? waitingAtBusyPoint
            : entry,
        )
        .filter((entry) => entry.servicePointId === busy.servicePointId);
      return { data: { ...board, entries, items: entries } };
    });

    renderPage();

    await screen.findByTestId('my-room-row-QE-00009043');
    fireEvent.change(screen.getByLabelText('Chọn phòng hoặc điểm phục vụ'), {
      target: { value: '204' },
    });

    fireEvent.click(screen.getByTestId('my-room-tab-waiting'));
    fireEvent.click(await screen.findByTestId('my-room-row-QE-00009042'));

    const drawer = await screen.findByTestId('my-room-queue-drawer');
    expect(within(drawer).getByTestId('drawer-action-call')).toBeDisabled();
    expect(within(drawer).getByTestId('drawer-action-start')).toBeDisabled();
    expect(within(drawer).getByTestId('drawer-action-call-reason')).toHaveTextContent(
      'Điểm đang phục vụ: C020 • Trần Thị Mai Hương',
    );
    expect(within(drawer).getByTestId('drawer-action-call-blocking-link')).toHaveTextContent(
      'C020 • Trần Thị Mai Hương',
    );
    expect(within(drawer).getByTestId('drawer-action-missed-turn')).not.toBeDisabled();

    fireEvent.click(within(drawer).getByTestId('drawer-action-call-blocking-link'));

    await waitFor(() => {
      expect(screen.getByTestId('my-room-queue-drawer')).toHaveTextContent('Trần Thị Mai Hương');
    });
  });

  it('hết bận thì Gọi/Bắt đầu bật lại', () => {
    const board = resolveMockDiagnosticQueueBoard();
    const target = board.entries.find((entry) => entry.formattedQueueEntryId === 'QE-00009041')!;
    const waiting = board.entries.find((entry) => entry.formattedQueueEntryId === 'QE-00009042')!;
    const busyEntry = {
      ...waiting,
      formattedQueueEntryId: 'QE-BUSY',
      ticketNo: 'C1095',
      patientName: 'Nguyễn Văn An',
      status: 'CALLED',
    };

    const blocked = buildMyRoomQueueActions(target, '201', busyEntry);
    expect(blocked.find((action) => action.id === 'call')).toMatchObject({
      enabled: false,
      reason: 'Điểm đang phục vụ: C1095 • Nguyễn Văn An',
      blockingEntryKey: 'QE-BUSY',
    });
    expect(blocked.find((action) => action.id === 'start')?.enabled).toBe(false);

    const free = buildMyRoomQueueActions(target, '201', null);
    expect(free.find((action) => action.id === 'call')?.enabled).toBe(true);
    expect(free.find((action) => action.id === 'start')?.enabled).toBe(true);
  });

  it('với "Tất cả", bảng gộp nhiều điểm và thao tác drawer dùng servicePointId của dòng', async () => {
    const base = resolveMockDiagnosticQueueBoard();
    const row201 = base.entries.find((entry) => entry.formattedQueueEntryId === 'QE-00009041')!;
    const row204 = {
      ...row201,
      id: 'QE-MULTI-204',
      queueEntryId: 99204,
      formattedQueueEntryId: 'QE-MULTI-204',
      ticketNo: 'C204',
      patientName: 'Bệnh nhân điểm 204',
      servicePointId: 204,
      formattedServicePointId: 'SP-204',
      servicePointName: 'Buồng chụp X-quang & CT-Scanner 04',
      roomId: 24,
      roomCode: 'P.XQ-204',
      roomName: 'Phòng X-quang 204',
    };
    const servicePoints = base.servicePoints.map((bucket) =>
      bucket.servicePointId === 201
        ? { ...bucket, entries: [row201] }
        : bucket.servicePointId === 204
          ? { ...bucket, entries: [row204] }
          : { ...bucket, entries: [] },
    );
    const getSpy = vi.spyOn(apiClient, 'get').mockImplementation(async (url) => {
      if (url !== '/diagnostic/queue') throw new Error(`Unexpected GET ${url}`);
      return {
        data: {
          ...base,
          entries: [row201, row204],
          items: [row201, row204],
          total: 2,
          servicePoints,
        },
      };
    });
    const postSpy = mockQueuePost();

    renderPage();

    expect(await screen.findByTestId('my-room-row-QE-00009041')).toBeInTheDocument();
    expect(screen.getByTestId('my-room-row-QE-MULTI-204')).toBeInTheDocument();
    expect(screen.getByLabelText('Chọn phòng hoặc điểm phục vụ')).toHaveValue('ALL');
    const boardCalls = getSpy.mock.calls.filter(
      ([url, config]) =>
        url === '/diagnostic/queue' && (config?.params as GetDiagnosticQueueParams)?.queueDate,
    );
    expect(boardCalls.length).toBeGreaterThan(0);
    for (const [, config] of boardCalls) {
      expect(config?.params).not.toHaveProperty('servicePointId');
    }

    fireEvent.click(screen.getByTestId('my-room-row-QE-MULTI-204'));

    const drawer = await screen.findByTestId('my-room-queue-drawer');
    expect(within(drawer).getByTestId('drawer-action-call')).not.toBeDisabled();
    fireEvent.click(within(drawer).getByTestId('drawer-action-call'));

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith(
        '/diagnostic/queue/QE-MULTI-204/call',
        expect.objectContaining({ servicePointId: '204' }),
      );
    });
  });

  it('ô chọn phòng hiện số chờ từng điểm lấy từ servicePoints[]', async () => {
    mockBoardGet();
    renderPage();

    expect(await screen.findByTestId('my-room-row-QE-00009041')).toBeInTheDocument();
    expect(
      screen.getByRole('option', { name: /Điểm lấy mẫu & Sinh hóa huyết học 01 • 1 chờ/ }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('option', { name: /Buồng chụp X-quang & CT-Scanner 04 • 0 chờ/ }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('option', { name: /Tất cả phòng của tôi • 1 chờ/ }),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('my-room-tab-waiting'));

    expect(await screen.findByTestId('my-room-row-QE-00009042')).toBeInTheDocument();
    expect(
      screen.getByRole('option', { name: /Điểm lấy mẫu & Sinh hóa huyết học 01 • 1 chờ/ }),
    ).toBeInTheDocument();
  });

  it('nhớ lựa chọn điểm trong localStorage và khôi phục khi mở lại màn hình', async () => {
    mockBoardGet();
    const first = renderPage();

    await screen.findByTestId('my-room-row-QE-00009041');
    fireEvent.change(screen.getByLabelText('Chọn phòng hoặc điểm phục vụ'), {
      target: { value: '204' },
    });

    expect(localStorage.getItem(MY_ROOM_QUEUE_POINT_STORAGE_KEY)).toBe('204');
    first.unmount();

    renderPage();
    await waitFor(() => {
      expect(screen.getByLabelText('Chọn phòng hoặc điểm phục vụ')).toHaveValue('204');
    });
  });

  it('lần đầu chưa có lựa chọn đã lưu thì mặc định Tất cả', async () => {
    mockBoardGet();
    renderPage();

    expect(await screen.findByTestId('my-room-row-QE-00009041')).toBeInTheDocument();
    expect(localStorage.getItem(MY_ROOM_QUEUE_POINT_STORAGE_KEY)).toBeNull();
    expect(screen.getByLabelText('Chọn phòng hoặc điểm phục vụ')).toHaveValue('ALL');
  });

  it('lựa chọn đã lưu không còn trong assignments thì quay về Tất cả', async () => {
    localStorage.setItem(MY_ROOM_QUEUE_POINT_STORAGE_KEY, '999');
    mockBoardGet();
    renderPage();

    await waitFor(() => {
      expect(screen.getByLabelText('Chọn phòng hoặc điểm phục vụ')).toHaveValue('ALL');
    });
  });

  it('chưa được phân công phòng CLS thì hiện banner và danh sách rỗng, không gọi API hàng đợi', async () => {
    setAssignment({ isAssigned: false, assignments: [], defaultServicePointId: null });
    const getSpy = mockBoardGet();
    renderPage();

    expect(await screen.findByTestId('my-room-unassigned-banner')).toHaveTextContent(
      'Chưa được phân công phòng CLS',
    );
    expect(screen.getByTestId('my-room-unassigned-empty')).toBeInTheDocument();
    expect(getSpy.mock.calls.filter(([url]) => url === '/diagnostic/queue')).toHaveLength(0);
  });

  it('isAssigned=true nhưng danh sách rỗng vẫn coi là chưa phân công', async () => {
    setAssignment({ isAssigned: true, assignments: [], defaultServicePointId: null });
    const getSpy = mockBoardGet();
    renderPage();

    expect(await screen.findByTestId('my-room-unassigned-banner')).toHaveTextContent(
      'Chưa được phân công phòng CLS',
    );
    expect(screen.getByTestId('my-room-unassigned-empty')).toBeInTheDocument();
    expect(screen.getByLabelText('Chọn phòng hoặc điểm phục vụ')).toHaveValue('ALL');
    expect(getSpy.mock.calls.filter(([url]) => url === '/diagnostic/queue')).toHaveLength(0);
  });

  it('lỗi mạng khi tải hàng đợi hiện Alert và cho phép thử lại', async () => {
    let pageBoardAttempts = 0;
    vi.spyOn(apiClient, 'get').mockImplementation(async (url, config) => {
      if (url === '/diagnostic/queue') {
        const params = config?.params as GetDiagnosticQueueParams | undefined;
        // Chỉ lỗi request board (có queueDate); các query khác của trang vẫn chạy.
        if (params?.queueDate) {
          pageBoardAttempts += 1;
          if (pageBoardAttempts === 1) {
            throw new AxiosError(
              'Internal Server Error',
              '500',
              undefined,
              {},
              {
                status: 500,
                statusText: 'Internal Server Error',
                headers: {},
                config: {} as never,
                data: { detail: 'Lỗi kết nối dịch vụ hàng đợi cận lâm sàng.' },
              },
            );
          }
        }
        return { data: resolveMockDiagnosticQueueBoard(params) };
      }
      throw new Error(`Unexpected GET ${url}`);
    });

    renderPage();
    expect(await screen.findByTestId('my-room-queue-error')).toHaveTextContent(
      'Lỗi kết nối dịch vụ hàng đợi cận lâm sàng.',
    );

    fireEvent.click(screen.getByTestId('my-room-queue-retry'));
    expect(await screen.findByTestId('my-room-row-QE-00009041')).toBeInTheDocument();
  });

  it('route /diagnostic/my-room-queue render trang Hàng đợi phòng tôi (không 404)', async () => {
    mockBoardGet();
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/diagnostic/my-room-queue']}>
          <AppRouter />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(await screen.findByRole('heading', { name: 'Hàng đợi phòng tôi' })).toBeInTheDocument();
    expect(screen.queryByText(/404|Not Found/i)).not.toBeInTheDocument();
  });
});

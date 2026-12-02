import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AxiosError } from 'axios';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useAuthStore } from '@/features/auth/store/auth.store';
import { apiClient } from '@/shared/lib/axios';

import {
  resetDiagnosticQueueMockState,
  resolveMockDiagnosticQueueBoard,
  resolveMockDiagnosticQueueEntryDetail,
  updateMockDiagnosticQueueStatus,
} from '../data/diagnostic-queue-mock';
import { useMyDiagnosticAssignment } from '../hooks/use-my-diagnostic-assignment';
import type { MyDiagnosticAssignment } from '../types/diagnostic-room-scope.types';
import type { GetDiagnosticQueueParams } from '../types/diagnostic.types';
import { DiagnosticMyRoomQueuePage } from '../pages/diagnostic-my-room-queue-page';

vi.mock('../hooks/use-my-diagnostic-assignment', () => ({
  useMyDiagnosticAssignment: vi.fn(),
}));

const ASSIGNMENT: MyDiagnosticAssignment = {
  assignmentId: 1,
  isAssigned: true,
  servicePointId: 201,
  servicePointCode: 'SP-201',
  servicePointName: 'Điểm lấy mẫu & Sinh hóa huyết học 01',
  roomId: 21,
  roomCode: 'P.XN-201',
  roomName: 'Phòng Xét nghiệm 201',
  roomLocation: 'Tầng 2 - Khu B',
  effectiveFrom: '2026-04-20T00:00:00Z',
  effectiveTo: '2026-12-31T00:00:00Z',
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

function mockBoardGet() {
  return vi.spyOn(apiClient, 'get').mockImplementation(async (url, config) => {
    if (url === '/diagnostic/queue') {
      return {
        data: resolveMockDiagnosticQueueBoard(
          config?.params as GetDiagnosticQueueParams | undefined,
        ),
      };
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

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/diagnostic/my-room-queue']}>
        <DiagnosticMyRoomQueuePage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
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

  it('mặc định chọn Tất cả phòng của tôi và khoá thao tác kèm lý do khi chưa chọn điểm', async () => {
    mockBoardGet();
    renderPage();

    expect(screen.getByText('Hàng đợi phòng tôi')).toBeInTheDocument();
    expect(screen.getByLabelText('Chọn phòng hoặc điểm phục vụ')).toHaveValue('ALL');
    expect(screen.getByRole('option', { name: 'Tất cả phòng của tôi' })).toBeInTheDocument();

    const nextAction = await screen.findByTestId('my-room-next-primary-action');
    expect(nextAction).toBeDisabled();
    expect(screen.getByTestId('my-room-next-primary-action-reason')).toHaveTextContent(
      'Chọn điểm phục vụ để thao tác',
    );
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

  it('lọc đúng ba tab Sẵn sàng / Chờ tiếp nhận / Lịch sử', async () => {
    mockBoardGet();
    renderPage();

    expect(await screen.findByTestId('my-room-row-QE-00009041')).toBeInTheDocument();
    expect(screen.getByTestId('my-room-row-QE-00009043')).toBeInTheDocument();
    expect(screen.queryByTestId('my-room-row-QE-00009042')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('my-room-tab-waiting'));

    expect(await screen.findByTestId('my-room-row-QE-00009042')).toBeInTheDocument();
    expect(screen.queryByTestId('my-room-row-QE-00009041')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('my-room-tab-history'));

    expect(await screen.findByTestId('my-room-row-QE-00009045')).toBeInTheDocument();
    expect(screen.getByTestId('my-room-row-QE-00009046')).toBeInTheDocument();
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

  it('nút bị khoá trong drawer hiện tooltip và dòng lý do', async () => {
    mockBoardGet();
    renderPage();

    await screen.findByTestId('my-room-row-QE-00009041');
    fireEvent.click(screen.getByTestId('my-room-row-QE-00009041'));

    const drawer = await screen.findByTestId('my-room-queue-drawer');
    expect(within(drawer).getByTestId('drawer-action-call')).toBeDisabled();
    expect(within(drawer).getByTestId('drawer-action-call')).toHaveAttribute(
      'title',
      'Chọn điểm phục vụ để thao tác',
    );
    expect(within(drawer).getByTestId('drawer-action-call-reason')).toHaveTextContent(
      'Chọn điểm phục vụ để thao tác',
    );
  });

  it('chưa được phân công phòng CLS thì hiện banner và danh sách rỗng, không gọi API hàng đợi', async () => {
    setAssignment({ isAssigned: false, servicePointId: null, servicePointName: null });
    const getSpy = mockBoardGet();
    renderPage();

    expect(await screen.findByTestId('my-room-unassigned-banner')).toHaveTextContent(
      'Chưa được phân công phòng CLS',
    );
    expect(screen.getByTestId('my-room-unassigned-empty')).toBeInTheDocument();
    expect(getSpy).not.toHaveBeenCalled();
  });

  it('lỗi mạng khi tải hàng đợi hiện Alert và cho phép thử lại', async () => {
    const getSpy = vi.spyOn(apiClient, 'get').mockRejectedValueOnce(
      new AxiosError(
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
      ),
    );
    getSpy.mockImplementation(async () => ({
      data: resolveMockDiagnosticQueueBoard(),
    }));

    renderPage();

    expect(await screen.findByTestId('my-room-queue-error')).toHaveTextContent(
      'Lỗi kết nối dịch vụ hàng đợi cận lâm sàng.',
    );

    fireEvent.click(screen.getByTestId('my-room-queue-retry'));
    expect(await screen.findByTestId('my-room-row-QE-00009041')).toBeInTheDocument();
  });
});

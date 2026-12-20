/**
 * Qua lượt khi phiếu chỉ định chưa xác nhận (bug 5381):
 * - Nút Qua lượt phải KHOÁ kèm lý do giống nút Gọi, không bấm được (không gọi API).
 * - Server từ chối thao tác → lỗi hiện ngay trong drawer (không nuốt lỗi im lặng).
 * - Phiếu đã xác nhận → Qua lượt hoạt động bình thường.
 */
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
import type {
  MyDiagnosticAssignment,
  MyDiagnosticAssignmentItem,
} from '../types/diagnostic-room-scope.types';
import type { DiagnosticQueueEntryItemDto } from '../types/diagnostic.types';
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

const ASSIGNMENT: MyDiagnosticAssignment = {
  isAssigned: true,
  assignments: [POINT_201],
  defaultServicePointId: 201,
};

const NOT_CONFIRMED_REASON = 'Phiếu chỉ định cận lâm sàng chưa được xác nhận.';

/** Entry trạng thái bug: phiếu ORDERED — BE lỗi chỉ gate canCall/canStart mà bỏ sót canSkip. */
function buildUnconfirmedEntry(): DiagnosticQueueEntryItemDto {
  const base = resolveMockDiagnosticQueueBoard();
  const source = base.entries.find((e) => e.formattedQueueEntryId === 'QE-00009041')!;
  return {
    ...source,
    orderStatus: 'ORDERED',
    orderStatusLabel: 'Chờ xác nhận',
    canCall: false,
    canStart: false,
    ineligibleReason: NOT_CONFIRMED_REASON,
    // canSkip giữ nguyên true theo đúng lỗi BE — reproduction đúng surface production.
    allowedActions: source.allowedActions.map((action) =>
      action.id === 'call' || action.id === 'start'
        ? { ...action, enabled: false, disabledReason: NOT_CONFIRMED_REASON }
        : { ...action },
    ),
  };
}

function mockBoardGet(entries: DiagnosticQueueEntryItemDto[]) {
  return vi.spyOn(apiClient, 'get').mockImplementation(async (url) => {
    if (url === '/diagnostic/queue') {
      const base = resolveMockDiagnosticQueueBoard();
      return { data: { ...base, entries, items: entries, total: entries.length } };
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
    const missedMatch = String(url).match(/^\/diagnostic\/queue\/([^/]+)\/missed-turn$/);
    if (missedMatch) {
      return {
        data: updateMockDiagnosticQueueStatus(decodeURIComponent(missedMatch[1]), {
          ...(body as Record<string, unknown>),
          targetStatus: 'SKIPPED',
        }),
      };
    }
    throw new Error(`Unexpected POST ${url}`);
  });
}

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/diagnostic/my-room-queue']}>
        <DiagnosticMyRoomQueuePage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

async function openDrawerForReadyEntry() {
  await waitFor(() => expect(screen.getByTestId('my-room-tab-ready')).toBeInTheDocument());
  fireEvent.click(screen.getByTestId('my-room-tab-ready'));
  await screen.findByTestId('my-room-row-QE-00009041');
  fireEvent.click(screen.getByTestId('my-room-row-QE-00009041'));
  return screen.findByTestId('my-room-queue-drawer');
}

describe('Qua lượt khi phiếu chưa xác nhận — khoá nút + không nuốt lỗi', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    resetDiagnosticQueueMockState();
    vi.mocked(useMyDiagnosticAssignment).mockReturnValue({
      data: ASSIGNMENT,
      isPending: false,
      isError: false,
      error: null,
      isSuccess: true,
      refetch: vi.fn(),
    } as never);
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

  it('phiếu ORDERED chưa xác nhận: Qua lượt bị khoá kèm lý do, bấm không gọi API', async () => {
    const postSpy = mockQueuePost();
    mockBoardGet([buildUnconfirmedEntry()]);
    renderPage();

    const drawer = await openDrawerForReadyEntry();

    // Nút Gọi bị khoá kèm lý do — Qua lượt phải khoá nhất quán cùng lý do.
    expect(within(drawer).getByTestId('drawer-action-call')).toBeDisabled();
    const skipBtn = within(drawer).getByTestId('drawer-action-missed-turn');
    expect(skipBtn).toBeDisabled();
    expect(within(drawer).getByTestId('drawer-action-missed-turn-reason')).toHaveTextContent(
      'Phiếu chỉ định cận lâm sàng chưa được xác nhận.',
    );

    fireEvent.click(skipBtn);
    await waitFor(() => {
      expect(postSpy).not.toHaveBeenCalled();
    });
  });

  it('server từ chối thao tác: lỗi hiện ngay trong drawer, không nuốt im lặng', async () => {
    const confirmedEntry = resolveMockDiagnosticQueueBoard().entries.find(
      (e) => e.formattedQueueEntryId === 'QE-00009041',
    )!;
    mockBoardGet([confirmedEntry]);
    vi.spyOn(apiClient, 'post').mockImplementation(async (url) => {
      if (String(url).includes('/missed-turn')) {
        throw new AxiosError(
          'Request failed with status code 409',
          'ERR_BAD_REQUEST',
          undefined,
          undefined,
          {
            status: 409,
            statusText: 'Conflict',
            headers: {},
            config: {} as never,
            data: { detail: 'Phiếu chỉ định cận lâm sàng chưa được xác nhận.' },
          },
        );
      }
      throw new Error(`Unexpected POST ${url}`);
    });
    renderPage();

    const drawer = await openDrawerForReadyEntry();
    const skipBtn = within(drawer).getByTestId('drawer-action-missed-turn');
    expect(skipBtn).not.toBeDisabled();

    fireEvent.click(skipBtn);

    // Lỗi phải hiện ngay trong drawer (banner trang chính bị drawer che khuất).
    await waitFor(() => {
      expect(within(drawer).getByTestId('drawer-action-error')).toHaveTextContent(
        'Phiếu chỉ định cận lâm sàng chưa được xác nhận.',
      );
    });
  });

  it('phiếu đã xác nhận: Qua lượt bật và gọi API missed-turn bình thường', async () => {
    const postSpy = mockQueuePost();
    const confirmedEntry = resolveMockDiagnosticQueueBoard().entries.find(
      (e) => e.formattedQueueEntryId === 'QE-00009041',
    )!;
    mockBoardGet([confirmedEntry]);
    renderPage();

    const drawer = await openDrawerForReadyEntry();
    const skipBtn = within(drawer).getByTestId('drawer-action-missed-turn');
    expect(skipBtn).not.toBeDisabled();

    fireEvent.click(skipBtn);

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith(
        '/diagnostic/queue/QE-00009041/missed-turn',
        expect.objectContaining({ expectedStateVersion: 2 }),
      );
    });
  });
});

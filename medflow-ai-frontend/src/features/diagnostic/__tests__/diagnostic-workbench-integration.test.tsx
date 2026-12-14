import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useAuthStore } from '@/features/auth/store/auth.store';
import { apiClient } from '@/shared/lib/axios';

import {
  resetDiagnosticQueueMockState,
  resolveMockDiagnosticQueueBoard,
  resolveMockDiagnosticQueueEntryDetail,
} from '../data/diagnostic-queue-mock';
import { useMyDiagnosticAssignment } from '../hooks/use-my-diagnostic-assignment';
import type {
  MyDiagnosticAssignment,
  MyDiagnosticAssignmentItem,
} from '../types/diagnostic-room-scope.types';
import type { GetDiagnosticQueueParams } from '../types/diagnostic.types';
import { DiagnosticWorkbenchPage } from '../pages/diagnostic-workbench-page';

vi.mock('../hooks/use-my-diagnostic-assignment', () => ({
  useMyDiagnosticAssignment: vi.fn(),
}));
vi.mock('../hooks/use-diagnostic-nav-badges', () => ({
  useDiagnosticNavBadges: () => ({}),
}));
vi.mock('@/features/appointment/hooks/use-visit-timeline', () => ({
  useVisitTimelineQuery: () => ({
    data: { visitCode: 'VIS-1', stages: [{ code: 'S1', label: 'Bước', state: 'CURRENT' }] },
    isPending: false,
    isError: false,
  }),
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

function setAssignment() {
  const data: MyDiagnosticAssignment = {
    isAssigned: true,
    assignments: [POINT_201, POINT_204],
    defaultServicePointId: 201,
  };
  vi.mocked(useMyDiagnosticAssignment).mockReturnValue({
    data,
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
    if (url === '/diagnostic/results') {
      return { data: { items: [], summary: { pendingVerificationCount: 0 } } };
    }
    if (typeof url === 'string' && url.endsWith('/result-files')) {
      return { data: { files: [] } };
    }
    throw new Error(`Unexpected GET ${url}`);
  });
}

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/diagnostic/workbench']}>
        <DiagnosticWorkbenchPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('DiagnosticWorkbenchPage — integration ALL-points filter', () => {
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
      accessToken: 'tok',
      refreshToken: 'rtok',
      isAuthenticated: true,
    });
  });

  it('ALL mode shows entries from multiple service points and correct counts', async () => {
    mockBoardGet();
    renderPage();

    // QE-00009041 READY @201 must appear in default ready tab in ALL mode
    const row = await screen.findByTestId('workbench-row-QE-00009041', {}, { timeout: 5000 });
    expect(row).toBeInTheDocument();
  });

  it('ALL mode READY tab includes READY entries at every assigned point (not just the first)', async () => {
    // Demo CLS-EXECUTION: đơn xét nghiệm ở điểm 201 + đơn siêu âm/x-quang ở điểm 204,
    // cả hai READY — filter "Tất cả phòng của tôi" phải thấy cả hai.
    mockBoardGet();
    renderPage();

    await screen.findByTestId('workbench-row-QE-00009041', {}, { timeout: 5000 });
    // QE-00009043 is CALLED @204 — not in READY tab; verify request params of board call
    const getSpy = vi.mocked(apiClient.get);
    const boardCalls = getSpy.mock.calls.filter(([url]) => url === '/diagnostic/queue');
    expect(boardCalls.length).toBeGreaterThan(0);
    for (const [, config] of boardCalls) {
      expect(config?.params).not.toHaveProperty('servicePointId');
    }
  });

  it('point dropdown counts ALL active entries per point regardless of current tab (CLS-EXECUTION)', async () => {
    // Regression: trước fix, điểm 204 có lượt CALLED nhưng dropdown hiển thị "0 chờ"
    // vì count theo tab "Sẵn sàng" — KTV tưởng mất phiếu và phải chọn từng điểm.
    mockBoardGet();
    const { container } = renderPage();
    await screen.findByTestId('workbench-row-QE-00009041', {}, { timeout: 5000 });

    const select = container.querySelector('select');
    const options = Array.from(select?.options ?? []).map((o) => o.textContent ?? '');
    // QE-00009041 READY @201 + QE-00009042 WAITING @201 → 2 active tại 201
    expect(options.some((t) => t.includes('Sinh hóa huyết học 01') && t.includes('2 chờ'))).toBe(
      true,
    );
    // QE-00009043 CALLED @204 vẫn phải đếm dù không thuộc tab Sẵn sàng
    expect(options.some((t) => t.includes('CT-Scanner 04') && t.includes('1 chờ'))).toBe(true);
  });
});

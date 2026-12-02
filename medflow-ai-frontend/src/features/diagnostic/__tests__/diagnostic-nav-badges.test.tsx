import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useAuthStore } from '@/features/auth/store/auth.store';

import { useDiagnosticNavBadges } from '../hooks/use-diagnostic-nav-badges';
import { useDiagnosticOrdersForResultEntry } from '../hooks/use-diagnostic-result-entry';
import { useDiagnosticOrdersForReview } from '../hooks/use-diagnostic-order-review';
import { useDiagnosticQueueBoard } from '../hooks/use-diagnostic-queue';
import { useMyDiagnosticAssignment } from '../hooks/use-my-diagnostic-assignment';

vi.mock('../hooks/use-my-diagnostic-assignment', () => ({
  useMyDiagnosticAssignment: vi.fn(),
}));
vi.mock('../hooks/use-diagnostic-queue', () => ({
  useDiagnosticQueueBoard: vi.fn(),
}));
vi.mock('../hooks/use-diagnostic-order-review', () => ({
  useDiagnosticOrdersForReview: vi.fn(),
}));
vi.mock('../hooks/use-diagnostic-result-entry', () => ({
  useDiagnosticOrdersForResultEntry: vi.fn(),
}));

function queueEntry(status: string) {
  return { status };
}

function setQueries({
  assigned = true,
  entries = [
    queueEntry('READY'),
    queueEntry('CALLED'),
    queueEntry('IN_PROGRESS'),
    queueEntry('WAITING'),
  ],
  queueError = false,
  orderError = false,
  resultError = false,
  orderCount = 3,
  resultCount = 5,
}: {
  assigned?: boolean;
  entries?: Array<{ status: string }>;
  queueError?: boolean;
  orderError?: boolean;
  resultError?: boolean;
  orderCount?: number;
  resultCount?: number;
} = {}) {
  vi.mocked(useMyDiagnosticAssignment).mockReturnValue({
    data: assigned
      ? {
          isAssigned: true,
          assignments: [{ servicePointId: 201 }, { servicePointId: 204 }],
          defaultServicePointId: 201,
        }
      : { isAssigned: false, assignments: [], defaultServicePointId: null },
    isError: false,
  } as never);
  vi.mocked(useDiagnosticQueueBoard).mockReturnValue({
    data: { entries },
    isError: queueError,
  } as never);
  vi.mocked(useDiagnosticOrdersForReview).mockReturnValue({
    data: { summary: { pendingConfirmationCount: orderCount } },
    isError: orderError,
  } as never);
  vi.mocked(useDiagnosticOrdersForResultEntry).mockReturnValue({
    data: { summary: { readyForResultEntryCount: resultCount } },
    isError: resultError,
  } as never);
}

describe('useDiagnosticNavBadges', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAuthStore.setState({ isAuthenticated: true, user: null });
  });

  it('đếm lượt đang hoạt động tại phòng tôi, phiếu chờ xác nhận và phiếu chờ nhập', () => {
    setQueries();

    const { result } = renderHook(() => useDiagnosticNavBadges());

    expect(result.current).toEqual({ myRoomQueue: 3, orderReview: 3, resultEntry: 5 });
    expect(useDiagnosticQueueBoard).toHaveBeenCalledWith(
      { servicePointId: '201', limit: 100 },
      true,
    );
  });

  it('không có số cho badge phòng tôi khi chưa phân công và không gọi board', () => {
    setQueries({ assigned: false, entries: [] });

    const { result } = renderHook(() => useDiagnosticNavBadges());

    expect(result.current.myRoomQueue).toBeUndefined();
    expect(useDiagnosticQueueBoard).toHaveBeenCalledWith(undefined, false);
  });

  it('không hiện badge khi query lỗi thay vì hiển thị số bịa', () => {
    setQueries({ queueError: true, orderError: true, resultError: true });

    const { result } = renderHook(() => useDiagnosticNavBadges());

    expect(result.current).toEqual({
      myRoomQueue: undefined,
      orderReview: undefined,
      resultEntry: undefined,
    });
  });
});

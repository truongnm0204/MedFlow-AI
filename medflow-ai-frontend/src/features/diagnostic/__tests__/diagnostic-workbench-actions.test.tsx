import { fireEvent, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { queueMock, renderWorkbench } from './workbench-test-fixtures';

vi.mock('../hooks/use-diagnostic-workbench-queue', () => ({
  useDiagnosticWorkbenchQueue: vi.fn(),
}));
vi.mock('../hooks/use-diagnostic-workbench-case', () => ({
  useDiagnosticWorkbenchCase: vi.fn(),
}));
vi.mock('../hooks/use-diagnostic-nav-badges', () => ({
  useDiagnosticNavBadges: () => ({}),
}));
vi.mock('@/features/appointment/hooks/use-visit-timeline', () => ({
  useVisitTimelineQuery: () => ({
    data: {
      visitCode: 'VIS-1',
      stages: [{ code: 'S1', label: 'Bước lộ trình', state: 'CURRENT' }],
    },
    isPending: false,
    isError: false,
  }),
}));

describe('DiagnosticWorkbenchPage — tab duyệt và thao tác phụ', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('groups secondary actions inside the Khác menu', () => {
    renderWorkbench(queueMock());
    fireEvent.click(screen.getByRole('button', { name: 'Khác' }));
    const menu = screen.getByRole('menu', { name: 'Thao tác khác' });
    expect(within(menu).getByText('Qua lượt')).toBeInTheDocument();
    expect(within(menu).getByText('Từ chối / không thực hiện')).toBeInTheDocument();
    expect(within(menu).getByText('In phiếu chỉ định')).toBeInTheDocument();
    expect(within(menu).getByText('Xem kết quả cũ')).toBeInTheDocument();
    expect(within(menu).getByText('Chuyển phòng (Điều phối)')).toBeInTheDocument();
    expect(within(menu).getByText('Backfill sớm')).toBeInTheDocument();
  });

  it('hides the Chờ tôi duyệt tab without result-write permission', () => {
    renderWorkbench(queueMock());
    expect(screen.queryByTestId('queue-tab-verify')).not.toBeInTheDocument();
  });

  it('shows the Chờ tôi duyệt tab with permission and a real empty state', () => {
    renderWorkbench(
      queueMock({
        activeTab: 'verify',
        canWriteResult: true,
        tabs: [
          { id: 'ready', label: 'Sẵn sàng', count: 1 },
          { id: 'verify', label: 'Chờ tôi duyệt', count: 0 },
        ],
      }),
    );
    expect(screen.getByTestId('queue-tab-verify')).toBeInTheDocument();
    expect(screen.getByTestId('workbench-verify-empty')).toHaveTextContent(
      'Không có kết quả nào đang chờ bạn duyệt.',
    );
  });

  it('opens the patient journey drawer with the diagnostic strip and full timeline link', () => {
    renderWorkbench(queueMock());
    fireEvent.click(screen.getByRole('button', { name: 'Xem lộ trình' }));
    const drawer = screen.getByTestId('patient-drawer');
    expect(drawer).toHaveTextContent('Bước lộ trình');
    expect(screen.getByTestId('workbench-journey-timeline-link')).toHaveAttribute(
      'href',
      '/visits/VIS-1/timeline',
    );
  });
});

import { fireEvent, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { caseState, queueMock, renderWorkbench } from './workbench-test-fixtures';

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

describe('DiagnosticWorkbenchPage — ca đang làm', () => {
  beforeEach(() => {
    caseState.disabledReason = null;
    vi.clearAllMocks();
  });

  it('renders exactly one current stepper step and switches the case panel without changing route', () => {
    renderWorkbench(queueMock());
    expect(screen.getByTestId('workbench-step-start')).toHaveAttribute('data-state', 'CURRENT');
    expect(
      document.querySelectorAll('[data-testid^="workbench-step-"][data-state="CURRENT"]'),
    ).toHaveLength(1);
    expect(screen.getByTestId('workbench-case-header')).toHaveTextContent('Nguyễn Văn A');

    fireEvent.click(screen.getByTestId('workbench-row-QE-2'));
    expect(screen.getByTestId('workbench-case-header')).toHaveTextContent('Trần Thị B');
    expect(screen.getByTestId('location-probe')).toHaveTextContent('/diagnostic/workbench');
  });

  it('shows the BE disabled reason under the primary action', () => {
    caseState.disabledReason = 'Chưa thanh toán phí cận lâm sàng.';
    renderWorkbench(queueMock());
    expect(screen.getByTestId('next-action-disabled-reason')).toHaveTextContent(
      'Chưa thanh toán phí cận lâm sàng.',
    );
  });

  it('renders the patient header with ticket, service, room and extra-order source', () => {
    renderWorkbench(queueMock());
    const header = screen.getByTestId('workbench-case-header');
    expect(header).toHaveTextContent('A001');
    expect(header).toHaveTextContent('Xét nghiệm máu');
    expect(header).toHaveTextContent('Phòng XN 1');
    expect(header).toHaveTextContent('BS. Lê');
  });
});

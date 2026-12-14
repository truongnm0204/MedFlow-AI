import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useAuthStore } from '@/features/auth/store/auth.store';

import { DiagnosticSidebar } from '../components/diagnostic-sidebar';
import { WorkbenchStepper } from '../components/workbench/workbench-stepper';
import { useDiagnosticNavBadges } from '../hooks/use-diagnostic-nav-badges';
import type { DiagnosticQueueEntryItemDto } from '../types/diagnostic.types';

vi.mock('../hooks/use-diagnostic-nav-badges', () => ({
  useDiagnosticNavBadges: vi.fn(() => ({})),
}));

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location-probe">{location.pathname}</div>;
}

const NAV_ROUTES: Array<[label: string, href: string]> = [
  ['Bàn CLS', '/diagnostic/workbench'],
  ['Xác nhận chỉ định', '/diagnostic/orders/review'],
  ['Điều phối hàng đợi', '/diagnostic/queue'],
];

function renderSidebar(initialEntry = '/diagnostic/workbench') {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <DiagnosticSidebar />
      <LocationProbe />
    </MemoryRouter>,
  );
}

function loginAs(permissions: string[]) {
  useAuthStore.setState({
    isAuthenticated: true,
    user: {
      id: 304,
      email: 'diagnostic@medflow.vn',
      fullName: 'CN. Lê Hoàng Minh',
      staffCode: 'DIAG-009',
      roles: ['DIAGNOSTIC_STAFF'],
      permissions,
      patientCode: null,
    },
  });
}

describe('DiagnosticSidebar navigation', () => {
  beforeEach(() => {
    vi.mocked(useDiagnosticNavBadges).mockReturnValue({});
    useAuthStore.setState({ isAuthenticated: true, user: null });
  });

  it.each(NAV_ROUTES)('navigates "%s" to %s', (label, href) => {
    loginAs(['QUEUE_MANAGE']);
    renderSidebar();

    const item = screen.getByRole('button', { name: label });
    fireEvent.click(item);

    expect(screen.getByTestId('location-probe')).toHaveTextContent(href);
    expect(screen.getByRole('button', { name: label })).toHaveAttribute('aria-current', 'page');
  });

  it('groups items into Bàn làm việc / Điều phối toàn khoa', () => {
    loginAs(['QUEUE_MANAGE']);
    renderSidebar();

    expect(screen.getByRole('group', { name: 'Bàn làm việc' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Điều phối toàn khoa' })).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Tiếp nhận' })).not.toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Kết quả' })).not.toBeInTheDocument();
  });

  it('ẩn nhóm Điều phối toàn khoa khi không có quyền điều phối', () => {
    loginAs(['DIAGNOSTIC_RESULT_WRITE']);
    renderSidebar();

    expect(screen.queryByRole('group', { name: 'Điều phối toàn khoa' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Điều phối hàng đợi' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Bàn CLS' })).toBeInTheDocument();
  });

  it('hiện badge khi số đếm > 0 và ẩn badge khi 0 hoặc lỗi', () => {
    vi.mocked(useDiagnosticNavBadges).mockReturnValue({
      myRoomQueue: 4,
      orderReview: 0,
      resultEntry: 2,
    });
    loginAs(['QUEUE_MANAGE']);
    renderSidebar();

    expect(screen.getByTestId('diagnostic-nav-badge-workbench')).toHaveTextContent('4');
    expect(screen.queryByTestId('diagnostic-nav-badge-results')).not.toBeInTheDocument();
    expect(screen.queryByTestId('diagnostic-nav-badge-orders')).not.toBeInTheDocument();
  });

  it('ẩn badge khi hook trả undefined do lỗi query', () => {
    vi.mocked(useDiagnosticNavBadges).mockReturnValue({
      myRoomQueue: undefined,
      orderReview: undefined,
      resultEntry: undefined,
    });
    loginAs(['QUEUE_MANAGE']);
    renderSidebar();

    expect(screen.queryByTestId('diagnostic-nav-badge-workbench')).not.toBeInTheDocument();
    expect(screen.queryByTestId('diagnostic-nav-badge-orders')).not.toBeInTheDocument();
    expect(screen.queryByTestId('diagnostic-nav-badge-results')).not.toBeInTheDocument();
  });

  it('highlights the nav item matching the current URL', () => {
    loginAs(['QUEUE_MANAGE']);
    renderSidebar('/diagnostic/workbench');

    expect(screen.getByRole('button', { name: 'Bàn CLS' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('button', { name: 'Điều phối hàng đợi' })).not.toHaveAttribute(
      'aria-current',
    );
  });

  it('hiện badge orderReview trên Xác nhận chỉ định khi > 0 (#1041)', () => {
    vi.mocked(useDiagnosticNavBadges).mockReturnValue({
      myRoomQueue: 1,
      orderReview: 3,
      resultEntry: 0,
    });
    loginAs(['QUEUE_MANAGE']);
    renderSidebar('/diagnostic/orders/review');

    expect(screen.getByRole('button', { name: 'Xác nhận chỉ định' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(screen.getByTestId('diagnostic-nav-badge-orders')).toHaveTextContent('3');
  });

  it('renders quick link to /diagnostic/orders/:code/review on WorkbenchStepper when order is ORDERED (#1041)', () => {
    render(
      <MemoryRouter>
        <WorkbenchStepper
          step="call"
          primary={{ kind: 'call', label: 'Gọi bệnh nhân' }}
          disabledReason="Phiếu chỉ định cận lâm sàng chưa được xác nhận."
          busy={false}
          onPrimary={vi.fn()}
          entry={
            {
              orderCode: 'DIA-202612-0013',
              orderStatus: 'ORDERED',
            } as DiagnosticQueueEntryItemDto
          }
          canReassign={false}
          hasResult={false}
          onMissedTurn={vi.fn()}
          onCancel={vi.fn()}
          onRestore={vi.fn()}
          onPrint={vi.fn()}
          onViewResult={vi.fn()}
        />
      </MemoryRouter>,
    );

    const link = screen.getByRole('link', { name: /Mở trang xác nhận chỉ định/i });
    expect(link).toHaveAttribute('href', '/diagnostic/orders/DIA-202612-0013/review');
  });

  it('hiển thị và điều hướng Phiếu hẹn trả KQ (/diagnostic/return-schedules) khi có quyền VISIT_RETURN_SCHEDULE (#1063)', () => {
    loginAs(['QUEUE_MANAGE', 'VISIT_RETURN_SCHEDULE']);
    renderSidebar();

    const item = screen.getByRole('button', { name: 'Phiếu hẹn trả KQ' });
    fireEvent.click(item);
    expect(screen.getByTestId('location-probe')).toHaveTextContent('/diagnostic/return-schedules');
  });
});

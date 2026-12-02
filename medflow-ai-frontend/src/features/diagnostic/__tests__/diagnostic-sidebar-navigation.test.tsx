import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useAuthStore } from '@/features/auth/store/auth.store';

import { DiagnosticSidebar } from '../components/diagnostic-sidebar';
import { useDiagnosticNavBadges } from '../hooks/use-diagnostic-nav-badges';

vi.mock('../hooks/use-diagnostic-nav-badges', () => ({
  useDiagnosticNavBadges: vi.fn(() => ({})),
}));

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location-probe">{location.pathname}</div>;
}

const NAV_ROUTES: Array<[label: string, href: string]> = [
  ['Hàng đợi phòng tôi', '/diagnostic/my-room-queue'],
  ['Chỉ định chờ xác nhận', '/diagnostic/orders'],
  ['Tiếp nhận BN', '/diagnostic/orders/receive'],
  ['Nhập & trả kết quả', '/diagnostic/results'],
  ['Phiếu hẹn trả', '/diagnostic/return-schedules'],
  ['Điều phối hàng đợi', '/diagnostic/queue'],
];

function renderSidebar(initialEntry = '/diagnostic/my-room-queue') {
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

  it('groups items into Việc của tôi / Tiếp nhận / Kết quả / Điều phối toàn khoa', () => {
    loginAs(['QUEUE_MANAGE']);
    renderSidebar();

    expect(screen.getByRole('group', { name: 'Việc của tôi' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Tiếp nhận' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Kết quả' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Điều phối toàn khoa' })).toBeInTheDocument();
    expect(screen.getByText('Điều phối toàn khoa')).toBeInTheDocument();
  });

  it('ẩn nhóm Điều phối toàn khoa khi không có quyền điều phối', () => {
    loginAs(['DIAGNOSTIC_RESULT_WRITE']);
    renderSidebar();

    expect(screen.queryByRole('group', { name: 'Điều phối toàn khoa' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Điều phối hàng đợi' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Hàng đợi phòng tôi' })).toBeInTheDocument();
  });

  it('hiện badge khi số đếm > 0 và ẩn badge khi 0 hoặc lỗi', () => {
    vi.mocked(useDiagnosticNavBadges).mockReturnValue({
      myRoomQueue: 4,
      orderReview: 0,
      resultEntry: 2,
    });
    loginAs(['QUEUE_MANAGE']);
    renderSidebar();

    expect(screen.getByTestId('diagnostic-nav-badge-my-room-queue')).toHaveTextContent('4');
    expect(screen.getByTestId('diagnostic-nav-badge-results')).toHaveTextContent('2');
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

    expect(screen.queryByTestId('diagnostic-nav-badge-my-room-queue')).not.toBeInTheDocument();
    expect(screen.queryByTestId('diagnostic-nav-badge-orders')).not.toBeInTheDocument();
    expect(screen.queryByTestId('diagnostic-nav-badge-results')).not.toBeInTheDocument();
  });

  it('highlights the nav item matching the current URL', () => {
    loginAs(['QUEUE_MANAGE']);
    renderSidebar('/diagnostic/results/DIA-202611-0061');

    expect(screen.getByRole('button', { name: 'Nhập & trả kết quả' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(screen.getByRole('button', { name: 'Hàng đợi phòng tôi' })).not.toHaveAttribute(
      'aria-current',
    );
  });
});

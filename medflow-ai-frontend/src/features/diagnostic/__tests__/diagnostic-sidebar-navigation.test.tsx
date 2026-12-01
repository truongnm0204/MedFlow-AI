import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';

import { useAuthStore } from '@/features/auth/store/auth.store';

import { DiagnosticSidebar } from '../components/diagnostic-sidebar';

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location-probe">{location.pathname}</div>;
}

const NAV_ROUTES: Array<[label: string, href: string]> = [
  ['Tổng quan cận lâm sàng', '/diagnostic'],
  ['Chỉ định chờ xác nhận', '/diagnostic/orders'],
  ['Hàng đợi thực hiện CLS', '/diagnostic/queue'],
  ['Thực hiện kỹ thuật', '/diagnostic/execution'],
  ['Nhập & trả kết quả', '/diagnostic/results'],
  ['Phiếu hẹn trả kết quả', '/diagnostic/return-schedules'],
];

function renderSidebar(initialEntry = '/diagnostic') {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <DiagnosticSidebar />
      <LocationProbe />
    </MemoryRouter>,
  );
}

describe('DiagnosticSidebar navigation', () => {
  beforeEach(() => {
    useAuthStore.setState({ isAuthenticated: true, user: null });
  });

  it.each(NAV_ROUTES)('navigates "%s" to %s', (label, href) => {
    renderSidebar();

    const item = screen.getByRole('button', { name: label });
    fireEvent.click(item);

    expect(screen.getByTestId('location-probe')).toHaveTextContent(href);
    expect(screen.getByRole('button', { name: label })).toHaveAttribute('aria-current', 'page');
  });

  it('highlights the nav item matching the current URL', () => {
    renderSidebar('/diagnostic/execution/DIA-202611-0061');

    expect(screen.getByRole('button', { name: 'Thực hiện kỹ thuật' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(screen.getByRole('button', { name: 'Tổng quan cận lâm sàng' })).not.toHaveAttribute(
      'aria-current',
    );
  });
});

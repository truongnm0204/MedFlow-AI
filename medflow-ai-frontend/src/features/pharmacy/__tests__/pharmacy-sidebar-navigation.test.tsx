import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';

import { useAuthStore } from '@/features/auth/store/auth.store';

import { PharmacySidebar } from '../components/pharmacy-sidebar';

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location-probe">{location.pathname}</div>;
}

const NAV_ROUTES: Array<[label: string, href: string]> = [
  ['Tổng quan nhà thuốc', '/pharmacy'],
  ['Tra cứu đơn thuốc', '/pharmacy/prescriptions'],
  ['Soạn thuốc & lô FEFO', '/pharmacy/prepare'],
  ['Xác nhận cấp phát', '/pharmacy/dispense'],
];

function renderSidebar(initialEntry = '/pharmacy') {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <PharmacySidebar />
      <LocationProbe />
    </MemoryRouter>,
  );
}

describe('PharmacySidebar navigation', () => {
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
    renderSidebar('/pharmacy/prepare/RX-2610-014');

    expect(screen.getByRole('button', { name: 'Soạn thuốc & lô FEFO' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(screen.getByRole('button', { name: 'Tổng quan nhà thuốc' })).not.toHaveAttribute(
      'aria-current',
    );
  });
});

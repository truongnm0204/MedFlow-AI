import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';

import { useAuthStore } from '@/features/auth/store/auth.store';

import { DoctorSidebar } from '../components/doctor-sidebar';

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location-probe">{location.pathname}</div>;
}

const NAV_ROUTES: Array<[label: string, href: string]> = [
  ['Tổng quan bàn khám', '/doctor'],
  ['Bàn khám', '/doctor/workbench'],
  ['Lịch làm việc', '/doctor/schedule'],
  ['KPI bàn khám', '/doctor/kpi'],
  ['Hồ sơ bệnh án', '/doctor/medical-history'],
  ['Thông tin cá nhân', '/doctor/profile'],
];

function renderSidebar(initialEntry = '/doctor') {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <DoctorSidebar />
      <LocationProbe />
    </MemoryRouter>,
  );
}

describe('DoctorSidebar navigation', () => {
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

  it('highlights Bàn khám on the workbench route', () => {
    renderSidebar('/doctor/workbench?visit=VIS-2026-0001');

    expect(screen.getByRole('button', { name: 'Bàn khám' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(screen.getByRole('button', { name: 'Tổng quan bàn khám' })).not.toHaveAttribute(
      'aria-current',
    );
  });
});

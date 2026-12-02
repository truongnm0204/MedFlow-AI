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
  ['Lịch làm việc', '/doctor/schedule'],
  ['Hàng đợi phân công', '/doctor/assigned-queue'],
  ['KPI bàn khám', '/doctor/kpi'],
  ['Khám lâm sàng & EMR', '/doctor/consultation'],
  ['Chỉ định & Kết quả CLS', '/doctor/diagnostic-results'],
  ['Kê đơn thuốc điện tử', '/doctor/prescriptions/new'],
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

  it('highlights the nav item matching the current URL, including nested detail routes', () => {
    renderSidebar('/doctor/consultation/VIS-2026-0001');

    expect(screen.getByRole('button', { name: 'Khám lâm sàng & EMR' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(screen.getByRole('button', { name: 'Tổng quan bàn khám' })).not.toHaveAttribute(
      'aria-current',
    );
  });
});

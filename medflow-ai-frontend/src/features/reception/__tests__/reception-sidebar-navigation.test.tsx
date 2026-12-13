import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';

import { useAuthStore } from '@/features/auth/store/auth.store';

import { ReceptionSidebar } from '../components/reception-sidebar';

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location-probe">{location.pathname}</div>;
}

const NAV_ROUTES: Array<[label: string, href: string]> = [
  ['Tổng quan quầy tiếp đón', '/reception'],
  ['Check-in & Tiếp nhận', '/reception/dashboard'],
  ['Hàng đợi khám', '/reception/queue'],
  ['KPI tiếp đón', '/reception/kpi'],
  ['Hồ sơ bệnh nhân', '/reception/patients'],
  ['Xác minh hồ sơ', '/reception/identity-claims'],
  ['Lịch hẹn hôm nay', '/reception/appointments'],
  ['Rà soát lượt chưa hoàn tất', '/reception/visit-review'],
];

function renderSidebar(initialEntry = '/reception') {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <ReceptionSidebar />
      <LocationProbe />
    </MemoryRouter>,
  );
}

describe('ReceptionSidebar navigation', () => {
  beforeEach(() => {
    useAuthStore.setState({
      isAuthenticated: true,
      user: {
        id: 30,
        email: 'rec@medflow.test',
        fullName: 'Lễ tân',
        roles: ['RECEPTION'],
        patientCode: null,
        staffCode: 'STF-030',
        permissions: ['PATIENT_IDENTITY_VERIFY'],
      },
    });
  });

  it.each(NAV_ROUTES)('navigates "%s" to %s', (label, href) => {
    renderSidebar();

    const item = screen.getByRole('button', { name: label });
    fireEvent.click(item);

    expect(screen.getByTestId('location-probe')).toHaveTextContent(href);
    expect(screen.getByRole('button', { name: label })).toHaveAttribute('aria-current', 'page');
  });

  it('highlights the nav item matching the current URL', () => {
    renderSidebar('/reception/queue');

    expect(screen.getByRole('button', { name: 'Hàng đợi khám' })).toHaveAttribute(
      'aria-current',
      'page',
    );
  });

  it('keeps check-in, patient records and appointments on distinct routes', () => {
    renderSidebar();

    fireEvent.click(screen.getByRole('button', { name: 'Check-in & Tiếp nhận' }));
    expect(screen.getByTestId('location-probe')).toHaveTextContent('/reception/dashboard');

    fireEvent.click(screen.getByRole('button', { name: 'Hồ sơ bệnh nhân' }));
    expect(screen.getByTestId('location-probe')).toHaveTextContent('/reception/patients');
    expect(screen.getByRole('button', { name: 'Hồ sơ bệnh nhân' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(screen.getByRole('button', { name: 'Check-in & Tiếp nhận' })).not.toHaveAttribute(
      'aria-current',
    );

    fireEvent.click(screen.getByRole('button', { name: 'Lịch hẹn hôm nay' }));
    expect(screen.getByTestId('location-probe')).toHaveTextContent('/reception/appointments');
    expect(screen.getByRole('button', { name: 'Lịch hẹn hôm nay' })).toHaveAttribute(
      'aria-current',
      'page',
    );
  });
});

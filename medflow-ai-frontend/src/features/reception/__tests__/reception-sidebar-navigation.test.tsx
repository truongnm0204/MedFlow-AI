import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';

import { useAuthStore } from '@/features/auth/store/auth.store';

import { ReceptionSidebar } from '../components/reception-sidebar';

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location-probe">{`${location.pathname}${location.search}`}</div>;
}

const NAV_ROUTES: Array<[label: string, href: string]> = [
  ['Tổng quan quầy tiếp đón', '/reception'],
  ['Check-in & Tiếp nhận', '/reception/patients?view=check-in&tab=HAS_APPOINTMENT'],
  ['Hàng đợi khám', '/reception/queue'],
  ['KPI tiếp đón', '/reception/kpi'],
  ['Hồ sơ bệnh nhân', '/reception/patients?view=patients&tab=ALL'],
  ['Xác minh hồ sơ', '/reception/identity-claims'],
  ['Lịch hẹn hôm nay', '/reception/patients?view=appointments&tab=HAS_APPOINTMENT'],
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

  it('keeps check-in, patient records and appointments distinct when they share a URL', () => {
    renderSidebar();

    fireEvent.click(screen.getByRole('button', { name: 'Hồ sơ bệnh nhân' }));
    expect(screen.getByRole('button', { name: 'Hồ sơ bệnh nhân' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(screen.getByRole('button', { name: 'Check-in & Tiếp nhận' })).not.toHaveAttribute(
      'aria-current',
    );

    fireEvent.click(screen.getByRole('button', { name: 'Lịch hẹn hôm nay' }));
    expect(screen.getByRole('button', { name: 'Lịch hẹn hôm nay' })).toHaveAttribute(
      'aria-current',
      'page',
    );
  });

  it('highlights the active nav item from ?view= query param on direct load or refresh', () => {
    renderSidebar('/reception/patients?view=appointments&tab=HAS_APPOINTMENT');

    expect(screen.getByRole('button', { name: 'Lịch hẹn hôm nay' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(screen.getByRole('button', { name: 'Check-in & Tiếp nhận' })).not.toHaveAttribute(
      'aria-current',
    );
  });
});

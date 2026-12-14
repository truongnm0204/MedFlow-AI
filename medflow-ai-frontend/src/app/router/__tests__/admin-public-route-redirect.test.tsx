import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AppRouter } from '@/app/router/app-router';
import { useAuthStore } from '@/features/auth/store/auth.store';
import { apiClient } from '@/shared/lib/axios';

vi.mock('@/features/home/pages/home-page', () => ({
  HomePage: () => <div>PUBLIC HOME PAGE</div>,
}));
vi.mock('@/features/appointment/pages/doctor-search-page', () => ({
  DoctorSearchPage: () => <div>DOCTOR SEARCH PAGE</div>,
}));
vi.mock('@/features/appointment/pages/examination-service-catalog-page', () => ({
  ExaminationServiceCatalogPage: () => <div>SERVICE CATALOG PAGE</div>,
}));
vi.mock('@/features/appointment/pages/booking-entry-page', () => ({
  BookingEntryPage: () => <div>BOOKING ENTRY PAGE</div>,
}));
vi.mock('@/features/hospital-admin/pages/hospital-admin-dashboard-page', () => ({
  HospitalAdminDashboardPage: () => <div>HOSPITAL ADMIN DASHBOARD</div>,
}));
vi.mock('@/features/system-admin/pages/system-admin-dashboard-page', () => ({
  SystemAdminDashboardPage: () => <div>SYSTEM ADMIN DASHBOARD</div>,
}));

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location-probe">{location.pathname + location.search}</div>;
}

function renderAt(path: string) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[path]}>
        <AppRouter />
        <LocationProbe />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('Admin redirect away from Home, Doctors, Services & Booking routes', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
    vi.spyOn(apiClient, 'get').mockResolvedValue({ data: {} });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each(['/', '/doctors', '/doctors/1', '/services', '/services/1', '/booking'])(
    'HOSPITAL_ADMIN mở %s → tự động chuyển vào /hospital-admin',
    async (entry) => {
      useAuthStore.setState({
        isAuthenticated: true,
        user: {
          id: 100,
          email: 'hospital.admin@medflow.test',
          fullName: 'Quản trị cơ sở',
          roles: ['HOSPITAL_ADMIN'],
          patientCode: null,
          staffCode: 'ADM-100',
        },
        accessToken: 'tok',
        refreshToken: 'rtok',
      });

      renderAt(entry);

      expect(await screen.findByText('HOSPITAL ADMIN DASHBOARD')).toBeInTheDocument();
      await waitFor(() => {
        expect(screen.getByTestId('location-probe')).toHaveTextContent(/^\/hospital-admin$/);
      });
    },
  );

  it.each(['/', '/doctors', '/services', '/appointment/doctors', '/appointment/services'])(
    'SYSTEM_ADMIN mở %s → tự động chuyển vào /system-admin',
    async (entry) => {
      useAuthStore.setState({
        isAuthenticated: true,
        user: {
          id: 101,
          email: 'system.admin@medflow.test',
          fullName: 'Quản trị hệ thống',
          roles: ['SYSTEM_ADMIN'],
          patientCode: null,
          staffCode: 'SYS-101',
        },
        accessToken: 'tok',
        refreshToken: 'rtok',
      });

      renderAt(entry);

      expect(await screen.findByText('SYSTEM ADMIN DASHBOARD')).toBeInTheDocument();
      await waitFor(() => {
        expect(screen.getByTestId('location-probe')).toHaveTextContent(/^\/system-admin$/);
      });
    },
  );

  it('Guest và PATIENT vẫn vào được /, /doctors và /services bình thường', async () => {
    useAuthStore.setState({
      isAuthenticated: false,
      user: null,
      accessToken: null,
      refreshToken: null,
    });
    const g = renderAt('/');
    expect(screen.getByText('PUBLIC HOME PAGE')).toBeInTheDocument();
    g.unmount();

    useAuthStore.setState({
      isAuthenticated: true,
      user: {
        id: 102,
        email: 'patient@medflow.test',
        fullName: 'Bệnh nhân',
        roles: ['PATIENT'],
        patientCode: 'PAT-102',
      },
      accessToken: 'tok',
      refreshToken: 'rtok',
    });
    const d = renderAt('/doctors');
    expect(await screen.findByText('DOCTOR SEARCH PAGE')).toBeInTheDocument();
    d.unmount();

    renderAt('/services');
    expect(await screen.findByText('SERVICE CATALOG PAGE')).toBeInTheDocument();
  });
});

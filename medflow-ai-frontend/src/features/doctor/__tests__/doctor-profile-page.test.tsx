import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useAuthStore } from '@/features/auth/store/auth.store';

import * as doctorScheduleApi from '../api/doctor-schedule.api';
import { DoctorProfilePage } from '../pages/doctor-profile-page';
import type { DoctorProfileDto } from '../types/doctor-schedule.types';

const PROFILE: DoctorProfileDto = {
  userId: 21,
  doctorId: 9,
  doctorCode: 'DOC-999',
  staffCode: 'STF-999',
  fullName: 'BS. Trần Minh Anh',
  professionalTitle: 'ThS.BS',
  specialtyName: 'Tim mạch',
  departmentName: 'Khoa Tim mạch',
  roomCode: 'P.305',
  roomName: 'Phòng khám Tim mạch 305',
  phone: '0912 345 678',
  email: 'bs.anh@medflow.test',
  licenseNumber: 'CCHN-12345',
  hospitalName: 'Bệnh viện MedFlow',
  yearsOfExperience: 9,
  bio: 'Phụ trách khám tim mạch ngoại trú.',
};

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/doctor/profile']}>
        <DoctorProfilePage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('DoctorProfilePage', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    useAuthStore.setState({
      user: {
        id: 21,
        email: 'bs.anh@medflow.test',
        fullName: 'BS. Trần Minh Anh',
        roles: ['DOCTOR'],
        patientCode: null,
        staffCode: 'STF-999',
      },
      accessToken: 'tok',
      refreshToken: 'rtok',
      isAuthenticated: true,
    });
  });

  it('renders read-only profile fields and disables edit because the update contract is not final', async () => {
    vi.spyOn(doctorScheduleApi, 'fetchDoctorProfile').mockResolvedValue(PROFILE);

    renderPage();

    expect(screen.getByRole('heading', { name: 'Thông tin cá nhân bác sĩ' })).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByText('CCHN-12345')).toBeInTheDocument();
    });

    expect(screen.getAllByText('BS. Trần Minh Anh').length).toBeGreaterThan(0);
    expect(screen.getByText('ThS.BS')).toBeInTheDocument();
    expect(screen.getByText('Tim mạch')).toBeInTheDocument();
    expect(screen.getAllByText('Khoa Tim mạch').length).toBeGreaterThan(0);
    expect(screen.getByText('P.305 – Phòng khám Tim mạch 305')).toBeInTheDocument();
    expect(screen.getByText('DOC-999')).toBeInTheDocument();
    expect(screen.getByText('0912 345 678')).toBeInTheDocument();
    expect(screen.getByText('bs.anh@medflow.test')).toBeInTheDocument();
    expect(screen.getByText('Chỉ đọc')).toBeInTheDocument();
    expect(screen.getByText(/Hợp đồng cập nhật hồ sơ/)).toBeInTheDocument();

    expect(screen.getByRole('button', { name: /Chỉnh sửa hồ sơ/ })).toBeDisabled();
    expect(screen.queryByText(/chưa sẵn sàng/)).not.toBeInTheDocument();
  });

  it('falls back to the mock profile and warns when the provisional endpoint is unavailable', async () => {
    vi.spyOn(doctorScheduleApi, 'fetchDoctorProfile').mockRejectedValue(new Error('404 Not Found'));
    useAuthStore.setState({
      user: {
        id: 21,
        email: 'bs.fallback@medflow.test',
        fullName: 'BS. Hồ Sơ Mẫu',
        roles: ['DOCTOR'],
        patientCode: null,
        staffCode: 'STF-FB',
      },
    });

    renderPage();

    await waitFor(() => {
      expect(screen.getAllByText(/GET \/doctor\/me\/profile/).length).toBeGreaterThan(0);
    });
    expect(screen.getAllByText('BS. Hồ Sơ Mẫu').length).toBeGreaterThan(0);
    expect(screen.getByText('bs.fallback@medflow.test')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Chỉnh sửa hồ sơ/ })).toBeDisabled();
  });
});

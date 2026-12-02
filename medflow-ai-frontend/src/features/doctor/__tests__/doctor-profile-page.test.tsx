import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useAuthStore } from '@/features/auth/store/auth.store';

import * as doctorScheduleApi from '../api/doctor-schedule.api';
import { DoctorProfilePage } from '../pages/doctor-profile-page';
import type { DoctorProfileDto } from '../types/doctor-schedule.types';

const PROFILE: DoctorProfileDto = {
  doctorId: 9,
  userId: 21,
  doctorCode: 'DOC-999',
  staffCode: 'STF-999',
  fullName: 'Trần Minh Anh',
  displayName: 'ThS.BS Trần Minh Anh',
  professionalTitle: 'ThS.BS',
  qualificationsSummary: 'Thạc sĩ Y học, chuyên ngành Tim mạch',
  specialtyCode: 'SP-CARDIO',
  specialtyName: 'Tim mạch',
  departmentId: 4,
  departmentName: 'Khoa Tim mạch',
  hospitalCode: 'HOS-MF',
  hospitalName: 'Bệnh viện MedFlow',
  email: 'bs.anh@medflow.test',
  phone: null,
  licenseNumber: 'CCHN-12345',
  yearsOfExperience: 9,
  profileImageUrl: null,
  isActive: true,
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
        fullName: 'Trần Minh Anh',
        roles: ['DOCTOR'],
        patientCode: null,
        staffCode: 'STF-999',
      },
      accessToken: 'tok',
      refreshToken: 'rtok',
      isAuthenticated: true,
    });
  });

  it('maps every field of the merged profile contract and shows — for a null phone', async () => {
    vi.spyOn(doctorScheduleApi, 'fetchDoctorProfile').mockResolvedValue(PROFILE);

    renderPage();

    expect(screen.getByRole('heading', { name: 'Thông tin cá nhân bác sĩ' })).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByText('CCHN-12345')).toBeInTheDocument();
    });

    expect(screen.getAllByText('ThS.BS Trần Minh Anh').length).toBeGreaterThan(0);
    expect(screen.getAllByText('ThS.BS').length).toBeGreaterThan(0);
    expect(screen.getByText('Thạc sĩ Y học, chuyên ngành Tim mạch')).toBeInTheDocument();
    expect(screen.getAllByText('Tim mạch').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Khoa Tim mạch').length).toBeGreaterThan(0);
    expect(screen.getByText('DOC-999')).toBeInTheDocument();
    expect(screen.getByText('STF-999')).toBeInTheDocument();
    expect(screen.getByText('9 năm')).toBeInTheDocument();
    expect(screen.getAllByText('Bệnh viện MedFlow').length).toBeGreaterThan(0);
    expect(screen.getByText('HOS-MF')).toBeInTheDocument();
    expect(screen.getByText('bs.anh@medflow.test')).toBeInTheDocument();
    expect(screen.getByText('Đang hoạt động')).toBeInTheDocument();
    expect(screen.getByText('Chỉ đọc')).toBeInTheDocument();
    expect(screen.getByText('Hợp đồng BE đã chốt')).toBeInTheDocument();
    expect(screen.queryByText(/PROVISIONAL/)).not.toBeInTheDocument();

    const phoneRow = screen.getByText('Điện thoại').parentElement;
    expect(phoneRow).toHaveTextContent('—');

    expect(screen.getByRole('button', { name: /Chỉnh sửa hồ sơ/ })).toBeDisabled();
  });

  it('shows an error state without fallback profile data when the endpoint is unavailable', async () => {
    vi.spyOn(doctorScheduleApi, 'fetchDoctorProfile').mockRejectedValue(new Error('404 Not Found'));

    renderPage();

    await waitFor(() => {
      expect(screen.getByText('Chưa có dữ liệu hồ sơ bác sĩ')).toBeInTheDocument();
    });
    expect(screen.getByText(/GET \/doctor\/me\/profile/)).toBeInTheDocument();
    expect(screen.getByText('404 Not Found')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Thử lại' })).toBeInTheDocument();

    // Không được hiển thị hồ sơ mock/thay thế như dữ liệu thật.
    expect(screen.queryByText('DEMO-CCHN-001')).not.toBeInTheDocument();
    expect(screen.queryByText('0909 123 456')).not.toBeInTheDocument();
    expect(screen.queryByText('Chỉ đọc')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Chỉnh sửa hồ sơ/ })).not.toBeInTheDocument();
  });
});

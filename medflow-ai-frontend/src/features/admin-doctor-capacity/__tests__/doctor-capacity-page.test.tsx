import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { AxiosError, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { apiClient } from '@/shared/lib/axios';

import { DoctorCapacityPage } from '../pages/doctor-capacity-page';

vi.mock('@/shared/lib/axios', () => ({
  apiClient: {
    get: vi.fn(),
    put: vi.fn(),
  },
}));

const DOCTOR_DTO = {
  id: 42,
  doctorCode: 'DOC-0042',
  fullName: 'BS. CKI Nguyễn Văn A',
  departmentName: 'Khoa Nội',
  isActive: true,
};

function makeNotFoundError(): AxiosError {
  const config = { headers: {} } as InternalAxiosRequestConfig;
  const response: AxiosResponse = {
    data: { status: 404, title: 'Not Found' },
    status: 404,
    statusText: 'Not Found',
    headers: {},
    config,
  };
  return new AxiosError(
    'Request failed with status code 404',
    'ERR_BAD_REQUEST',
    config,
    {},
    response,
  );
}

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/admin/doctors/capacity?doctorId=DOC-0042']}>
        <DoctorCapacityPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('DoctorCapacityPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(apiClient.get).mockImplementation(async (url) => {
      if (String(url) === '/admin/doctors') {
        return { data: { data: [DOCTOR_DTO], total: 1 } };
      }
      throw makeNotFoundError();
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders an empty state when the doctor has no capacity configuration', async () => {
    renderPage();

    expect(await screen.findByText('Chưa có cấu hình công suất')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Thiết lập công suất' })).toBeInTheDocument();
    expect(apiClient.get).toHaveBeenCalledWith('/admin/doctors/42/capacity');
  });
});

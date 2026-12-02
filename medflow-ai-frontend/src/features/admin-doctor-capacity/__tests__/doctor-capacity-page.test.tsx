import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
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

const LIST_ITEM = {
  doctorId: 42,
  doctorCode: 'DOC-0042',
  doctorName: 'BS. CKI Nguyễn Văn A',
  hospitalId: 1,
  dailyPatientLimit: null,
  shiftPatientLimit: null,
  version: null,
  effectiveFrom: null,
  todayDailyUsed: null,
  todayShiftUsed: null,
  todayShiftCode: null,
};

const DETAIL = {
  ...LIST_ITEM,
  dailyPatientLimit: 40,
  shiftPatientLimit: null,
  version: 1,
  effectiveFrom: '2026-12-02T08:00:00',
  todayDailyUsed: 3,
  todayShiftUsed: 1,
  todayShiftCode: 'MORNING',
};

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
      if (String(url) === '/admin/doctor-capacities') {
        return { data: { items: [LIST_ITEM] } };
      }
      if (String(url) === '/admin/doctors/42/capacity') {
        return { data: DETAIL };
      }
      throw new Error(`Unexpected GET ${String(url)}`);
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('loads the list, preloads the requested doctor and shows today usage', async () => {
    renderPage();

    expect(await screen.findByText('Đã dùng hôm nay')).toBeInTheDocument();
    expect(screen.getByText('Đã dùng ca hiện tại')).toBeInTheDocument();
    expect(screen.getByText('Ca sáng')).toBeInTheDocument();
    expect(screen.getByText('3')).toBeInTheDocument();
    expect(screen.getByText('1')).toBeInTheDocument();

    expect(apiClient.get).toHaveBeenCalledWith('/admin/doctor-capacities');
    expect(apiClient.get).toHaveBeenCalledWith('/admin/doctors/42/capacity');
  });

  it('renders unlimited limits as "Không giới hạn" in the configuration list', async () => {
    renderPage();

    const unlimitedCells = await screen.findAllByText('Không giới hạn');
    expect(unlimitedCells.length).toBeGreaterThan(0);
    expect(screen.getByText('DOC-0042')).toBeInTheDocument();
  });
});

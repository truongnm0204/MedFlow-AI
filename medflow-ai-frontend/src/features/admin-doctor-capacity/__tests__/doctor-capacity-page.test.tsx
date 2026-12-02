import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { apiClient } from '@/shared/lib/axios';

import { DoctorCapacityPage } from '../pages/doctor-capacity-page';
import type { DoctorCapacityListItem } from '../types/capacity.types';

vi.mock('@/shared/lib/axios', () => ({
  apiClient: {
    get: vi.fn(),
    put: vi.fn(),
    delete: vi.fn(),
  },
}));

const LIST_ITEM: DoctorCapacityListItem = {
  doctorId: '42',
  doctorCode: 'DOC-0042',
  doctorName: 'BS. CKI Nguyễn Văn A',
  dailyPatientLimit: 40,
  shiftPatientLimit: 20,
  version: 1,
  effectiveFrom: '2026-12-02T08:00:00',
  todayDailyUsed: null,
  todayShiftUsed: null,
  todayShiftCode: null,
};

const DETAIL = {
  ...LIST_ITEM,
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

function mockGetWithList(item: DoctorCapacityListItem) {
  vi.mocked(apiClient.get).mockImplementation(async (url) => {
    if (String(url) === '/admin/doctor-capacities') {
      return { data: { items: [item] } };
    }
    if (String(url) === '/admin/doctors/42/capacity') {
      return { data: DETAIL };
    }
    throw new Error(`Unexpected GET ${String(url)}`);
  });
}

describe('DoctorCapacityPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetWithList(LIST_ITEM);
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
    mockGetWithList({ ...LIST_ITEM, dailyPatientLimit: null, shiftPatientLimit: null });
    renderPage();

    const unlimitedCells = await screen.findAllByText('Không giới hạn');
    expect(unlimitedCells.length).toBeGreaterThan(0);
    expect(screen.getByText('DOC-0042')).toBeInTheDocument();
  });

  it('resets to unlimited via DELETE after confirmation', async () => {
    vi.mocked(apiClient.delete).mockResolvedValueOnce({
      data: { ...DETAIL, dailyPatientLimit: null, shiftPatientLimit: null },
    });
    renderPage();

    await screen.findByText('Đã dùng hôm nay');
    expect(screen.getByText('Hiện tại: 40 BN / ngày · 20 BN / ca')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Đặt lại không giới hạn' }));
    expect(await screen.findByText('Xoá cấu hình công suất?')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Xoá cấu hình' }));

    await waitFor(() =>
      expect(apiClient.delete).toHaveBeenCalledWith('/admin/doctors/42/capacity'),
    );
    expect(
      await screen.findByText('Hiện tại: Không giới hạn / ngày · Không giới hạn / ca'),
    ).toBeInTheDocument();
  });
});

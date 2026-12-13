import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { apiClient } from '@/shared/lib/axios';
import { formatHospitalTodayVn } from '@/shared/lib/hospital-date';

import { MOCK_DOCTORS } from '../data/doctor-search-mock';
import { DoctorSearchPage } from '../pages/doctor-search-page';

function renderDoctorSearchPage(initialEntry = '/doctors') {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
      },
    },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <DoctorSearchPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('DoctorSearchPage (SCR-APT-01)', () => {
  beforeEach(() => {
    window.scrollTo = () => {};
    vi.spyOn(apiClient, 'get').mockImplementation(async (url, config) => {
      if (url === '/hospitals') {
        return {
          data: [
            {
              id: 1,
              hospitalCode: 'HOS-DEMO-01',
              name: 'Bệnh viện MedFlow (giả lập)',
              address: 'Số 1 Đường Demo, Hà Nội',
              isActive: true,
            },
            {
              id: 2,
              hospitalCode: 'HOS-HN',
              name: 'Siêu Bệnh Viện Hà Nội',
              address: 'Mỹ Đình, Hà Nội',
              isActive: true,
            },
          ],
        };
      }
      const params = (
        config as {
          params?: {
            hospitalId?: string;
            keyword?: string;
            specialty?: string;
            degree?: string;
            hasScheduleToday?: boolean;
            hasScheduleThisWeek?: boolean;
            page?: number;
            pageSize?: number;
          };
        }
      )?.params;
      const keyword = params?.keyword?.trim().toLowerCase() ?? '';
      const specialty = params?.specialty ?? 'ALL';
      const degree = params?.degree ?? 'ALL';
      const filtered = MOCK_DOCTORS.filter((doc) => {
        if (params?.hospitalId === '2') return false;
        if (specialty !== 'ALL' && doc.specialtyId !== specialty) return false;
        if (degree !== 'ALL' && doc.title !== degree) return false;
        if (params?.hasScheduleToday && !doc.hasScheduleToday) return false;
        if (params?.hasScheduleThisWeek && !doc.hasScheduleThisWeek) return false;
        if (keyword) {
          const haystack = `${doc.name} ${doc.title} ${doc.specialty} ${doc.roleTag}`.toLowerCase();
          if (!haystack.includes(keyword)) return false;
        }
        return true;
      });
      const page = params?.page ?? 1;
      const pageSize = params?.pageSize ?? 6;
      const start = (page - 1) * pageSize;
      return {
        data: {
          items: filtered.slice(start, start + pageSize),
          total: filtered.length,
          page,
          pageSize,
          totalPages: Math.max(1, Math.ceil(filtered.length / pageSize)),
        },
      };
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders page header, breadcrumbs, search bar and initial 6 doctor cards', async () => {
    renderDoctorSearchPage();

    expect(screen.getByText('Danh bạ Bác sĩ Chuyên khoa Ngoại trú')).toBeInTheDocument();
    expect(screen.getByText('Danh bạ Bác sĩ')).toBeInTheDocument();
    expect(screen.getByText(/Cập nhật ca trực:/)).toBeInTheDocument();
    expect(screen.getByText(`Hôm nay, ${formatHospitalTodayVn()}`)).toBeInTheDocument();

    // Await async doctor cards to load
    expect(await screen.findByText('BS.CKII Trần Quốc Tuấn')).toBeInTheDocument();
    expect(screen.getByText('ThS.BS Nguyễn Thu Trang')).toBeInTheDocument();
    expect(screen.getByText('PGS.TS.BS Phạm Hoàng Long')).toBeInTheDocument();
    expect(screen.getByText('BSCKI Lê Minh Đức')).toBeInTheDocument();
    expect(screen.getByText('ThS.BS Vũ Hải Yến')).toBeInTheDocument();
    expect(screen.getByText('BSCKII Đặng Thành Nam')).toBeInTheDocument();

    // Check pagination counter
    expect(screen.getByText(/bác sĩ chuyên khoa sẵn sàng nhận lịch khám/)).toBeInTheDocument();
  });

  it('filters doctors when clicking a specialty tab', async () => {
    renderDoctorSearchPage();

    expect(await screen.findByText('BS.CKII Trần Quốc Tuấn')).toBeInTheDocument();

    const timMachTab = screen.getByRole('button', { name: 'Tim Mạch' });
    fireEvent.click(timMachTab);

    // Dr. Nguyễn Thu Trang is Tim Mạch, Dr. Trần Quốc Tuấn is Tiêu Hóa
    await waitFor(() => {
      expect(screen.queryByText('BS.CKII Trần Quốc Tuấn')).not.toBeInTheDocument();
    });
    expect(screen.getByText('ThS.BS Nguyễn Thu Trang')).toBeInTheDocument();
  });

  it('filters doctors when searching by keyword', async () => {
    renderDoctorSearchPage();

    expect(await screen.findByText('BS.CKII Trần Quốc Tuấn')).toBeInTheDocument();

    const searchInput = screen.getByPlaceholderText(
      'Tìm kiếm theo tên bác sĩ, học hàm, chuyên khoa khám bệnh...',
    );
    fireEvent.change(searchInput, { target: { value: 'Phạm Hoàng Long' } });

    const searchButton = screen.getByRole('button', { name: 'Tìm kiếm' });
    fireEvent.click(searchButton);

    await waitFor(() => {
      expect(screen.queryByText('BS.CKII Trần Quốc Tuấn')).not.toBeInTheDocument();
    });
    expect(screen.getByText('PGS.TS.BS Phạm Hoàng Long')).toBeInTheDocument();
  });

  it('filters doctors when toggling Có lịch hôm nay', async () => {
    renderDoctorSearchPage();

    expect(await screen.findByText('BS.CKII Trần Quốc Tuấn')).toBeInTheDocument();

    const todayButton = screen.getByRole('button', {
      name: /Có lịch hôm nay/i,
    });
    fireEvent.click(todayButton);

    await waitFor(() => {
      expect(screen.queryByText('ThS.BS Nguyễn Thu Trang')).not.toBeInTheDocument();
    });
    expect(screen.getByText('BS.CKII Trần Quốc Tuấn')).toBeInTheDocument();
  });

  it('shows empty state when no doctors match the search query', async () => {
    renderDoctorSearchPage();

    expect(await screen.findByText('BS.CKII Trần Quốc Tuấn')).toBeInTheDocument();

    const searchInput = screen.getByPlaceholderText(
      'Tìm kiếm theo tên bác sĩ, học hàm, chuyên khoa khám bệnh...',
    );
    fireEvent.change(searchInput, {
      target: { value: 'Không tìm thấy bác sĩ nào xyz123' },
    });

    const searchButton = screen.getByRole('button', { name: 'Tìm kiếm' });
    fireEvent.click(searchButton);

    expect(await screen.findByText('Không tìm thấy bác sĩ phù hợp')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Đặt lại toàn bộ bộ lọc' })).toBeInTheDocument();
  });

  it('resets filters when clicking Xóa tất cả bộ lọc', async () => {
    renderDoctorSearchPage();

    expect(await screen.findByText('BS.CKII Trần Quốc Tuấn')).toBeInTheDocument();

    // Apply a specialty filter
    const nhiKhoaTab = screen.getByRole('button', { name: 'Nhi Khoa' });
    fireEvent.click(nhiKhoaTab);

    await waitFor(() => {
      expect(screen.queryByText('BS.CKII Trần Quốc Tuấn')).not.toBeInTheDocument();
    });
    expect(screen.getByText('ThS.BS Vũ Hải Yến')).toBeInTheDocument();

    // Click reset
    const resetButton = screen.getByRole('button', {
      name: /Xóa tất cả bộ lọc/i,
    });
    fireEvent.click(resetButton);

    await waitFor(() => {
      expect(screen.getByText('BS.CKII Trần Quốc Tuấn')).toBeInTheDocument();
    });
  });

  it('filters doctors by hospitalId from URL and keeps hospitalId after filter reset', async () => {
    renderDoctorSearchPage('/doctors?hospitalId=2');

    expect(await screen.findByText(/Siêu Bệnh Viện Hà Nội/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Đổi cơ sở khám' })).toHaveAttribute(
      'href',
      '/booking',
    );
    expect(await screen.findByText('Không tìm thấy bác sĩ phù hợp')).toBeInTheDocument();

    expect(apiClient.get).toHaveBeenCalledWith(
      '/doctors',
      expect.objectContaining({
        params: expect.objectContaining({
          hospitalId: '2',
        }),
      }),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Nhi Khoa' }));

    await waitFor(() => {
      expect(apiClient.get).toHaveBeenCalledWith(
        '/doctors',
        expect.objectContaining({
          params: expect.objectContaining({
            hospitalId: '2',
            specialty: 'nhi-khoa',
          }),
        }),
      );
    });

    fireEvent.click(screen.getByRole('button', { name: 'Đặt lại toàn bộ bộ lọc' }));

    await waitFor(() => {
      const doctorCalls = vi
        .mocked(apiClient.get)
        .mock.calls.filter(([requestUrl]) => requestUrl === '/doctors');
      expect(doctorCalls.length).toBeGreaterThanOrEqual(3);
      const lastConfig = doctorCalls[doctorCalls.length - 1]?.[1] as {
        params?: { hospitalId?: string; specialty?: string };
      };
      expect(lastConfig?.params?.hospitalId).toBe('2');
      expect(lastConfig?.params?.specialty).toBe('ALL');
    });
  });
});

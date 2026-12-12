import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { apiClient } from '@/shared/lib/axios';

import { MOCK_EXAMINATION_SERVICES } from '../data/service-search-mock';
import { ExaminationServiceCatalogPage } from '../pages/examination-service-catalog-page';

function renderExaminationServiceCatalogPage(initialEntry = '/services') {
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
        <ExaminationServiceCatalogPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('ExaminationServiceCatalogPage (SCR-APT-03)', () => {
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
      if (url === '/examination-services') {
        const params = (
          config as {
            params?: {
              hospitalId?: string;
              query?: string;
              category?: string;
              department?: string;
              page?: number;
              pageSize?: number;
            };
          }
        )?.params;
        const query = params?.query?.trim().toLowerCase() ?? '';
        const category = params?.category ?? 'all';
        const department = params?.department ?? 'all';
        const filtered = MOCK_EXAMINATION_SERVICES.filter((srv) => {
          if (params?.hospitalId === '2') return false;
          if (category !== 'all' && srv.category !== category) return false;
          if (department !== 'all' && srv.departmentId !== department) return false;
          if (query) {
            const haystack = `${srv.name} ${srv.serviceCode} ${srv.departmentName}`.toLowerCase();
            if (!haystack.includes(query)) return false;
          }
          return true;
        });
        const page = params?.page ?? 1;
        const pageSize = params?.pageSize ?? 6;
        const start = (page - 1) * pageSize;
        return {
          data: {
            data: filtered.slice(start, start + pageSize),
            total: filtered.length,
            page,
            pageSize,
            totalPages: Math.max(1, Math.ceil(filtered.length / pageSize)),
            departments: [
              { id: 'dept-th', code: 'GI', name: 'Khoa Tiêu Hóa - Gan Mật' },
              { id: 'dept-tm', code: 'CARD', name: 'Khoa Tim Mạch' },
              { id: 'ctch', code: 'CTCH', name: 'Khoa Chẩn đoán hình ảnh 36' },
            ],
          },
        };
      }
      if (typeof url === 'string' && url.startsWith('/examination-services/')) {
        const idOrCode = decodeURIComponent(url.replace('/examination-services/', ''));
        const found = MOCK_EXAMINATION_SERVICES.find(
          (srv) => srv.id === idOrCode || srv.serviceCode.toLowerCase() === idOrCode.toLowerCase(),
        );
        return { data: found ?? null };
      }
      throw new Error(`Unexpected GET ${url}`);
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders page header, breadcrumbs, search bar and initial 6 examination services', async () => {
    renderExaminationServiceCatalogPage();

    expect(screen.getByText('Danh mục Dịch vụ')).toBeInTheDocument();
    expect(screen.getByText('Danh mục Dịch vụ Khám')).toBeInTheDocument();

    // Verify initial services appear
    expect(await screen.findByText('Khám Chuyên khoa Tiêu Hóa')).toBeInTheDocument();
    expect(screen.getByText('Khám Chuyên khoa Tim Mạch')).toBeInTheDocument();
    expect(screen.getByText('Khám Nội Tổng Quát Ban Đầu')).toBeInTheDocument();
    expect(screen.getByText('Khám Tai Mũi Họng')).toBeInTheDocument();
    expect(screen.getByText('Khám Chuyên khoa Nhi Tự Nguyện')).toBeInTheDocument();
    expect(screen.getByText('Khám Chuyên khoa Cơ Xương Khớp')).toBeInTheDocument();

    // Check pagination summary
    expect(screen.getByText(/dịch vụ khám ngoại trú/)).toBeInTheDocument();
  });

  it('filters services when selecting a category tab', async () => {
    renderExaminationServiceCatalogPage();

    expect(await screen.findByText('Khám Chuyên khoa Tiêu Hóa')).toBeInTheDocument();

    const packageTab = screen.getByRole('button', { name: 'Gói Tầm soát Toàn diện' });
    fireEvent.click(packageTab);

    // Gói khám tầm soát should appear
    expect(await screen.findByText('Gói Tầm soát Sức khỏe Toàn diện Cơ bản')).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.queryByText('Khám Chuyên khoa Tiêu Hóa')).not.toBeInTheDocument();
    });
  });

  it('filters services when typing in search bar', async () => {
    renderExaminationServiceCatalogPage();

    expect(await screen.findByText('Khám Chuyên khoa Tiêu Hóa')).toBeInTheDocument();

    const searchInput = screen.getByPlaceholderText(
      'Tìm theo tên dịch vụ khám, gói khám, bác sĩ hoặc khoa phòng...',
    );
    fireEvent.change(searchInput, { target: { value: 'Tai Mũi Họng' } });

    const searchBtn = screen.getByRole('button', { name: 'Tìm kiếm' });
    fireEvent.click(searchBtn);

    expect(await screen.findByText('Khám Tai Mũi Họng')).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.queryByText('Khám Chuyên khoa Tim Mạch')).not.toBeInTheDocument();
    });
  });

  it('opens detail modal when clicking Chi tiết dịch vụ', async () => {
    renderExaminationServiceCatalogPage();

    expect(await screen.findByText('Khám Chuyên khoa Tiêu Hóa')).toBeInTheDocument();

    const detailButtons = screen.getAllByRole('button', { name: 'Chi tiết dịch vụ' });
    fireEvent.click(detailButtons[0]);

    // Modal dialog opens
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText('MỤC ĐÍCH KHÁM & ĐỐI TƯỢNG CHỈ ĐỊNH')).toBeInTheDocument();
    expect(screen.getByText('QUY TRÌNH THĂM KHÁM TIÊU CHUẨN (4 BƯỚC)')).toBeInTheDocument();

    // Close modal
    const closeBtn = screen.getByRole('button', { name: 'Đóng / Quay lại danh mục' });
    fireEvent.click(closeBtn);

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
  });

  it('opens detail modal automatically when deep-linking to /services/:serviceId', async () => {
    const queryClient = new QueryClient({
      defaultOptions: {
        queries: {
          retry: false,
        },
      },
    });

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/services/DV-TH-01']}>
          <Routes>
            <Route path="/services/:serviceId" element={<ExaminationServiceCatalogPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText('MỤC ĐÍCH KHÁM & ĐỐI TƯỢNG CHỈ ĐỊNH')).toBeInTheDocument();
    expect(screen.getAllByText('Khám Chuyên khoa Tiêu Hóa').length).toBeGreaterThan(0);
    expect(screen.getByText('Khu Khám Ngoại trú - Tầng 2, Nhà A')).toBeInTheDocument();
  });

  it('renders dynamic department options returned by API', async () => {
    renderExaminationServiceCatalogPage();

    expect(await screen.findByText('Khám Chuyên khoa Tiêu Hóa')).toBeInTheDocument();

    const deptSelect = screen.getByLabelText('Lọc theo khoa phòng');
    expect(deptSelect).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Khoa Chẩn đoán hình ảnh 36' })).toHaveValue('ctch');
  });

  it('shows error alert with retry button when catalog API fails and recovers on retry', async () => {
    let shouldFail = true;
    vi.spyOn(apiClient, 'get').mockImplementation(async (url) => {
      if (url === '/examination-services') {
        if (shouldFail) {
          throw new Error('Network unavailable');
        }
        return {
          data: {
            data: [MOCK_EXAMINATION_SERVICES[0]],
            total: 1,
            page: 1,
            pageSize: 6,
            totalPages: 1,
            departments: [{ id: 'dept-th', code: 'GI', name: 'Khoa Tiêu Hóa - Gan Mật' }],
          },
        };
      }
      return { data: null };
    });

    renderExaminationServiceCatalogPage();

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Không thể tải danh mục dịch vụ khám');

    shouldFail = false;
    fireEvent.click(screen.getByRole('button', { name: 'Thử lại' }));

    expect(await screen.findByText('Khám Chuyên khoa Tiêu Hóa')).toBeInTheDocument();
  });

  it('filters services by hospitalId from URL and preserves hospitalId across filter changes', async () => {
    renderExaminationServiceCatalogPage('/services?hospitalId=2');

    expect(await screen.findByText(/Siêu Bệnh Viện Hà Nội/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Đổi cơ sở khám' })).toHaveAttribute(
      'href',
      '/booking',
    );
    expect(await screen.findByText('Không tìm thấy dịch vụ khám phù hợp')).toBeInTheDocument();

    expect(apiClient.get).toHaveBeenCalledWith(
      '/examination-services',
      expect.objectContaining({
        params: expect.objectContaining({
          hospitalId: '2',
        }),
      }),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Khám Nội Tổng Quát' }));

    await waitFor(() => {
      expect(apiClient.get).toHaveBeenCalledWith(
        '/examination-services',
        expect.objectContaining({
          params: expect.objectContaining({
            hospitalId: '2',
            category: 'general',
          }),
        }),
      );
    });

    fireEvent.click(screen.getByRole('button', { name: 'Đặt lại toàn bộ bộ lọc' }));

    await waitFor(() => {
      const serviceCalls = vi
        .mocked(apiClient.get)
        .mock.calls.filter(([requestUrl]) => requestUrl === '/examination-services');
      expect(serviceCalls.length).toBeGreaterThanOrEqual(3);
      const lastConfig = serviceCalls[serviceCalls.length - 1]?.[1] as {
        params?: { hospitalId?: string; category?: string };
      };
      expect(lastConfig?.params?.hospitalId).toBe('2');
      expect(lastConfig?.params?.category).toBe('all');
    });
  });
});

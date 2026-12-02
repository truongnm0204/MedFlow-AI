import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AxiosError, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { apiClient } from '@/shared/lib/axios';

import { DoctorServicePricesPage } from '../pages/doctor-service-prices-page';

vi.mock('@/shared/lib/axios', () => ({
  apiClient: {
    get: vi.fn(),
    put: vi.fn(),
  },
}));

const DOCTOR_DTO = {
  id: 142,
  doctorCode: 'DOC-0142',
  staffCode: 'NV-1142',
  fullName: 'BS. CKI Lê Hoàng Minh',
  email: 'minh.le@medflow.vn',
  degree: 'Bác sĩ Chuyên khoa I',
  specialtyName: 'Nội Tiêu hóa',
  departmentName: 'Khoa Nội Tiêu hóa',
  licenseNumber: '014200/BYT-CCHN',
  yearsOfExperience: 10,
  isActive: true,
};

const PRICE_ITEMS = [
  {
    serviceId: 11,
    serviceCode: 'DV-TH-01',
    serviceName: 'Khám Chuyên khoa Tiêu Hóa',
    departmentName: 'Khoa Nội Tiêu hóa',
    priceRange: { minPrice: 250000, maxPrice: 450000 },
    doctorPrice: 350000,
    defaultPrice: 300000,
    priceSource: 'DOCTOR_SERVICE',
    priceHistory: [
      {
        id: 1,
        price: 350000,
        effectiveFrom: '2026-11-01',
        decisionNumber: 'QĐ-123/BV-KH',
        appliedBy: 'Hội đồng Giá',
        note: 'Áp dụng giá riêng',
      },
    ],
  },
  {
    serviceId: 12,
    serviceCode: 'DV-TH-02',
    serviceName: 'Nội soi Tiêu hóa không gây mê',
    departmentName: 'Khoa Nội Tiêu hóa',
    priceRange: { minPrice: 600000, maxPrice: 900000 },
    doctorPrice: null,
    defaultPrice: 700000,
    priceSource: 'SERVICE_DEFAULT',
    priceHistory: [],
  },
];

function makeAxiosError(detail: string): AxiosError {
  const config = { headers: {} } as InternalAxiosRequestConfig;
  const response: AxiosResponse = {
    data: { detail },
    status: 400,
    statusText: '400',
    headers: {},
    config,
  };
  return new AxiosError(detail, 'ERR_BAD_REQUEST', config, {}, response);
}

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/admin/doctors/prices?doctorId=DOC-0142']}>
        <DoctorServicePricesPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('DoctorServicePricesPage (PROVISIONAL doctor service prices)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(apiClient.get).mockImplementation(async (url) => {
      if (String(url) === '/admin/doctors') {
        return { data: { data: [DOCTOR_DTO], total: 1 } };
      }
      return { data: { data: PRICE_ITEMS } };
    });
    vi.mocked(apiClient.put).mockResolvedValue({
      data: { data: PRICE_ITEMS[0] },
    });
  });

  it('loads authorized services with range, current price/source and history', async () => {
    renderPage();

    expect(await screen.findByText('Khám Chuyên khoa Tiêu Hóa')).toBeInTheDocument();
    expect(screen.getByText('250.000 đ – 450.000 đ')).toBeInTheDocument();
    expect(screen.getByText('350.000 đ')).toBeInTheDocument();
    expect(screen.getByText('Giá riêng bác sĩ')).toBeInTheDocument();
    expect(screen.getByText('Giá dịch vụ')).toBeInTheDocument();
    expect(screen.getByText('700.000 đ')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Lịch sử giá Khám Chuyên khoa Tiêu Hóa' }));
    expect(await screen.findByText('QĐ-123/BV-KH')).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole('button', { name: 'Lịch sử giá Nội soi Tiêu hóa không gây mê' }),
    );
    expect(screen.getByText('Chưa có lịch sử giá được ghi nhận.')).toBeInTheDocument();
  });

  it('blocks a price outside the min–max range before calling PUT', async () => {
    renderPage();

    const input = await screen.findByLabelText('Giá khám Khám Chuyên khoa Tiêu Hóa');
    fireEvent.change(input, { target: { value: '500000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Lưu giá Khám Chuyên khoa Tiêu Hóa' }));

    expect(
      await screen.findByText('Giá khám phải nằm trong khung 250.000 – 450.000 đ.'),
    ).toBeInTheDocument();
    expect(apiClient.put).not.toHaveBeenCalled();
  });

  it('saves a valid doctor price via PUT /admin/doctors/:id/service-prices', async () => {
    renderPage();

    const input = await screen.findByLabelText('Giá khám Khám Chuyên khoa Tiêu Hóa');
    fireEvent.change(input, { target: { value: '400000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Lưu giá Khám Chuyên khoa Tiêu Hóa' }));

    await waitFor(() => {
      expect(apiClient.put).toHaveBeenCalledWith('/admin/doctors/DOC-0142/service-prices', {
        serviceId: '11',
        price: 400000,
      });
    });
    expect(await screen.findByText(/Đã lưu giá khám 400.000 đ/)).toBeInTheDocument();
  });

  it('shows the BE error on the row when the server rejects the price', async () => {
    vi.mocked(apiClient.put).mockRejectedValue(makeAxiosError('BE từ chối mức giá này'));
    renderPage();

    const input = await screen.findByLabelText('Giá khám Khám Chuyên khoa Tiêu Hóa');
    fireEvent.change(input, { target: { value: '400000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Lưu giá Khám Chuyên khoa Tiêu Hóa' }));

    expect(await screen.findByText('BE từ chối mức giá này')).toBeInTheDocument();
  });
});

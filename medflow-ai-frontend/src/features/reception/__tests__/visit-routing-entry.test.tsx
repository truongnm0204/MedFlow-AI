import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { apiClient } from '@/shared/lib/axios';

import { VisitRoutingPage } from '../pages/visit-routing-page';

/**
 * Regression test cho bug sau #1094: bấm "Điều phối bác sĩ" từ workbench điều hướng
 * `/reception/routing?visitId=<code>` (query, không path segment) nhưng trang báo
 * "Thiếu mã lượt khám". Trang phải đọc được visitId từ query khi path param vắng/rỗng.
 */

function mockIdleApi() {
  // Routing page với visitId hợp lệ sẽ gọi các API context; trả lỗi nhẹ để test chỉ
  // quan tâm phần resolve mã lượt, không phụ thuộc dữ liệu điều phối.
  return vi.spyOn(apiClient, 'get').mockImplementation((url) => {
    const path = String(url);
    if (path.includes('/available-doctors')) {
      return Promise.resolve({
        data: {
          visitId: 1,
          visitCode: 'VIS-1',
          visitStatus: 'CHECKED_IN',
          assignedDoctorId: null,
          assignedDoctorName: null,
          patient: {
            visitNumericId: 1,
            fullName: 'Test',
            gender: 'MALE',
            age: 30,
            patientCode: 'BN-1',
            cccdVerified: true,
            serviceId: 11,
            serviceName: 'Khám',
            serviceCode: 'DV-01',
            price: 100000,
          },
          doctors: [],
        },
      } as never);
    }
    if (path.includes('/charges')) {
      return Promise.resolve({ data: { activePendingQrPaymentId: null, charges: [] } } as never);
    }
    return Promise.reject(new Error(`Unexpected GET ${path}`));
  });
}

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location-probe">{location.pathname + location.search}</div>;
}

function renderPage(entry: string) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[entry]}>
        <Routes>
          <Route
            path="/reception/routing/:visitIdOrCode?"
            element={
              <>
                <LocationProbe />
                <VisitRoutingPage />
              </>
            }
          />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('VisitRoutingPage — đường vào điều phối', () => {
  afterEach(() => vi.restoreAllMocks());

  it('query ?visitId=VIS-X (không path segment) — đường vào của mọi nút Điều phối bác sĩ — hiện mã lượt, không báo thiếu', async () => {
    mockIdleApi();
    renderPage('/reception/routing?visitId=VIS-202612-3092');

    expect(screen.queryByText(/Thiếu mã lượt khám/)).not.toBeInTheDocument();
    // Badge mã lượt trong header.
    expect(await screen.findAllByText('VIS-202612-3092')).not.toHaveLength(0);
  });

  it('query ?visitCode=VIS-X (legacy key) vẫn được nhận', async () => {
    mockIdleApi();
    renderPage('/reception/routing?visitCode=VIS-202612-3092');
    expect(screen.queryByText(/Thiếu mã lượt khám/)).not.toBeInTheDocument();
  });

  it('path segment /reception/routing/VIS-X vẫn hoạt động như cũ', async () => {
    mockIdleApi();
    renderPage('/reception/routing/VIS-202612-3092');
    expect(screen.queryByText(/Thiếu mã lượt khám/)).not.toBeInTheDocument();
    expect(await screen.findAllByText('VIS-202612-3092')).not.toHaveLength(0);
  });

  it('không có param nào (sidebar link) vẫn báo thiếu và hiện ô nhập mã lượt', () => {
    mockIdleApi();
    renderPage('/reception/routing');
    expect(screen.getByText(/Thiếu mã lượt khám/)).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Tra cứu lượt khám điều phối' })).toBeInTheDocument();
    expect(screen.getByLabelText('Mã lượt khám')).toBeInTheDocument();
  });

  it('nhập mã lượt rồi bấm Điều phối điều hướng tới /reception/routing?visitId=<mã>', () => {
    mockIdleApi();
    renderPage('/reception/routing');

    fireEvent.change(screen.getByLabelText('Mã lượt khám'), {
      target: { value: '  VIS-202612-3092  ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Điều phối' }));

    expect(screen.getByTestId('location-probe')).toHaveTextContent(
      '/reception/routing?visitId=VIS-202612-3092',
    );
  });

  it('để trống mã lượt thì không điều hướng và báo lỗi ngay tại ô nhập', () => {
    mockIdleApi();
    renderPage('/reception/routing');

    fireEvent.click(screen.getByRole('button', { name: 'Điều phối' }));

    expect(screen.getByText('Nhập mã lượt khám trước khi điều phối.')).toBeInTheDocument();
    expect(screen.getByTestId('location-probe')).toHaveTextContent('/reception/routing');
    expect(screen.getByTestId('location-probe')).not.toHaveTextContent('visitId=');
  });
});

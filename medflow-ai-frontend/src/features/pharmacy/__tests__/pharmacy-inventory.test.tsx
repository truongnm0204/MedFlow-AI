import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { AxiosResponse } from 'axios';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useAuthStore } from '@/features/auth/store/auth.store';
import { apiClient } from '@/shared/lib/axios';

import { PharmacyInventoryPage } from '../pages/pharmacy-inventory-page';

const BATCHES_RESPONSE = {
  items: [
    {
      batchId: 11,
      medicineId: 101,
      medicineName: 'Amoxicillin 500mg',
      medicineCode: 'AMX500',
      strength: '500mg',
      dosageForm: 'Viên nang',
      dispensingUnit: 'viên',
      batchNumber: 'LO-2025-001',
      expiryDate: '2026-01-15',
      receivedAt: '2025-06-01T00:00:00Z',
      quantityOnHand: 480,
      reservedQuantity: 30,
      availableQuantity: 450,
      isBlocked: false,
      isExpired: false,
      daysUntilExpiry: 24,
    },
    {
      batchId: 12,
      medicineId: 102,
      medicineName: 'Paracetamol 500mg',
      medicineCode: 'PAR500',
      strength: '500mg',
      dosageForm: 'Viên nén',
      dispensingUnit: 'viên',
      batchNumber: 'LO-2024-099',
      expiryDate: '2025-11-30',
      receivedAt: '2024-12-01T00:00:00Z',
      quantityOnHand: 200,
      reservedQuantity: 0,
      availableQuantity: 200,
      isBlocked: false,
      isExpired: true,
      daysUntilExpiry: -22,
    },
  ],
  totalCount: 2,
  page: 1,
  pageSize: 20,
  generatedAtUtc: '2026-12-22T08:00:00Z',
};

const EMPTY_BATCHES_RESPONSE = {
  items: [],
  totalCount: 0,
  page: 1,
  pageSize: 20,
  generatedAtUtc: '2026-12-22T08:00:00Z',
};

const RESERVATIONS_RESPONSE = {
  items: [
    {
      reservationId: 501,
      prescriptionId: 88,
      prescriptionCode: 'RX-2026-0415-0088',
      visitId: 900,
      visitCode: 'VIS-2026-0088',
      patientId: 108,
      patientCode: 'PAT-2024-0108',
      patientName: 'Nguyễn Văn An',
      prescriptionItemId: 7001,
      medicineId: 101,
      medicineName: 'Amoxicillin 500mg',
      medicineCode: 'AMX500',
      dispensingUnit: 'viên',
      batchId: 11,
      batchNumber: 'LO-2025-001',
      batchExpiryDate: '2026-01-15',
      quantity: 20,
      reservedAt: '2026-12-22T07:00:00Z',
      expiresAt: '2026-12-22T09:00:00Z',
      isPaidHold: false,
      isExpired: false,
    },
    {
      reservationId: 502,
      prescriptionId: 81,
      prescriptionCode: 'RX-2026-0415-0081',
      visitId: 901,
      visitCode: 'VIS-2026-0081',
      patientId: 210,
      patientCode: 'PAT-2024-0210',
      patientName: 'Vũ Văn Hùng',
      prescriptionItemId: 7002,
      medicineId: 103,
      medicineName: 'Cefuroxim 250mg',
      medicineCode: 'CEF250',
      dispensingUnit: 'viên',
      batchId: 20,
      batchNumber: 'LO-2025-020',
      batchExpiryDate: '2026-03-01',
      quantity: 14,
      reservedAt: '2026-12-21T07:00:00Z',
      expiresAt: '2026-12-21T09:00:00Z',
      isPaidHold: false,
      isExpired: true,
    },
  ],
  totalCount: 2,
  page: 1,
  pageSize: 20,
  generatedAtUtc: '2026-12-22T08:00:00Z',
};

const DASHBOARD_RESPONSE = {
  facilityName: 'BV MedFlow',
  facilityCode: 'MF',
  counterLabel: 'Quầy 1',
  counterCode: 'Q1',
  shiftLabel: 'Ca sáng',
  stats: {
    pendingPrescriptions: 0,
    preparingCount: 0,
    readyToDispense: 0,
    dispensedToday: 0,
  },
  prescriptionQueue: [],
  quickActions: [],
  fefoBatchAlerts: [],
  pharmacistProfile: null,
  generatedAtUtc: '2026-12-22T08:00:00Z',
};

function mockGetByUrl() {
  return vi.spyOn(apiClient, 'get').mockImplementation((url: string) => {
    if (url.includes('/pharmacy/inventory/batches')) {
      return Promise.resolve({ data: BATCHES_RESPONSE } as AxiosResponse);
    }
    if (url.includes('/pharmacy/inventory/reservations')) {
      return Promise.resolve({ data: RESERVATIONS_RESPONSE } as AxiosResponse);
    }
    if (url.includes('/pharmacy/dashboard/summary')) {
      return Promise.resolve({ data: DASHBOARD_RESPONSE } as AxiosResponse);
    }
    if (url.includes('/pharmacy/dispense-queue')) {
      return Promise.resolve({
        data: { items: [], counts: {}, totalCount: 0 },
      } as AxiosResponse);
    }
    return Promise.resolve({ data: {} } as AxiosResponse);
  });
}

function renderPage(initialEntry = '/pharmacy/inventory') {
  useAuthStore.setState({
    user: {
      id: 6,
      email: 'duocsi@medflow.test',
      fullName: 'DS. Trần Thu Hương',
      roles: ['PHARMACY_STAFF'],
      patientCode: null,
    },
    accessToken: 'tok',
    refreshToken: 'rtok',
    isAuthenticated: true,
  });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <PharmacyInventoryPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('PharmacyInventoryPage', () => {
  beforeEach(() => {
    mockGetByUrl();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('render tab Lô thuốc & hạn dùng với bảng đầy đủ từ inventory/batches', async () => {
    renderPage();

    await waitFor(() => {
      expect(screen.getByText('Amoxicillin 500mg')).toBeInTheDocument();
    });

    expect(screen.getByText('Danh sách lô thuốc & hạn dùng')).toBeInTheDocument();
    expect(screen.getByText('Paracetamol 500mg')).toBeInTheDocument();
    // Số lô
    expect(screen.getByText('LO-2025-001')).toBeInTheDocument();
    expect(screen.getByText('LO-2024-099')).toBeInTheDocument();
    // Hạn dùng dd/MM/yyyy
    expect(screen.getByText('15/01/2026')).toBeInTheDocument();
    expect(screen.getByText('30/11/2025')).toBeInTheDocument();
    // Tồn / Đang giữ / Khả dụng — Amoxicillin: 480/30/450
    expect(screen.getByText('450 viên')).toBeInTheDocument();
    // Badge trạng thái: lô hết hạn
    expect(screen.getByText('Hết hạn')).toBeInTheDocument();
    // Phân trang hiển thị tổng số
    expect(screen.getByText(/trong tổng số/)).toBeInTheDocument();
  });

  it('render empty state khi không có lô thuốc', async () => {
    vi.spyOn(apiClient, 'get').mockImplementation((url: string) => {
      if (url.includes('/pharmacy/inventory/batches')) {
        return Promise.resolve({ data: EMPTY_BATCHES_RESPONSE } as AxiosResponse);
      }
      if (url.includes('/pharmacy/dashboard/summary')) {
        return Promise.resolve({ data: DASHBOARD_RESPONSE } as AxiosResponse);
      }
      if (url.includes('/pharmacy/dispense-queue')) {
        return Promise.resolve({
          data: { items: [], counts: {}, totalCount: 0 },
        } as AxiosResponse);
      }
      return Promise.resolve({ data: {} } as AxiosResponse);
    });

    renderPage();

    await waitFor(() => {
      expect(
        screen.getByText('Không có lô thuốc nào khớp với điều kiện lọc hiện tại.'),
      ).toBeInTheDocument();
    });
  });

  it('render tab Tồn kho giữ chỗ với bảng từ inventory/reservations', async () => {
    renderPage('/pharmacy/inventory?view=reservations');

    await waitFor(() => {
      expect(screen.getByText('RX-2026-0415-0088')).toBeInTheDocument();
    });

    expect(screen.getByText('Tồn kho đang giữ chỗ')).toBeInTheDocument();
    // Bệnh nhân tên + mã
    expect(screen.getByText('Nguyễn Văn An')).toBeInTheDocument();
    expect(screen.getByText('PAT-2024-0108')).toBeInTheDocument();
    // Thuốc
    expect(screen.getByText('Cefuroxim 250mg')).toBeInTheDocument();
    // Lô + HSD lô
    expect(screen.getByText('LO-2025-020')).toBeInTheDocument();
    // Số lượng
    expect(screen.getByText('14 viên')).toBeInTheDocument();
    // Trạng thái: giữ chờ thu + quá hạn giữ
    expect(screen.getByText('Giữ chờ thu')).toBeInTheDocument();
    expect(screen.getByText('Quá hạn giữ')).toBeInTheDocument();
  });

  it('render empty state cho tab giữ chỗ khi không có reservation', async () => {
    vi.spyOn(apiClient, 'get').mockImplementation((url: string) => {
      if (url.includes('/pharmacy/inventory/reservations')) {
        return Promise.resolve({
          data: { items: [], totalCount: 0, page: 1, pageSize: 20 },
        } as AxiosResponse);
      }
      if (url.includes('/pharmacy/dashboard/summary')) {
        return Promise.resolve({ data: DASHBOARD_RESPONSE } as AxiosResponse);
      }
      if (url.includes('/pharmacy/dispense-queue')) {
        return Promise.resolve({
          data: { items: [], counts: {}, totalCount: 0 },
        } as AxiosResponse);
      }
      return Promise.resolve({ data: {} } as AxiosResponse);
    });

    renderPage('/pharmacy/inventory?view=reservations');

    await waitFor(() => {
      expect(screen.getByText('Không có đơn nào đang giữ chỗ tồn kho.')).toBeInTheDocument();
    });
  });

  it('render trạng thái lỗi và cho phép thử lại', async () => {
    vi.spyOn(apiClient, 'get').mockImplementation((url: string) => {
      if (url.includes('/pharmacy/inventory/batches')) {
        return Promise.reject({
          isAxiosError: true,
          response: { status: 500, data: { detail: 'Lỗi máy chủ nội bộ.' } },
          message: 'Request failed',
        });
      }
      if (url.includes('/pharmacy/dashboard/summary')) {
        return Promise.resolve({ data: DASHBOARD_RESPONSE } as AxiosResponse);
      }
      if (url.includes('/pharmacy/dispense-queue')) {
        return Promise.resolve({
          data: { items: [], counts: {}, totalCount: 0 },
        } as AxiosResponse);
      }
      return Promise.resolve({ data: {} } as AxiosResponse);
    });

    renderPage();

    await waitFor(() => {
      expect(screen.getByRole('alert')).toBeInTheDocument();
    });
    expect(screen.getByText('Thử lại')).toBeInTheDocument();
  });

  it('chuyển tab giữa lô thuốc và giữ chỗ qua nút bấm', async () => {
    renderPage();

    await waitFor(() => {
      expect(screen.getByText('Amoxicillin 500mg')).toBeInTheDocument();
    });

    const tabGroup = screen.getByRole('group', { name: 'Chọn nhóm dữ liệu kho' });
    fireEvent.click(within(tabGroup).getByRole('button', { name: /Tồn kho giữ chỗ/ }));

    await waitFor(() => {
      expect(screen.getByText('RX-2026-0415-0088')).toBeInTheDocument();
    });
  });
});

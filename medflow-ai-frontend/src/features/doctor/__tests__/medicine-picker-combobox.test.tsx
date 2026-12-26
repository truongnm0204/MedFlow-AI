import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AxiosError } from 'axios';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useAuthStore } from '@/features/auth/store/auth.store';
import { ACCESS_TOKEN_KEY } from '@/shared/lib/auth-storage';
import { apiClient } from '@/shared/lib/axios';

import { CONSULTATION_WORKSPACE_IN_PROGRESS_MOCK } from '../data/consultation-workspace-mock';
import { DoctorCreatePrescriptionPage } from '../pages/doctor-create-prescription-page';
import type { DoctorMedicineItemDto, DoctorMedicinePageDto } from '../types/doctor-medicine.types';

const PARA_MEDICINE: DoctorMedicineItemDto = {
  medicineId: 42,
  medicineCode: 'PARA-500',
  medicineName: 'Paracetamol 500mg',
  activeIngredient: 'Paracetamol',
  dosageForm: 'Viên nén',
  dispensingUnit: 'Viên',
  strength: '500mg',
};

function medicinePage(items: DoctorMedicineItemDto[]): DoctorMedicinePageDto {
  return { items, page: 1, pageSize: 20, totalCount: items.length };
}

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/doctor/consultation/VIS-2026-0212/prescription']}>
        <Routes>
          <Route
            path="/doctor/consultation/:visitIdOrCode/prescription"
            element={<DoctorCreatePrescriptionPage />}
          />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function authenticateAsDoctor() {
  localStorage.setItem(ACCESS_TOKEN_KEY, 'jwt-doctor');
  useAuthStore.setState({
    user: {
      id: 12,
      email: 'doctor01@medflow.test',
      fullName: 'BS. CKII Nguyễn Văn Hùng',
      roles: ['DOCTOR'],
      patientCode: null,
    },
    accessToken: 'jwt-doctor',
    refreshToken: 'rtok-doctor',
    isAuthenticated: true,
  });
}

function mockWorkspaceAndMedicines(items: DoctorMedicineItemDto[]) {
  return vi.spyOn(apiClient, 'get').mockImplementation((url: unknown) => {
    if (String(url).includes('/doctor/medicines')) {
      return Promise.resolve({ data: medicinePage(items) });
    }
    return Promise.resolve({ data: CONSULTATION_WORKSPACE_IN_PROGRESS_MOCK });
  });
}

describe('Medicine picker combobox trong form kê đơn', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    useAuthStore.setState({
      user: null,
      accessToken: null,
      refreshToken: null,
      isAuthenticated: false,
    });
  });

  it('gõ tìm → debounce gọi API → render gợi ý → click chọn không hiện ô ID thô và xác nhận thuốc DB', async () => {
    authenticateAsDoctor();
    const getSpy = mockWorkspaceAndMedicines([PARA_MEDICINE]);

    renderPage();
    const searchInput = await screen.findByLabelText('Tên thuốc');
    expect(screen.queryByLabelText('ID thuốc dòng 1')).not.toBeInTheDocument();

    fireEvent.change(searchInput, { target: { value: 'para' } });
    fireEvent.change(searchInput, { target: { value: 'paracetamol' } });

    const medicineCallsBeforeDebounce = getSpy.mock.calls.filter((call) =>
      String(call[0]).includes('/doctor/medicines'),
    ).length;
    expect(medicineCallsBeforeDebounce).toBeLessThanOrEqual(1);

    const suggestion = await screen.findByRole('option', { name: /Paracetamol 500mg/i });
    expect(suggestion.textContent).toContain('Paracetamol');
    expect(suggestion.textContent).toContain('Viên nén');

    await waitFor(() => {
      const calls = getSpy.mock.calls.filter((call) =>
        String(call[0]).includes('/doctor/medicines'),
      );
      expect(calls.length).toBeGreaterThanOrEqual(1);
      expect(calls.at(-1)?.[1]).toMatchObject({
        params: expect.objectContaining({ q: 'paracetamol' }),
      });
    });

    // Click thật bằng chuột: mousedown (preventDefault giữ focus) rồi click phải đăng ký chọn.
    fireEvent.mouseDown(suggestion);
    fireEvent.click(suggestion);

    expect(screen.getByLabelText('Tên thuốc')).toHaveValue('Paracetamol 500mg');
    expect(screen.getByText(/Đã chọn từ danh mục:/i)).toBeInTheDocument();
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('gõ tay không chọn gợi ý thì hiển thị nhắc chọn thuốc từ danh mục bệnh viện', async () => {
    authenticateAsDoctor();
    mockWorkspaceAndMedicines([PARA_MEDICINE]);

    renderPage();
    const searchInput = await screen.findByLabelText('Tên thuốc');

    fireEvent.change(searchInput, { target: { value: 'thuốc ngoài danh mục' } });
    await screen.findByRole('option', { name: /Paracetamol 500mg/i });

    // Blur mà không click chọn: giá trị tay vẫn giữ nguyên, dropdown đóng, nhắc chọn từ DB.
    fireEvent.blur(searchInput);

    expect(screen.getByLabelText('Tên thuốc')).toHaveValue('thuốc ngoài danh mục');
    expect(
      screen.getByText(/Vui lòng chọn một thuốc có sẵn trong danh sách gợi ý của bệnh viện/i),
    ).toBeInTheDocument();
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('lỗi mạng khi tìm thuốc hiển thị cảnh báo', async () => {
    authenticateAsDoctor();
    vi.spyOn(apiClient, 'get').mockImplementation((url: unknown) => {
      if (String(url).includes('/doctor/medicines')) {
        return Promise.reject(new AxiosError('Network Error', 'ERR_NETWORK'));
      }
      return Promise.resolve({ data: CONSULTATION_WORKSPACE_IN_PROGRESS_MOCK });
    });

    renderPage();
    const searchInput = await screen.findByLabelText('Tên thuốc');

    fireEvent.change(searchInput, { target: { value: 'para' } });
    expect(await screen.findByRole('alert')).toHaveTextContent(/Không kết nối được máy chủ/i);
    expect(searchInput).toHaveValue('para');
  });

  it('danh sách rỗng hiển thị không tìm thấy thuốc trong danh mục bệnh viện', async () => {
    authenticateAsDoctor();
    mockWorkspaceAndMedicines([]);

    renderPage();
    const searchInput = await screen.findByLabelText('Tên thuốc');

    fireEvent.change(searchInput, { target: { value: 'xyz' } });
    expect(
      await screen.findByText(/Không tìm thấy thuốc này trong danh mục bệnh viện/i),
    ).toBeInTheDocument();
    expect(searchInput).toHaveValue('xyz');
  });
});

describe('Dropdown thuốc — scrollIntoView + z-index', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    useAuthStore.setState({
      user: null,
      accessToken: null,
      refreshToken: null,
      isAuthenticated: false,
    });
  });

  it('cuộn <ul> vào vùng nhìn thấy khi mở và khi gợi ý tải xong; z-index đã nâng', async () => {
    authenticateAsDoctor();
    mockWorkspaceAndMedicines([PARA_MEDICINE]);
    const scrollSpy = vi.spyOn(Element.prototype, 'scrollIntoView');

    renderPage();
    const searchInput = await screen.findByLabelText('Tên thuốc');
    fireEvent.change(searchInput, { target: { value: 'para' } });

    await screen.findByRole('option', { name: /Paracetamol 500mg/i });
    await waitFor(() => expect(scrollSpy).toHaveBeenCalled());

    const listbox = screen.getByRole('listbox');
    const lastCall = scrollSpy.mock.calls.at(-1);
    expect(lastCall?.[0]).toMatchObject({ block: 'nearest' });
    expect(scrollSpy.mock.instances.at(-1)).toBe(listbox);
    expect(listbox.className).toContain('z-50');
    expect(listbox.className).not.toContain('z-20');
  });
});

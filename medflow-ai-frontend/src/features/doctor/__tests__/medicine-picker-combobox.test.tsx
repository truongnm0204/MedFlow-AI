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

  it('gõ tìm → debounce gọi API 1 lần → render gợi ý → click chọn điền medicineId/medicineCode', async () => {
    authenticateAsDoctor();
    const getSpy = mockWorkspaceAndMedicines([PARA_MEDICINE]);

    renderPage();
    const searchInput = await screen.findByLabelText('Mã thuốc dòng 1');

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
      expect(calls).toHaveLength(1);
      expect(calls[0][1]).toMatchObject({ params: expect.objectContaining({ q: 'paracetamol' }) });
    });

    // Click thật bằng chuột: mousedown (preventDefault giữ focus) rồi click phải đăng ký chọn.
    fireEvent.mouseDown(suggestion);
    fireEvent.click(suggestion);

    expect(screen.getByLabelText('ID thuốc dòng 1')).toHaveValue('42');
    expect(screen.getByLabelText('Mã thuốc dòng 1')).toHaveValue('PARA-500');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('gõ tay không chọn gợi ý vẫn giữ giá trị và không điền ID', async () => {
    authenticateAsDoctor();
    mockWorkspaceAndMedicines([PARA_MEDICINE]);

    renderPage();
    const searchInput = await screen.findByLabelText('Mã thuốc dòng 1');

    fireEvent.change(searchInput, { target: { value: 'thuốc ngoài danh mục' } });
    await screen.findByRole('option', { name: /Paracetamol 500mg/i });

    // Blur mà không click chọn: giá trị tay vẫn giữ nguyên, dropdown đóng.
    fireEvent.blur(searchInput);

    expect(screen.getByLabelText('Mã thuốc dòng 1')).toHaveValue('thuốc ngoài danh mục');
    expect(screen.getByLabelText('ID thuốc dòng 1')).toHaveValue('');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('lỗi mạng khi tìm thuốc vẫn cho gõ tay bình thường', async () => {
    authenticateAsDoctor();
    vi.spyOn(apiClient, 'get').mockImplementation((url: unknown) => {
      if (String(url).includes('/doctor/medicines')) {
        return Promise.reject(new AxiosError('Network Error', 'ERR_NETWORK'));
      }
      return Promise.resolve({ data: CONSULTATION_WORKSPACE_IN_PROGRESS_MOCK });
    });

    renderPage();
    const searchInput = await screen.findByLabelText('Mã thuốc dòng 1');

    fireEvent.change(searchInput, { target: { value: 'para' } });
    expect(await screen.findByRole('alert')).toHaveTextContent(/Không kết nối được máy chủ/i);
    expect(searchInput).toHaveValue('para');
  });

  it('danh sách rỗng hiển thị trạng thái trống và vẫn nhập tay được', async () => {
    authenticateAsDoctor();
    mockWorkspaceAndMedicines([]);

    renderPage();
    const searchInput = await screen.findByLabelText('Mã thuốc dòng 1');

    fireEvent.change(searchInput, { target: { value: 'xyz' } });
    expect(await screen.findByText(/Không tìm thấy thuốc trong danh mục/i)).toBeInTheDocument();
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
    const searchInput = await screen.findByLabelText('Mã thuốc dòng 1');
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

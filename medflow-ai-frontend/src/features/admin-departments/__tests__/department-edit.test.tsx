import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { AxiosResponse } from 'axios';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { apiClient } from '@/shared/lib/axios';
import { useAuthStore } from '@/features/auth/store/auth.store';

import { DepartmentEditPage } from '../pages/department-edit-page';

function renderPage(id = 'DEP-001') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[`/admin/departments/${id}/edit`]}>
        <Routes>
          <Route path="/admin/departments/:id/edit" element={<DepartmentEditPage />} />
          <Route path="/admin/departments" element={<div>Danh mục Khoa phòng Mock</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('DepartmentEditPage (SCR-ADM-DEP-02 real API)', () => {
  beforeEach(() => {
    useAuthStore.setState({
      user: {
        id: 13,
        email: 'sysadmin@medflow.test',
        fullName: 'Quản trị Hệ thống',
        roles: ['SYSTEM_ADMIN'],
        patientCode: null,
      },
      accessToken: 'tok-sysadmin',
      refreshToken: 'rtok-sysadmin',
      isAuthenticated: true,
    });

    vi.spyOn(apiClient, 'get').mockImplementation(async (url) => {
      if (url === '/hospitals' || url === '/admin/hospitals/scoped') {
        return {
          data: [
            { id: 1, hospitalCode: 'MF-HN-01', name: 'MedFlow Cơ sở 1 - Hà Nội', isActive: true },
            { id: 2, hospitalCode: 'MF-HCM-01', name: 'MedFlow Cơ sở 2 - TP.HCM', isActive: true },
          ],
        } as AxiosResponse;
      }
      return {
        data: {
          data: [
            {
              id: 1,
              code: 'DEP-001',
              name: 'Khoa Nội Tiêu hóa',
              hospitalId: 1,
              facility: 'MedFlow Cơ sở 1 - Hà Nội',
              isActive: true,
              status: 'ACTIVE',
            },
          ],
          total: 1,
          page: 1,
          pageSize: 100,
          totalPages: 1,
        },
      } as AxiosResponse;
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('loads department + real hospitals from API, switches hospitalId as SYSTEM_ADMIN, and submits PUT /admin/departments/:id', async () => {
    const putSpy = vi.spyOn(apiClient, 'put').mockResolvedValueOnce({
      data: {
        id: 1,
        code: 'DEP-001',
        name: 'Khoa Nội Mới',
        hospitalId: 2,
        facility: 'MedFlow Cơ sở 2 - TP.HCM',
        isActive: false,
        status: 'INACTIVE',
      },
    } as AxiosResponse);

    renderPage('DEP-001');

    const nameInput = await screen.findByLabelText('Tên khoa phòng *');
    expect((nameInput as HTMLInputElement).value).toBe('Khoa Nội Tiêu hóa');

    const facilitySelect = screen.getByLabelText('Cơ sở *');
    expect(facilitySelect).toBeEnabled();
    await waitFor(() => {
      expect(screen.getByRole('option', { name: 'MedFlow Cơ sở 2 - TP.HCM' })).toBeInTheDocument();
    });

    fireEvent.change(nameInput, { target: { value: 'Khoa Nội Mới' } });
    fireEvent.change(facilitySelect, { target: { value: '2' } });
    fireEvent.click(screen.getByLabelText('Tạm ngừng'));
    fireEvent.click(screen.getByRole('button', { name: 'Lưu thay đổi' }));

    await waitFor(() => {
      expect(putSpy).toHaveBeenCalledWith(
        '/admin/departments/1',
        expect.objectContaining({ name: 'Khoa Nội Mới', hospitalId: 2, isActive: false }),
      );
      expect(screen.getByText('Danh mục Khoa phòng Mock')).toBeInTheDocument();
    });
  });

  it('locks facility selector for HOSPITAL_ADMIN', async () => {
    useAuthStore.setState({
      user: {
        id: 11,
        email: 'hospadmin@medflow.test',
        fullName: 'Quản trị Cơ sở',
        roles: ['HOSPITAL_ADMIN'],
        patientCode: null,
      },
      accessToken: 'tok-hadmin',
      refreshToken: 'rtok-hadmin',
      isAuthenticated: true,
    });

    renderPage('DEP-001');

    await screen.findByLabelText('Tên khoa phòng *');
    expect(screen.getByLabelText('Cơ sở *')).toBeDisabled();
    expect(
      screen.getByText(
        'Chỉ Quản trị hệ thống (SYSTEM_ADMIN) mới có quyền chuyển khoa phòng sang cơ sở khác.',
      ),
    ).toBeInTheDocument();
  });

  it('shows not-found alert for unknown id', async () => {
    renderPage('DEP-999');
    expect(await screen.findByRole('alert')).toHaveTextContent('Không tìm thấy khoa phòng DEP-999');
  });
});

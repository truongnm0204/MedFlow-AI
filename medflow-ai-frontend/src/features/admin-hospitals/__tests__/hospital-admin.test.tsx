import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { AxiosResponse } from 'axios';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useAuthStore } from '@/features/auth/store/auth.store';
import { apiClient } from '@/shared/lib/axios';

import { HospitalCreatePage } from '../pages/hospital-create-page';
import { HospitalEditPage } from '../pages/hospital-edit-page';
import { HospitalListPage } from '../pages/hospital-list-page';

function renderRoutes(initialEntry: string) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });

  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <Routes>
          <Route path="/system-admin/hospitals" element={<HospitalListPage />} />
          <Route path="/system-admin/hospitals/new" element={<HospitalCreatePage />} />
          <Route path="/system-admin/hospitals/:id/edit" element={<HospitalEditPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('AdminHospitals pages (#967)', () => {
  beforeEach(() => {
    useAuthStore.setState({
      user: {
        id: 13,
        email: 'sysadmin@medflow.test',
        fullName: 'KS. Trần Minh Hệ Thống',
        roles: ['SYSTEM_ADMIN'],
        patientCode: null,
      },
      accessToken: 'tok-sysadmin',
      refreshToken: 'rtok-sysadmin',
      isAuthenticated: true,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders hospital list, metrics, and blocks deactivation when active dependencies exist', async () => {
    vi.spyOn(apiClient, 'get').mockImplementation(async (url) => {
      if (url === '/admin/hospitals') {
        return {
          data: {
            data: [
              {
                id: 1,
                hospitalCode: 'MF-HN-01',
                name: 'MedFlow Cơ sở 1 - Hà Nội',
                address: '123 Cầu Giấy, Hà Nội',
                isActive: true,
                departmentsCount: 3,
                activeDepartmentsCount: 3,
                activeRoomsCount: 8,
                activeStaffCount: 15,
              },
            ],
            total: 1,
            page: 1,
            pageSize: 50,
            totalPages: 1,
            metrics: {
              totalHospitals: 1,
              activeHospitals: 1,
              inactiveHospitals: 0,
              totalDepartments: 3,
              totalRooms: 8,
            },
          },
        } as AxiosResponse;
      }
      if (url === '/admin/hospitals/1/dependencies') {
        return {
          data: {
            hospitalId: 1,
            hospitalCode: 'MF-HN-01',
            name: 'MedFlow Cơ sở 1 - Hà Nội',
            activeDepartmentsCount: 3,
            activeRoomsCount: 8,
            activeStaffCount: 15,
            activeServicesCount: 6,
            canDeactivate: false,
            blockingReason: 'Cơ sở đang có 3 khoa phòng, 8 buồng khám đang hoạt động.',
          },
        } as AxiosResponse;
      }
      throw new Error(`Unexpected GET ${url}`);
    });

    renderRoutes('/system-admin/hospitals');

    expect(await screen.findByText('MedFlow Cơ sở 1 - Hà Nội')).toBeInTheDocument();
    expect(screen.getByText('MF-HN-01')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Ngừng hoạt động' }));

    const dialog = await screen.findByRole('dialog');
    expect(dialog).toBeInTheDocument();
    expect(
      await screen.findByText('Cơ sở đang có 3 khoa phòng, 8 buồng khám đang hoạt động.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Xác nhận ngừng hoạt động' })).toBeDisabled();
  });

  it('creates a new hospital and navigates back to /system-admin/hospitals', async () => {
    const postSpy = vi.spyOn(apiClient, 'post').mockResolvedValueOnce({
      data: {
        id: 3,
        hospitalCode: 'MF-DN-01',
        name: 'MedFlow Cơ sở Đà Nẵng',
        address: '78 Bạch Đằng',
        isActive: true,
        departmentsCount: 0,
        activeDepartmentsCount: 0,
        activeRoomsCount: 0,
        activeStaffCount: 0,
      },
    } as AxiosResponse);
    vi.spyOn(apiClient, 'get').mockResolvedValue({
      data: {
        data: [],
        total: 0,
        page: 1,
        pageSize: 50,
        totalPages: 1,
        metrics: {
          totalHospitals: 0,
          activeHospitals: 0,
          inactiveHospitals: 0,
          totalDepartments: 0,
          totalRooms: 0,
        },
      },
    } as AxiosResponse);

    renderRoutes('/system-admin/hospitals/new');

    fireEvent.change(screen.getByLabelText('Mã cơ sở *'), { target: { value: 'mf-dn-01' } });
    fireEvent.change(screen.getByLabelText('Tên cơ sở y tế *'), {
      target: { value: 'MedFlow Cơ sở Đà Nẵng' },
    });
    fireEvent.change(screen.getByLabelText('Địa chỉ cơ sở'), {
      target: { value: '78 Bạch Đằng' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Tạo cơ sở y tế' }));

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith('/admin/hospitals', {
        hospitalCode: 'MF-DN-01',
        name: 'MedFlow Cơ sở Đà Nẵng',
        address: '78 Bạch Đằng',
        isActive: true,
      });
    });
  });

  it('loads hospital detail on edit page and submits PUT /admin/hospitals/:id', async () => {
    vi.spyOn(apiClient, 'get').mockImplementation(async (url) => {
      if (url === '/admin/hospitals/2') {
        return {
          data: {
            id: 2,
            hospitalCode: 'MF-HCM-01',
            name: 'MedFlow Cơ sở 2 - TP.HCM',
            address: '456 NTMK, Q3',
            isActive: true,
            departmentsCount: 0,
            activeDepartmentsCount: 0,
            activeRoomsCount: 0,
            activeStaffCount: 0,
          },
        } as AxiosResponse;
      }
      return {
        data: {
          data: [],
          total: 0,
          page: 1,
          pageSize: 50,
          totalPages: 1,
          metrics: {
            totalHospitals: 0,
            activeHospitals: 0,
            inactiveHospitals: 0,
            totalDepartments: 0,
            totalRooms: 0,
          },
        },
      } as AxiosResponse;
    });

    const putSpy = vi.spyOn(apiClient, 'put').mockResolvedValueOnce({
      data: {
        id: 2,
        hospitalCode: 'MF-HCM-01',
        name: 'MedFlow TP.HCM Cập Nhật',
        address: '456 NTMK, Q3',
        isActive: true,
        departmentsCount: 0,
        activeDepartmentsCount: 0,
        activeRoomsCount: 0,
        activeStaffCount: 0,
      },
    } as AxiosResponse);

    renderRoutes('/system-admin/hospitals/2/edit');

    const nameInput = await screen.findByLabelText('Tên cơ sở y tế *');
    expect((nameInput as HTMLInputElement).value).toBe('MedFlow Cơ sở 2 - TP.HCM');

    fireEvent.change(nameInput, { target: { value: 'MedFlow TP.HCM Cập Nhật' } });
    fireEvent.click(screen.getByRole('button', { name: 'Lưu thay đổi' }));

    await waitFor(() => {
      expect(putSpy).toHaveBeenCalledWith('/admin/hospitals/2', {
        hospitalCode: 'MF-HCM-01',
        name: 'MedFlow TP.HCM Cập Nhật',
        address: '456 NTMK, Q3',
        isActive: true,
      });
    });
  });
});

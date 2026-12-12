import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { apiClient } from '@/shared/lib/axios';
import { DoctorEditModal } from '../pages/doctor-edit-modal';

vi.mock('@/shared/lib/axios', () => ({
  apiClient: {
    get: vi.fn(),
    put: vi.fn(),
  },
}));

const MOCK_API_DOCTORS = [
  {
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
    profileImageUrl: '/assets/admin-doctors/list-02.png',
    professionalBio: 'Bác sĩ chuyên khoa tiêu hóa',
    qualificationsSummary: 'Khám Nội\n---\n2015: ĐHY Hà Nội',
    defaultRoomId: 101,
    defaultRoomCode: 'RM-001',
    defaultRoomName: 'Khám Tiêu hóa 101',
    room: 'RM-001 (Khám Tiêu hóa 101)',
    phone: '02438250142',
    hasPendingAppointments: true,
    pendingAppointmentsCount: 6,
  },
  {
    id: 89,
    doctorCode: 'DOC-0089',
    staffCode: 'NV-1089',
    fullName: 'PGS. TS. BS Trần Hoài Nam',
    email: 'nam.tran@medflow.vn',
    degree: 'Phó Giáo sư - Tiến sĩ',
    specialtyName: 'Tim mạch can thiệp',
    departmentName: 'Khoa Tim mạch',
    licenseNumber: '008900/BYT-CCHN',
    yearsOfExperience: 18,
    defaultRoomId: 102,
    room: 'RM-002 (Khám Tim mạch 201)',
    isActive: true,
    hasPendingAppointments: false,
    pendingAppointmentsCount: 0,
  },
  {
    id: 1,
    doctorCode: 'DOC-001',
    staffCode: 'STF-001',
    fullName: 'BS Nguyễn Minh Đức',
    email: '',
    degree: 'BS.CKI',
    specialtyName: 'Tiêu hóa',
    departmentName: 'Khoa Tiêu hóa',
    licenseNumber: 'DEMO-CCHN-001',
    yearsOfExperience: 9,
    defaultRoomId: 101,
    room: 'RM-001 (Khám Tiêu hóa 101)',
    isActive: true,
    hasPendingAppointments: false,
    pendingAppointmentsCount: 0,
  },
  {
    id: 99,
    doctorCode: 'BAD',
    staffCode: 'STF-099',
    fullName: 'BS Lỗi Mã',
    email: 'bad@medflow.test',
    degree: 'BS.CKI',
    specialtyName: 'Nội tổng hợp',
    departmentName: 'Khoa Nội',
    licenseNumber: 'DEMO-CCHN-099',
    yearsOfExperience: 3,
    defaultRoomId: 101,
    room: 'RM-001 (Khám Tiêu hóa 101)',
    isActive: true,
    hasPendingAppointments: false,
    pendingAppointmentsCount: 0,
  },
];

describe('DoctorEditModal (SCR-ADM-DOC-03 real API)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(apiClient.get).mockImplementation(async (url) => {
      if (String(url).includes('/admin/departments')) {
        return {
          data: {
            data: [
              { id: 1, code: 'GI', name: 'Khoa Nội Tiêu hóa', isActive: true },
              { id: 2, code: 'CARD', name: 'Khoa Tim mạch', isActive: true },
              { id: 3, code: 'TH', name: 'Khoa Tiêu hóa', isActive: true },
            ],
          },
        };
      }
      if (String(url).includes('/admin/rooms')) {
        return {
          data: {
            data: [
              {
                id: 101,
                roomCode: 'RM-001',
                name: 'Khám Tiêu hóa 101',
                departmentName: 'Khoa Nội Tiêu hóa',
                status: 'ACTIVE',
                isActive: true,
              },
              {
                id: 102,
                roomCode: 'RM-002',
                name: 'Khám Tim mạch 201',
                departmentName: 'Khoa Tim mạch',
                roomType: 'EXAMINATION',
                status: 'ACTIVE',
                isActive: true,
              },
              {
                id: 103,
                roomCode: 'CLS-001',
                name: 'Phòng X-Quang 1',
                departmentName: 'Khoa CĐHA',
                roomType: 'DIAGNOSTIC',
                status: 'ACTIVE',
                isActive: true,
              },
            ],
          },
        };
      }
      if (String(url).includes('/admin/doctors/specialties')) {
        return {
          data: [
            { id: 1, code: 'GI', name: 'Nội Tiêu hóa' },
            { id: 2, code: 'CARD', name: 'Tim mạch can thiệp' },
            { id: 3, code: 'TH', name: 'Tiêu hóa' },
          ],
        };
      }
      if (String(url).includes('/services')) {
        return {
          data: {
            doctorId: 142,
            doctorCode: 'DOC-0142',
            doctorName: 'BS. CKI Lê Hoàng Minh',
            hospitalId: 1,
            departmentId: 1,
            departmentName: 'Khoa Nội Tiêu hóa',
            services: [
              {
                serviceId: 10,
                serviceCode: 'SRV-GI-01',
                name: 'Khám Nội tiêu hóa',
                departmentId: 1,
                departmentName: 'Khoa Nội Tiêu hóa',
                isAuthorized: true,
              },
              {
                serviceId: 11,
                serviceCode: 'SRV-CARD-01',
                name: 'Khám Tim mạch',
                departmentId: 2,
                departmentName: 'Khoa Tim mạch',
                isAuthorized: false,
              },
            ],
          },
        };
      }
      return { data: { data: MOCK_API_DOCTORS } };
    });
    vi.mocked(apiClient.put).mockImplementation(async (_url, body) => ({
      data: {
        ...MOCK_API_DOCTORS[0],
        ...(body as Record<string, unknown>),
      },
    }));
  });

  const renderModal = (id = 'DOC-0142') => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={[`/admin/doctors/${id}/edit`]}>
          <Routes>
            <Route path="/admin/doctors/:doctorId/edit" element={<DoctorEditModal />} />
            <Route path="/admin/doctors" element={<div>Danh sách Bác sĩ</div>} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  };

  it('prefills doctor profile from GET /admin/doctors and shows not-found for unknown ID', async () => {
    const first = renderModal('DOC-0142');
    expect(
      await screen.findByRole('heading', { name: 'Hồ sơ Bác sĩ - BS. CKI Lê Hoàng Minh' }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText(/Mã Bác sĩ \(Practitioner ID\)/)).toHaveValue('DOC-0142');
    expect(screen.getByLabelText(/Mã Bác sĩ \(Practitioner ID\)/)).toHaveAttribute('readonly');
    first.unmount();

    renderModal('DOC-9999');
    expect(await screen.findByText('Không tìm thấy hồ sơ bác sĩ.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Quay lại danh sách' }));
    expect(screen.getByText('Danh sách Bác sĩ')).toBeInTheDocument();
  });

  it('validates invalid fields and submits PUT /admin/doctors/:id on valid save', async () => {
    renderModal('DOC-0142');
    expect(await screen.findByDisplayValue('BS. CKI Lê Hoàng Minh')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Họ và tên Bác sĩ/), { target: { value: 'A' } });
    fireEvent.click(screen.getByRole('button', { name: /Lưu hồ sơ Bác sĩ/ }));
    expect(await screen.findByText('Vui lòng nhập họ tên')).toBeInTheDocument();
    expect(apiClient.put).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText(/Họ và tên Bác sĩ/), {
      target: { value: 'BS. CKI Lê Hoàng Minh (Cập nhật)' },
    });
    fireEvent.change(screen.getByLabelText(/Buồng khám chỉ định mặc định/), {
      target: { value: 'RM-002 (Khám Tim mạch 201)' },
    });
    fireEvent.change(screen.getByLabelText(/Điện thoại công vụ \/ Bàn khám/), {
      target: { value: '0988777666' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Lưu hồ sơ Bác sĩ/ }));

    await waitFor(() => {
      expect(apiClient.put).toHaveBeenCalledWith(
        '/admin/doctors/142',
        expect.objectContaining({
          name: 'BS. CKI Lê Hoàng Minh (Cập nhật)',
          defaultRoomId: 102,
          room: 'RM-002 (Khám Tim mạch 201)',
          phone: '0988777666',
          isActive: true,
        }),
      );
      expect(screen.getByText('Danh sách Bác sĩ')).toBeInTheDocument();
    });
    expect(screen.queryByRole('option', { name: 'Khoa CĐHA & Thăm dò' })).not.toBeInTheDocument();
  });

  it('guards deactivation when pendingAppointmentsCount > 0 and allows when 0', async () => {
    const first = renderModal('DOC-0142');
    expect(await screen.findByText('Có 6 ca hẹn tuần này')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('checkbox', { name: /Trạng thái hoạt động bác sĩ/ }));
    expect(
      screen.getByText(/Không thể ngừng hoạt động khi còn 6 lượt khám đang xử lý/i),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Ngừng hoạt động' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Giữ hồ sơ' }));
    first.unmount();

    renderModal('DOC-0089');
    expect(await screen.findByText('Không có ca hẹn tuần này')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('checkbox', { name: /Trạng thái hoạt động bác sĩ/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Ngừng hoạt động' }));
    expect(screen.getByText('○ Ngừng hoạt động (Inactive)')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Lưu hồ sơ Bác sĩ/ }));
    await waitFor(() => {
      expect(apiClient.put).toHaveBeenCalledWith(
        '/admin/doctors/89',
        expect.objectContaining({ isActive: false }),
      );
    });
  });

  it('allows saving a DB-seeded doctor with 3-digit DOC-001 code and empty email', async () => {
    renderModal('DOC-001');
    expect(await screen.findByDisplayValue('BS Nguyễn Minh Đức')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Họ và tên Bác sĩ/), {
      target: { value: 'BS Nguyễn Minh Đức (Đã sửa)' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Lưu hồ sơ Bác sĩ/ }));

    await waitFor(() => {
      expect(apiClient.put).toHaveBeenCalledWith(
        '/admin/doctors/1',
        expect.objectContaining({
          name: 'BS Nguyễn Minh Đức (Đã sửa)',
        }),
      );
      expect(screen.getByText('Danh sách Bác sĩ')).toBeInTheDocument();
    });
  });

  it('surfaces validation errors on readonly id field and status banner instead of failing silently', async () => {
    renderModal('BAD');
    expect(await screen.findByDisplayValue('BS Lỗi Mã')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Lưu hồ sơ Bác sĩ/ }));

    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent(
        'Không thể lưu hồ sơ: Mã bác sĩ phải có dạng DOC-001 hoặc DOC-0000',
      );
    });
    expect(screen.getByText('Mã bác sĩ phải có dạng DOC-001 hoặc DOC-0000')).toBeInTheDocument();
    expect(apiClient.put).not.toHaveBeenCalled();
  });

  it('excludes DIAGNOSTIC rooms from defaultRoom dropdown and saves doctor service authorizations via PUT /admin/doctors/:id/services', async () => {
    renderModal('DOC-0142');
    expect(await screen.findByText('Phân quyền dịch vụ khám bệnh')).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /CLS-001/ })).not.toBeInTheDocument();

    const cardCheckbox = await screen.findByRole('checkbox', { name: /SRV-CARD-01/ });
    expect(cardCheckbox).not.toBeChecked();
    fireEvent.click(cardCheckbox);
    expect(cardCheckbox).toBeChecked();

    fireEvent.click(screen.getByRole('button', { name: /Lưu hồ sơ Bác sĩ/ }));
    await waitFor(() => {
      expect(apiClient.put).toHaveBeenCalledWith('/admin/doctors/142/services', {
        serviceIds: [10, 11],
      });
    });
  });
});

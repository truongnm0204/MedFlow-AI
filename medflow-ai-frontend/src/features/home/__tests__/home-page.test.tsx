import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AppRouter } from '@/app/router/app-router';
import { useAuthStore } from '@/features/auth/store/auth.store';
import type { UserDto } from '@/features/auth/types/auth.types';

import * as homeApi from '../api/home.api';
import * as doctorSearchApi from '@/features/appointment/api/doctor-search.api';
import { MOCK_PATIENT_HOME_SUMMARY, MOCK_QUICK_SLOTS } from '../data/patient-home-mock';
import { HomePage } from '../pages/home-page';

const patientUser: UserDto = {
  id: 10,
  email: 'an.nguyen@medflow.vn',
  fullName: 'Nguyễn Văn An',
  roles: ['PATIENT'],
  patientCode: 'PAT-2026-0001',
};

function renderWithProviders(initialEntry = '/') {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <AppRouter />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function renderHomePage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <HomePage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('HomePage & PatientHomeHub (M1-009)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    useAuthStore.setState({
      user: null,
      accessToken: null,
      refreshToken: null,
      isAuthenticated: false,
    });
    vi.spyOn(doctorSearchApi, 'fetchDoctorsApi').mockResolvedValue({
      items: [
        {
          id: '1',
          name: 'TS. BS. Nguyễn Văn Hùng',
          title: 'Tiến sĩ',
          roleTag: 'Bác sĩ',
          specialty: 'Nội Tiêu Hóa',
          specialtyId: '1',
          yearsOfExperience: 20,
          room: 'P.102',
          nearestSchedule: 'Hôm nay',
          scheduleStatus: 'AVAILABLE',
          scheduleStatusText: 'Còn lịch',
          price: 350000,
          avatarUrl: '',
          hasScheduleToday: true,
          hasScheduleThisWeek: true,
        },
      ],
      total: 1,
      page: 1,
      pageSize: 100,
      totalPages: 1,
    });
  });

  it('trạng thái Guest: hiển thị trang chủ công khai và ẩn bảng điều khiển bệnh nhân', () => {
    renderHomePage();

    expect(
      screen.getByText('Đặt Lịch Khám Chuyên Khoa Nhanh Chóng, Không Chờ Đợi'),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText('Bảng điều khiển Bệnh nhân')).toBeNull();
  });

  it('trạng thái Patient đã đăng nhập: hiển thị PatientHomeHub và các lối vào hợp lệ', async () => {
    vi.spyOn(homeApi, 'fetchPatientHomeSummary').mockResolvedValue(MOCK_PATIENT_HOME_SUMMARY);
    useAuthStore.setState({
      user: patientUser,
      accessToken: 'token-patient',
      refreshToken: 'refresh-patient',
      isAuthenticated: true,
    });

    renderHomePage();

    expect(screen.getByText('Xin chào, Nguyễn Văn An')).toBeInTheDocument();
    expect(screen.getByText('Mã BN: PAT-2026-0001')).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByText('#MF-261028-08')).toBeInTheDocument();
    });

    for (const link of screen.getAllByRole('link', { name: /Đặt lịch khám mới/ })) {
      expect(link).toHaveAttribute('href', '/booking');
    }
    expect(
      screen.getByText('Đặt lịch và xem kết quả khám online'),
    ).toBeInTheDocument();
    expect(
      screen.queryByText('Đặt Lịch Khám Chuyên Khoa Nhanh Chóng, Không Chờ Đợi'),
    ).toBeNull();
    expect(screen.getAllByText('Hồ sơ cá nhân').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Hồ sơ người thân').length).toBeGreaterThan(0);
    expect(screen.getByRole('link', { name: /Lịch hẹn & Mã QR/i })).toHaveAttribute(
      'href',
      '/appointments',
    );
    expect(screen.getByRole('link', { name: /Hóa đơn điện tử/i })).toHaveAttribute(
      'href',
      '/payments',
    );
    expect(screen.getByRole('link', { name: /Hồ sơ sức khỏe/i })).toHaveAttribute('href', '/emr');
    expect(screen.getByRole('link', { name: /Mở phiếu hẹn & Mã QR check-in/i })).toHaveAttribute(
      'href',
      '/appointments',
    );
  });

  it('xử lý trạng thái Empty và Error khi tải dữ liệu tổng quan Patient Home', async () => {
    const spy = vi
      .spyOn(homeApi, 'fetchPatientHomeSummary')
      .mockRejectedValueOnce(new Error('Lỗi kết nối máy chủ'))
      .mockResolvedValueOnce({
        ...MOCK_PATIENT_HOME_SUMMARY,
        upcomingAppointments: [],
      });

    useAuthStore.setState({
      user: patientUser,
      accessToken: 'token-patient',
      refreshToken: 'refresh-patient',
      isAuthenticated: true,
    });

    renderHomePage();

    await waitFor(() => {
      expect(screen.getByText('Lỗi kết nối máy chủ')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText('Thử lại'));

    await waitFor(() => {
      expect(
        screen.getByText('Bạn chưa có lịch hẹn khám ngoại trú nào sắp tới.'),
      ).toBeInTheDocument();
    });
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it('form Quick Booking và AI Triage kiểm tra hợp lệ, xóa kết quả cũ khi lỗi và hiển thị slot', async () => {
    vi.spyOn(homeApi, 'searchQuickSlots').mockResolvedValue(MOCK_QUICK_SLOTS.gastro);
    renderHomePage();

    // 1. Tìm slot hợp lệ trước -> hiển thị danh sách khung giờ trống và chọn slot
    // chờ danh sách chuyên khoa (từ GET /doctors) load xong rồi mới chọn id '1'
    await waitFor(() => {
      expect(screen.getByRole('option', { name: 'Nội Tiêu Hóa' })).toBeInTheDocument();
    });
    fireEvent.change(screen.getByLabelText('Chuyên Khoa'), { target: { value: '1' } });
    fireEvent.click(screen.getByText('Tìm Lịch Khám (AI)'));

    await waitFor(() => {
      expect(screen.getByText('08:45 - 09:15')).toBeInTheDocument();
    });

    fireEvent.click(screen.getAllByText('Chọn khung giờ')[0]);
    expect(screen.getByText(/Đã chọn khung giờ 08:45 - 09:15/i)).toBeInTheDocument();

    // 2. Chọn 'Tất cả chuyên khoa' rồi submit lại -> vẫn hợp lệ (không gửi specialtyId), slot mới hiển thị
    fireEvent.change(screen.getByLabelText('Chuyên Khoa'), { target: { value: 'all' } });
    fireEvent.click(screen.getByText('Tìm Lịch Khám (AI)'));
    await waitFor(() => {
      expect(screen.getByText('08:45 - 09:15')).toBeInTheDocument();
    });

    // 3. AI Triage: nhập quá ngắn -> báo lỗi, nhập hợp lệ -> hiện gợi ý
    fireEvent.change(screen.getByLabelText('Mô tả triệu chứng'), { target: { value: 'ho' } });
    fireEvent.click(screen.getByText('Gợi ý ngay'));
    expect(
      screen.getByText('Vui lòng nhập mô tả triệu chứng tối thiểu 3 ký tự để AI phân luồng.'),
    ).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Mô tả triệu chứng'), {
      target: { value: 'đau bụng âm ỉ vùng thượng vị' },
    });
    fireEvent.click(screen.getByText('Gợi ý ngay'));
    expect(screen.getByText(/Chuyên khoa Nội Tiêu Hóa/i)).toBeInTheDocument();
    expect(screen.queryByText(/TS\. BS Nguyễn Văn Hùng/i)).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Tra cứu bác sĩ & lịch trống/i })).toHaveAttribute(
      'href',
      '/doctors?keyword=N%E1%BB%99i%20Ti%C3%AAu%20H%C3%B3a',
    );
  });

  it('route /patient yêu cầu đăng nhập (redirect về /login khi chưa xác thực)', () => {
    renderWithProviders('/patient');
    expect(screen.getByText('Cổng Đăng Nhập Duy Nhất')).toBeInTheDocument();
  });

  it('banner lớn trang chủ chuyển slide và hiển thị đầy đủ dịch vụ trực tuyến, số liệu & tin tức', () => {
    renderHomePage();

    expect(
      screen.getByRole('link', { name: /Đặt lịch khám trực tuyến/i }),
    ).toHaveAttribute('href', '/booking');
    expect(
      screen.getByLabelText('Năng lực và quy mô MedFlowAI'),
    ).toBeInTheDocument();
    expect(
      screen.getByLabelText('Tin tức và thông báo bệnh viện'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Cổng Tiếp Nhận Ngoại Trú/i)).toBeNull();
    expect(screen.queryByText(/Đang mở tiếp nhận/i)).toBeNull();
    expect(screen.queryByText(/ĐỘI NGŨ CHUYÊN GIA ĐẦU NGÀNH • TRỰC KHÁM TẬN TÂM/i)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Banner tiếp theo' }));
    expect(
      screen.getByText('Chẩn Đoán Chính Xác Cùng Đội Ngũ Bác Sĩ Chuyên Khoa II'),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Banner trước' }));
    expect(
      screen.getByText('Đặt Lịch Khám Chuyên Khoa Nhanh Chóng, Không Chờ Đợi'),
    ).toBeInTheDocument();
  });
});

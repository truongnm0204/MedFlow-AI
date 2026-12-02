import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useAuthStore } from '@/features/auth/store/auth.store';
import { getHospitalTodayIso } from '@/shared/lib/hospital-date';

import * as doctorScheduleApi from '../api/doctor-schedule.api';
import { DoctorSchedulePage } from '../pages/doctor-schedule-page';
import type {
  DoctorScheduleQueryParams,
  DoctorScheduleResponseDto,
  ShiftPatientListResponseDto,
} from '../types/doctor-schedule.types';
import {
  formatScheduleFullDate,
  formatScheduleNumericDate,
  getScheduleDayOfWeek,
} from '../utils/doctor-schedule-date';

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/doctor/schedule']}>
        <DoctorSchedulePage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function buildSchedule({ fromDate, toDate }: DoctorScheduleQueryParams): DoctorScheduleResponseDto {
  const todayIso = getHospitalTodayIso();
  const hasShifts = fromDate <= todayIso && todayIso <= toDate;
  const shiftDate = hasShifts ? todayIso : fromDate;

  return {
    doctorId: 7,
    doctorCode: 'DOC-007',
    doctorName: 'BS. Nguyễn Văn Hùng',
    departmentName: 'Khoa Nội Tổng Quát',
    specialtyName: 'Nội tổng quát',
    fromDate,
    toDate,
    generatedAtUtc: '2026-12-02T03:00:00Z',
    shifts: hasShifts
      ? [
          {
            shiftId: 501,
            shiftCode: 'SLT-501',
            date: shiftDate,
            dateDisplay: formatScheduleNumericDate(shiftDate),
            dayOfWeek: getScheduleDayOfWeek(shiftDate),
            startTime: '07:30',
            endTime: '11:30',
            roomId: 3,
            roomCode: 'P.102',
            roomName: 'Phòng khám Nội 102',
            room: 'P.102 – Phòng khám Nội 102',
            serviceId: 9,
            serviceCode: 'SRV-EXAM',
            serviceName: 'Khám nội tổng quát',
            capacity: 12,
            bookedCount: 3,
            status: 'OPEN',
            statusLabel: 'Đang mở',
          },
        ]
      : [],
  };
}

function buildShiftPatients(): ShiftPatientListResponseDto {
  const todayIso = getHospitalTodayIso();
  return {
    shiftId: 501,
    shiftCode: 'SLT-501',
    date: todayIso,
    startTime: '07:30',
    endTime: '11:30',
    doctorId: 7,
    doctorName: 'BS. Nguyễn Văn Hùng',
    roomId: 3,
    roomCode: 'P.102',
    roomName: 'Phòng khám Nội 102',
    serviceId: 9,
    serviceName: 'Khám nội tổng quát',
    patients: [
      {
        appointmentId: 901,
        appointmentCode: 'APT-0901',
        visitId: 44,
        patientCode: 'BN-2026-0102',
        patientName: 'Nguyễn Văn An',
        status: 'CHECKED_IN',
        appointmentStatus: 'CHECKED_IN',
        visitStatus: 'CHECKED_IN',
        scheduledTime: '08:00',
      },
      {
        appointmentId: 902,
        appointmentCode: 'APT-0902',
        visitId: 45,
        patientCode: 'BN-2026-0145',
        patientName: 'Trần Thị Mai',
        status: 'IN_PROGRESS',
        appointmentStatus: 'CHECKED_IN',
        visitStatus: 'IN_PROGRESS',
        scheduledTime: '08:20',
      },
      {
        appointmentId: 903,
        appointmentCode: 'APT-0903',
        visitId: null,
        patientCode: 'BN-2026-0089',
        patientName: 'Lê Hoàng Nam',
        status: 'NO_SHOW',
        appointmentStatus: 'NO_SHOW',
        visitStatus: null,
        scheduledTime: '08:40',
      },
    ],
  };
}

function mockScheduleFromRequest() {
  return vi
    .spyOn(doctorScheduleApi, 'fetchDoctorSchedule')
    .mockImplementation(async (params) => buildSchedule(params));
}

describe('DoctorSchedulePage', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    useAuthStore.setState({
      user: {
        id: 12,
        email: 'bacsi.hung@medflow.test',
        fullName: 'BS. Nguyễn Văn Hùng',
        roles: ['DOCTOR'],
        patientCode: null,
        staffCode: 'DOC-001',
      },
      accessToken: 'tok',
      refreshToken: 'rtok',
      isAuthenticated: true,
    });
  });

  it('renders a clear error state and no fake patients when the schedule endpoint fails', async () => {
    vi.spyOn(doctorScheduleApi, 'fetchDoctorSchedule').mockRejectedValue(new Error('HTTP 500'));

    renderPage();

    expect(screen.getByRole('heading', { name: 'Lịch làm việc bác sĩ' })).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByText('Chưa kết nối dữ liệu lịch làm việc')).toBeInTheDocument();
    });

    expect(screen.getByText(/GET \/doctor\/me\/schedule/)).toBeInTheDocument();
    expect(screen.getByText('HTTP 500')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Thử lại' })).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(screen.queryByText(/dữ liệu mẫu/)).not.toBeInTheDocument();
  });

  it('maps shifts from the real contract and loads patients when the shift is expanded', async () => {
    const fetchScheduleSpy = mockScheduleFromRequest();
    const fetchPatientsSpy = vi
      .spyOn(doctorScheduleApi, 'fetchShiftPatients')
      .mockResolvedValue(buildShiftPatients());

    renderPage();

    const todayIso = getHospitalTodayIso();
    await waitFor(() => {
      expect(fetchScheduleSpy).toHaveBeenCalledWith({ fromDate: todayIso, toDate: todayIso });
    });
    expect(await screen.findByText('07:30 – 11:30')).toBeInTheDocument();
    expect(screen.getByText('Đang mở')).toBeInTheDocument();
    expect(screen.getByText('3/12 bệnh nhân')).toBeInTheDocument();
    expect(screen.getByText(/P\.102 – Phòng khám Nội 102/)).toBeInTheDocument();
    expect(screen.getByText(/Khám nội tổng quát/)).toBeInTheDocument();
    expect(screen.getByText('SLT-501')).toBeInTheDocument();

    // Danh sách bệnh nhân không được tải trước khi mở ca.
    expect(fetchPatientsSpy).not.toHaveBeenCalled();
    expect(screen.queryByText('Nguyễn Văn An')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Xem bệnh nhân' }));

    expect(await screen.findByText('Nguyễn Văn An')).toBeInTheDocument();
    expect(fetchPatientsSpy).toHaveBeenCalledWith(501, {});
    expect(screen.getByText('BN-2026-0102')).toBeInTheDocument();
    expect(screen.getByText('APT-0901')).toBeInTheDocument();
    expect(screen.getByText('08:00')).toBeInTheDocument();
    expect(screen.getAllByText('Đã tiếp nhận').length).toBeGreaterThan(0);
    expect(screen.getByText('Đang khám')).toBeInTheDocument();
    expect(screen.getByText('Không đến')).toBeInTheDocument();

    // Không hiển thị PII không có trong contract.
    expect(screen.queryByText(/CCCD/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Điện thoại/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Địa chỉ/)).not.toBeInTheDocument();
    expect(screen.queryByText('Số điện thoại')).not.toBeInTheDocument();
  });

  it('keeps a real empty state when the shift has no registered patients', async () => {
    mockScheduleFromRequest();
    vi.spyOn(doctorScheduleApi, 'fetchShiftPatients').mockResolvedValue({
      ...buildShiftPatients(),
      patients: [],
    });

    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Xem bệnh nhân' }));

    expect(await screen.findByText('Chưa có bệnh nhân đăng ký ca này.')).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('shows a real retryable error when the shift patient list fails', async () => {
    mockScheduleFromRequest();
    vi.spyOn(doctorScheduleApi, 'fetchShiftPatients').mockRejectedValue(
      new Error('Mất kết nối máy chủ'),
    );

    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Xem bệnh nhân' }));

    expect(await screen.findByText('Không tải được bệnh nhân của ca này')).toBeInTheDocument();
    expect(screen.getByText('Mất kết nối máy chủ')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Thử lại' })).toBeInTheDocument();
  });

  it('switches to week view and opens the selected day detail', async () => {
    mockScheduleFromRequest();
    vi.spyOn(doctorScheduleApi, 'fetchShiftPatients').mockResolvedValue(buildShiftPatients());
    renderPage();

    await waitFor(() => {
      expect(screen.getByText('07:30 – 11:30')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Tuần' }));

    await waitFor(() => {
      expect(screen.getAllByRole('button', { name: /Xem chi tiết lịch ngày/ })).toHaveLength(7);
    });
    expect(screen.getAllByText('Chưa có ca trực').length).toBeGreaterThan(0);
    expect(screen.getAllByText('3/12 BN').length).toBeGreaterThan(0);

    const todayLabel = formatScheduleFullDate(getHospitalTodayIso());
    fireEvent.click(screen.getByRole('button', { name: `Xem chi tiết lịch ngày ${todayLabel}` }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Ngày' })).toHaveAttribute('aria-pressed', 'true');
    });
    expect(screen.getByText('07:30 – 11:30')).toBeInTheDocument();
  });

  it('keeps the no-shift empty state separate from the load error state', async () => {
    mockScheduleFromRequest();
    vi.spyOn(doctorScheduleApi, 'fetchShiftPatients').mockResolvedValue(buildShiftPatients());
    renderPage();

    await waitFor(() => {
      expect(screen.getByText('07:30 – 11:30')).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText('Chọn ngày xem lịch'), {
      target: { value: '2030-01-01' },
    });

    await waitFor(() => {
      expect(screen.getByText('Chưa có ca trực nào trong ngày này')).toBeInTheDocument();
    });
    expect(screen.queryByText('07:30 – 11:30')).not.toBeInTheDocument();
    expect(screen.queryByText('Chưa kết nối dữ liệu lịch làm việc')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Hôm nay' }));
    await waitFor(() => {
      expect(screen.getByText('07:30 – 11:30')).toBeInTheDocument();
    });
  });
});

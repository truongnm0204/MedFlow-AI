import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';

import { useAuthStore } from '@/features/auth/store/auth.store';
import type * as ServerClockModule from '@/shared/lib/server-clock';

import * as doctorScheduleApi from '../api/doctor-schedule.api';
import { DoctorSchedulePage } from '../pages/doctor-schedule-page';
import type {
  DoctorScheduleQueryParams,
  DoctorScheduleResponseDto,
  DoctorScheduleShiftDto,
  ShiftPatientListResponseDto,
} from '../types/doctor-schedule.types';
import { formatScheduleNumericDate, getScheduleDayOfWeek } from '../utils/doctor-schedule-date';

/** 02/12/2026 09:00 giờ Việt Nam — Thứ Tư. */
const clock = vi.hoisted(() => ({ now: new Date(2026, 11, 2, 9, 0, 0) }));

vi.mock('@/shared/lib/server-clock', async (importOriginal) => {
  const actual = await importOriginal<typeof ServerClockModule>();
  return {
    ...actual,
    getNow: () => clock.now,
    getNowMs: () => clock.now.getTime(),
    getServerClockVersion: () => 0,
    subscribeServerClock: () => () => {},
  };
});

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

function buildShift(
  shiftId: number,
  date: string,
  startTime: string,
  endTime: string,
  bookedCount: number,
): DoctorScheduleShiftDto {
  return {
    shiftId,
    shiftCode: `SLT-${shiftId}`,
    date,
    dateDisplay: formatScheduleNumericDate(date),
    dayOfWeek: getScheduleDayOfWeek(date),
    startTime,
    endTime,
    roomId: 3,
    roomCode: 'P.102',
    roomName: 'Phòng khám Nội 102',
    room: 'P.102 – Phòng khám Nội 102',
    serviceId: 9,
    serviceCode: 'SRV-EXAM',
    serviceName: 'Khám nội tổng quát',
    capacity: 12,
    bookedCount,
    status: 'OPEN',
    statusLabel: 'Đang mở',
  };
}

const MONTH_SHIFTS = [
  buildShift(601, '2026-12-01', '07:30', '11:30', 2),
  buildShift(602, '2026-12-02', '07:30', '11:30', 5),
  buildShift(603, '2026-12-02', '13:30', '17:00', 3),
  buildShift(604, '2026-12-20', '13:30', '17:00', 4),
];

function buildSchedule({ fromDate, toDate }: DoctorScheduleQueryParams): DoctorScheduleResponseDto {
  return {
    doctorId: 7,
    doctorCode: 'DOC-007',
    doctorName: 'BS. Nguyễn Văn Hùng',
    departmentName: 'Khoa Nội Tổng Quát',
    specialtyName: 'Nội tổng quát',
    fromDate,
    toDate,
    generatedAtUtc: '2026-12-02T03:00:00Z',
    shifts: MONTH_SHIFTS.filter((shift) => shift.date >= fromDate && shift.date <= toDate),
  };
}

function buildShiftPatients(shiftId: number): ShiftPatientListResponseDto {
  const shift = MONTH_SHIFTS.find((item) => item.shiftId === shiftId) ?? MONTH_SHIFTS[0];
  return {
    shiftId: shift.shiftId,
    shiftCode: shift.shiftCode,
    date: shift.date,
    startTime: shift.startTime,
    endTime: shift.endTime,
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
    ],
  };
}

function mockScheduleFromRequest() {
  return vi
    .spyOn(doctorScheduleApi, 'fetchDoctorSchedule')
    .mockImplementation(async (params) => buildSchedule(params));
}

async function openMonthView(
  fetchScheduleSpy: MockInstance<
    (params: DoctorScheduleQueryParams) => Promise<DoctorScheduleResponseDto>
  >,
) {
  renderPage();
  fireEvent.click(screen.getByRole('button', { name: 'Tháng' }));

  await waitFor(() => {
    expect(fetchScheduleSpy).toHaveBeenCalledWith({
      fromDate: '2026-12-01',
      toDate: '2026-12-31',
    });
  });
  expect(await screen.findByRole('heading', { name: 'Lịch tháng' })).toBeInTheDocument();
}

describe('DoctorSchedulePage — chế độ Tháng', () => {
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

  it('renders the month grid with real shift and booked-patient counts per day', async () => {
    const fetchScheduleSpy = mockScheduleFromRequest();
    await openMonthView(fetchScheduleSpy);

    const cells = screen.getAllByRole('button', { name: /^.+?, \d{2}\/\d{2}\/2026\./ });
    expect(cells).toHaveLength(31);
    expect(screen.getByText('T2')).toBeInTheDocument();
    expect(screen.getByText('CN')).toBeInTheDocument();

    const dec2Cell = screen.getByRole('button', { name: /^Thứ Tư, 02\/12\/2026\./ });
    expect(within(dec2Cell).getByText('1 ca • 5 BN')).toBeInTheDocument();
    expect(within(dec2Cell).getByText('1 ca • 3 BN')).toBeInTheDocument();
    expect(within(dec2Cell).getByText('Tổng 8 BN')).toBeInTheDocument();

    const dec1Cell = screen.getByRole('button', { name: /^Thứ Ba, 01\/12\/2026\./ });
    expect(within(dec1Cell).getByText('1 ca • 2 BN')).toBeInTheDocument();
    expect(within(dec1Cell).getByText('0 ca • 0 BN')).toBeInTheDocument();
    expect(within(dec1Cell).getByText('Tổng 2 BN')).toBeInTheDocument();

    expect(screen.getAllByText('Tháng 12/2026').length).toBeGreaterThan(0);
  });

  it('dims past days and highlights today by server clock', async () => {
    const fetchScheduleSpy = mockScheduleFromRequest();
    await openMonthView(fetchScheduleSpy);

    const pastCell = screen.getByRole('button', { name: /^Thứ Ba, 01\/12\/2026\./ });
    expect(pastCell).toHaveAttribute('data-past', 'true');
    expect(pastCell.className).toContain('opacity-55');

    const todayCell = screen.getByRole('button', { name: /^Thứ Tư, 02\/12\/2026\./ });
    expect(todayCell).toHaveAttribute('aria-current', 'date');
    expect(todayCell).not.toHaveAttribute('data-past');
    expect(within(todayCell).getByText('Hôm nay')).toBeInTheDocument();

    const futureCell = screen.getByRole('button', { name: /^Thứ Ba, 22\/12\/2026\./ });
    expect(futureCell).not.toHaveAttribute('data-past');
  });

  it('opens the day panel with morning and afternoon sections when a day is clicked', async () => {
    const fetchScheduleSpy = mockScheduleFromRequest();
    await openMonthView(fetchScheduleSpy);

    fireEvent.click(screen.getByRole('button', { name: /^Thứ Ba, 01\/12\/2026\./ }));

    expect(await screen.findByRole('heading', { name: 'Thứ Ba, 01/12/2026' })).toBeInTheDocument();

    const morning = screen.getByRole('region', { name: 'Buổi sáng' });
    expect(within(morning).getByText('07:30 – 11:30')).toBeInTheDocument();
    expect(within(morning).getByText('1 ca • 2 bệnh nhân')).toBeInTheDocument();

    const afternoon = screen.getByRole('region', { name: 'Buổi chiều' });
    expect(within(afternoon).getByText('Không có ca trực buổi chiều.')).toBeInTheDocument();
  });

  it('loads the selected shift patient list from the existing patients endpoint', async () => {
    const fetchScheduleSpy = mockScheduleFromRequest();
    const fetchPatientsSpy = vi
      .spyOn(doctorScheduleApi, 'fetchShiftPatients')
      .mockImplementation(async (shiftId) => buildShiftPatients(shiftId));

    await openMonthView(fetchScheduleSpy);

    // Panel mặc định mở ngày hôm nay (02/12) với ca sáng 602.
    expect(fetchPatientsSpy).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Xem bệnh nhân ca 07:30 – 11:30' }));

    expect(await screen.findByText('Nguyễn Văn An')).toBeInTheDocument();
    expect(fetchPatientsSpy).toHaveBeenCalledWith(602, {});
    expect(screen.getByText('BN-2026-0102')).toBeInTheDocument();
  });

  it('fetches the next month range when the month changes', async () => {
    const fetchScheduleSpy = mockScheduleFromRequest();
    await openMonthView(fetchScheduleSpy);

    fireEvent.click(screen.getByRole('button', { name: 'Tháng sau' }));

    await waitFor(() => {
      expect(fetchScheduleSpy).toHaveBeenCalledWith({
        fromDate: '2027-01-01',
        toDate: '2027-01-31',
      });
    });
    expect(await screen.findByRole('heading', { name: 'Lịch tháng' })).toBeInTheDocument();
    expect(screen.getAllByText('Tháng 1/2027').length).toBeGreaterThan(0);
  });
});

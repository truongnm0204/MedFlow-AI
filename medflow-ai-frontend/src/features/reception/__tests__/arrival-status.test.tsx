import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { PatientSearchResultTable } from '../components/patient-search-result-table';
import type { PatientSearchResultItem } from '../types/patient-search.types';

const clock = { now: new Date(2026, 11, 2, 9, 16, 0) };

vi.mock('@/shared/lib/server-clock', () => ({
  getNow: () => clock.now,
  getNowMs: () => clock.now.getTime(),
  getServerClockVersion: () => 0,
  subscribeServerClock: () => () => {},
}));

function buildPatient(): PatientSearchResultItem {
  return {
    id: 'pat-001',
    patientCode: 'BN-2024-0018',
    fullName: 'Nguyễn Văn An',
    gender: 'MALE',
    dateOfBirth: '1988-05-14',
    identityCard: '001088012345',
    phoneNumber: '0912345678',
    address: 'Hà Nội',
    totalPastVisits: 4,
    todayAppointment: {
      id: 'apt-77',
      time: '09:00 - 09:30',
      timeRange: '09:00 - 09:30',
      appointmentDate: '2026-12-02',
      scheduledAt: '2026-12-02T09:00:00',
      lateAfter: '2026-12-02T09:15:00',
      slotEndsAt: '2026-12-02T09:30:00',
      doctorName: 'BS. CKII Trần Khánh',
      department: 'Nội tổng quát',
      roomName: 'P.102',
      status: 'BOOKED',
    },
  };
}

describe('PatientSearchResultTable — tình trạng đến khám', () => {
  beforeEach(() => {
    clock.now = new Date(2026, 11, 2, 9, 16, 0);
  });

  it('trong [lateAfter, slotEndsAt): Đến muộn đúng X phút, vẫn cho Tiếp nhận', () => {
    render(<PatientSearchResultTable patients={[buildPatient()]} />);

    expect(screen.getByText('Đến muộn 16 phút')).toBeInTheDocument();
    expect(screen.getByText(/Hạn chót 09:30/)).toBeInTheDocument();
    expect(
      screen.getByText(/Giữ STT nhưng xếp theo giờ check-in \(09:16\), sau các lịch hẹn đúng giờ/),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Tiếp nhận/i })).toBeInTheDocument();
  });

  it('thiếu lateAfter/slotEndsAt: không có tình trạng đến khám, vẫn cho Tiếp nhận', () => {
    const patient = buildPatient();
    patient.todayAppointment = {
      ...patient.todayAppointment!,
      lateAfter: null,
      slotEndsAt: null,
    };
    render(<PatientSearchResultTable patients={[patient]} />);

    expect(screen.queryByText(/Đến muộn|Đến sớm|Đúng giờ|Chưa tới giờ check-in/)).toBeNull();
    expect(screen.getByRole('button', { name: /Tiếp nhận/i })).toBeInTheDocument();
  });

  it('trước giờ hẹn: Đến sớm X phút, vẫn cho Tiếp nhận', () => {
    clock.now = new Date(2026, 11, 2, 8, 50, 0);
    render(<PatientSearchResultTable patients={[buildPatient()]} />);

    expect(screen.getByText('Đến sớm 10 phút')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Tiếp nhận/i })).toBeInTheDocument();
  });

  it('trước checkInOpensAt: Chưa tới giờ check-in, khoá Tiếp nhận', () => {
    const patient = buildPatient();
    patient.todayAppointment = {
      ...patient.todayAppointment!,
      checkInOpensAt: '2026-12-02T09:20:00',
    };
    render(<PatientSearchResultTable patients={[patient]} />);

    expect(screen.getByText('Chưa tới giờ check-in')).toBeInTheDocument();
    expect(screen.getByText('Check-in mở từ 09:20')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Tiếp nhận/i })).toBeDisabled();
  });

  it('sau checkInOpensAt: mở khoá Tiếp nhận', () => {
    clock.now = new Date(2026, 11, 2, 9, 21, 0);
    const patient = buildPatient();
    patient.todayAppointment = {
      ...patient.todayAppointment!,
      checkInOpensAt: '2026-12-02T09:20:00',
    };
    render(<PatientSearchResultTable patients={[patient]} />);

    expect(screen.getByText('Check-in mở từ 09:20')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Tiếp nhận/i })).toBeEnabled();
  });

  it('>= slotEndsAt: Quá khung giờ tiếp đón, ẩn Tiếp nhận, hiện walk-in/đặt lịch', () => {
    clock.now = new Date(2026, 11, 2, 9, 30, 0);
    const onWalkIn = vi.fn();
    const onBook = vi.fn();
    render(
      <PatientSearchResultTable
        patients={[buildPatient()]}
        onWalkInPatient={onWalkIn}
        onBookAppointment={onBook}
      />,
    );

    expect(screen.getAllByText('Quá khung giờ tiếp đón').length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: /Tiếp nhận/i })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Tạo lượt walk-in/i }));
    expect(onWalkIn).toHaveBeenCalledWith(expect.objectContaining({ patientCode: 'BN-2024-0018' }));

    fireEvent.click(screen.getByRole('button', { name: /Đặt lịch mới/i }));
    expect(onBook).toHaveBeenCalled();
  });
});

import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { getHospitalTodayIso } from '@/shared/lib/hospital-date';
import { PRIORITY_LABELS } from '@/shared/lib/priority';

import { ExaminationQueueServicePointCard } from '../components/examination-queue-service-point-card';
import { PatientSearchResultTable } from '../components/patient-search-result-table';
import type { ExaminationQueueEntryDto } from '../types/examination-queue.types';
import type { PatientSearchResultItem } from '../types/patient-search.types';
import { formatQueueDate } from '../utils/queue-datetime';

function buildEntry(
  overrides: Partial<ExaminationQueueEntryDto> & Pick<ExaminationQueueEntryDto, 'id' | 'ticketNo'>,
): ExaminationQueueEntryDto {
  return {
    date: '2026-11-04',
    queueNumber: 1,
    servingOrder: 1,
    visitCode: `VIS-${overrides.ticketNo}`,
    patientName: `Bệnh nhân ${overrides.ticketNo}`,
    patientCode: `BN-${overrides.ticketNo}`,
    visitType: 'SCHEDULED',
    servicePointId: 'sp-1',
    roomCode: 'P.101',
    roomName: 'Phòng khám 1',
    departmentName: 'Khoa Nội',
    doctorName: 'BS. Test',
    status: 'WAITING',
    priority: 'NORMAL',
    queueType: 'EXAMINATION',
    presenceStatus: 'PRESENT',
    arrivalClass: 'ON_TIME_OR_GRACE',
    scheduledAt: null,
    checkedInAt: '08:00',
    calledAt: null,
    startedAt: null,
    blockedReason: null,
    isExaminationFeePaid: true,
    ...overrides,
  };
}

function renderCard(entries: ExaminationQueueEntryDto[]) {
  return render(
    <ExaminationQueueServicePointCard
      servicePoint={{
        servicePointId: 'sp-1',
        servicePointName: 'Điểm khám 1',
        roomCode: 'P.101',
        roomName: 'Phòng khám 1',
        departmentName: 'Khoa Nội',
        doctorName: 'BS. Test',
        isActive: true,
        currentServingTicketNo: null,
        nextTicketNo: null,
        waitingCount: entries.length,
        inProgressCount: 0,
        completedCount: 0,
        skippedCount: 0,
        entries,
      }}
      canManageQueue={false}
      onSelectPatient={() => undefined}
    />,
  );
}

describe('Reception queue priority/status meta fallbacks', () => {
  it.each(['CHILD_UNDER_6', 'DISABLED_SEVERE', 'DISABLED_VERY_SEVERE', 'MERITORIOUS'] as const)(
    'renders the %s priority label without crashing',
    (priority) => {
      renderCard([
        buildEntry({
          id: `q-${priority}`,
          ticketNo: 'A100',
          priority,
        }),
      ]);

      expect(screen.getByText(PRIORITY_LABELS[priority])).toBeInTheDocument();
    },
  );

  it('renders an unmapped queue status as raw text instead of crashing', () => {
    renderCard([
      buildEntry({
        id: 'q-reserved',
        ticketNo: 'A101',
        status: 'RESERVED_NOT_ARRIVED' as ExaminationQueueEntryDto['status'],
      }),
    ]);

    expect(screen.getByText('RESERVED_NOT_ARRIVED')).toBeInTheDocument();
  });

  it('falls back to raw priority/status codes for values the frontend does not know yet', () => {
    renderCard([
      buildEntry({
        id: 'q-future',
        ticketNo: 'A102',
        status: 'FUTURE_STATUS' as ExaminationQueueEntryDto['status'],
        priority: 'FUTURE_PRIORITY' as ExaminationQueueEntryDto['priority'],
      }),
    ]);

    expect(screen.getByText('FUTURE_STATUS')).toBeInTheDocument();
    expect(screen.getByText('FUTURE_PRIORITY')).toBeInTheDocument();
  });
});

describe('Reception queue date column & late label (contract A4 scaffold)', () => {
  it('renders the entry.date returned by the server instead of guessing from other fields', () => {
    renderCard([
      buildEntry({
        id: 'q-1',
        ticketNo: 'A001',
        date: '2026-12-01',
        appointmentDate: '2026-11-20',
        arrivalClass: 'LATE',
        lateMinutes: 19,
      }),
      buildEntry({
        id: 'q-2',
        ticketNo: 'A002',
        servingOrder: 2,
        date: '2026-11-28',
        scheduledAt: '2026-11-20T08:30:00',
      }),
    ]);

    expect(screen.getByText('01/12/2026')).toBeInTheDocument();
    expect(screen.getByText('28/11/2026')).toBeInTheDocument();
    expect(screen.queryByText('20/11/2026')).not.toBeInTheDocument();
    expect(screen.getByText('Đến muộn')).toBeInTheDocument();
    expect(screen.getByText('19 phút')).toBeInTheDocument();
    expect(screen.getByText('Xếp theo giờ check-in 08:00')).toBeInTheDocument();
  });

  it('shows "Đến muộn" when BE only returns isLate/lateMinutes without arrivalClass LATE', () => {
    renderCard([
      buildEntry({
        id: 'q-1',
        ticketNo: 'A001',
        isLate: true,
        lateMinutes: 7,
      }),
    ]);

    expect(screen.getByText('Đến muộn')).toBeInTheDocument();
    expect(screen.getByText('7 phút')).toBeInTheDocument();
    expect(screen.getByText('Xếp theo giờ check-in 08:00')).toBeInTheDocument();
  });

  it('renders every entry of the server page without client-side pagination', () => {
    const entries = Array.from({ length: 12 }, (_, index) =>
      buildEntry({
        id: `q-${index + 1}`,
        ticketNo: `A${String(index + 1).padStart(3, '0')}`,
        servingOrder: index + 1,
      }),
    );

    renderCard(entries);

    expect(screen.getByText('A001')).toBeInTheDocument();
    expect(screen.getByText('A012')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Trang tiếp' })).not.toBeInTheDocument();
  });
});

describe('Waiting check-in list date & late label', () => {
  it('renders appointment date and late label/minutes from A4 fields', () => {
    const patients: PatientSearchResultItem[] = [
      {
        id: 'pat-1',
        patientCode: 'BN-0001',
        fullName: 'Nguyễn Văn An',
        gender: 'MALE',
        dateOfBirth: '1990-01-01',
        identityCard: '001090000001',
        phoneNumber: '0900000001',
        address: 'Hà Nội',
        totalPastVisits: 1,
        todayAppointment: {
          id: 'apt-1',
          time: '09:15',
          appointmentDate: '2026-12-02',
          isLate: true,
          lateMinutes: 12,
          doctorName: 'BS. Test',
          department: 'Khoa Nội',
          roomName: 'P.101',
          status: 'BOOKED',
        },
      },
    ];

    render(<PatientSearchResultTable patients={patients} />);

    const row = screen.getByText('Nguyễn Văn An').closest('tr');
    expect(row).not.toBeNull();
    expect(within(row!).getByText('02/12/2026')).toBeInTheDocument();
    expect(within(row!).getByText('Đến muộn')).toBeInTheDocument();
    expect(within(row!).getByText('12 phút')).toBeInTheDocument();
  });

  it('falls back to today when the appointment has no date field', () => {
    const patients: PatientSearchResultItem[] = [
      {
        id: 'pat-2',
        patientCode: 'BN-0002',
        fullName: 'Trần Thị Bích',
        gender: 'FEMALE',
        dateOfBirth: '1985-05-05',
        identityCard: '001085000002',
        phoneNumber: '0900000002',
        address: 'Hà Nội',
        totalPastVisits: 2,
        todayAppointment: {
          id: 'apt-2',
          time: '10:00',
          doctorName: 'BS. Test',
          department: 'Khoa Nội',
          roomName: 'P.102',
          status: 'BOOKED',
        },
      },
    ];

    render(<PatientSearchResultTable patients={patients} />);

    const row = screen.getByText('Trần Thị Bích').closest('tr');
    expect(row).not.toBeNull();
    const expected = formatQueueDate(getHospitalTodayIso()) ?? getHospitalTodayIso();
    expect(within(row!).getByText(expected)).toBeInTheDocument();
    expect(within(row!).queryByText('Đến muộn')).not.toBeInTheDocument();
  });
});

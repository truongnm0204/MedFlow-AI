import { getHospitalTodayIso } from '@/shared/lib/hospital-date';
import { getNow } from '@/shared/lib/server-clock';

import type {
  DoctorProfileDto,
  DoctorScheduleDayDto,
  DoctorScheduleResponseDto,
  DoctorScheduleShiftDto,
} from '../types/doctor-schedule.types';
import { diffIsoDays, enumerateIsoDates } from '../utils/doctor-schedule-date';
import { DOCTOR_WORKBENCH_META } from './doctor-mock-data';

// Mock tạm cho UI-first F-B4 — thay bằng dữ liệu `GET /doctor/me/schedule` khi BE ship.

const TODAY_MORNING_SHIFTS: DoctorScheduleShiftDto[] = [
  {
    shiftId: 'shift-today-morning',
    code: 'MORNING',
    label: 'Ca sáng',
    startTime: '07:30',
    endTime: '11:30',
    roomCode: DOCTOR_WORKBENCH_META.roomCode,
    roomName: 'Phòng khám Nội tổng quát 102',
    departmentName: DOCTOR_WORKBENCH_META.departmentName,
    patients: [
      {
        id: 'schedule-p1',
        patientName: 'Nguyễn Văn An',
        patientCode: 'BN-2026-0102',
        appointmentTime: '08:00',
        arrivalStatus: 'CHECKED_IN',
        visitCode: 'VIS-2026-0212',
        queueNo: 'B008',
      },
      {
        id: 'schedule-p2',
        patientName: 'Trần Thị Mai',
        patientCode: 'BN-2026-0145',
        appointmentTime: '08:20',
        arrivalStatus: 'IN_PROGRESS',
        visitCode: 'VIS-2026-0213',
        queueNo: 'B009',
      },
      {
        id: 'schedule-p3',
        patientName: 'Lê Hoàng Nam',
        patientCode: 'BN-2026-0089',
        appointmentTime: '08:40',
        arrivalStatus: 'LATE',
        visitCode: 'VIS-2026-0214',
        queueNo: 'B010',
      },
      {
        id: 'schedule-p4',
        patientName: 'Phạm Thị Hoa',
        patientCode: 'BN-2026-0211',
        appointmentTime: '09:00',
        arrivalStatus: 'NOT_ARRIVED',
        visitCode: 'VIS-2026-0215',
        queueNo: 'B011',
      },
      {
        id: 'schedule-p5',
        patientName: 'Đặng Thu Thảo',
        patientCode: 'BN-2026-0063',
        appointmentTime: '10:30',
        arrivalStatus: 'COMPLETED',
        visitCode: 'VIS-2026-0216',
        queueNo: 'B012',
      },
    ],
  },
  {
    shiftId: 'shift-today-afternoon',
    code: 'AFTERNOON',
    label: 'Ca chiều',
    startTime: '13:30',
    endTime: '16:30',
    roomCode: DOCTOR_WORKBENCH_META.roomCode,
    roomName: 'Phòng khám Nội tổng quát 102',
    departmentName: DOCTOR_WORKBENCH_META.departmentName,
    patients: [
      {
        id: 'schedule-p6',
        patientName: 'Võ Minh Tuấn',
        patientCode: 'BN-2026-0174',
        appointmentTime: '13:45',
        arrivalStatus: 'NOT_ARRIVED',
        visitCode: 'VIS-2026-0221',
        queueNo: 'B013',
      },
      {
        id: 'schedule-p7',
        patientName: 'Bùi Ngọc Lan',
        patientCode: 'BN-2026-0233',
        appointmentTime: '14:15',
        arrivalStatus: 'CHECKED_IN',
        visitCode: 'VIS-2026-0222',
        queueNo: 'B014',
      },
    ],
  },
];

function buildShiftsForDate(date: string, today: string): DoctorScheduleShiftDto[] {
  const offset = diffIsoDays(today, date);
  if (offset === 0) return TODAY_MORNING_SHIFTS;

  if (offset === 1) {
    return [
      {
        shiftId: `shift-${date}-morning`,
        code: 'MORNING',
        label: 'Ca sáng',
        startTime: '07:30',
        endTime: '11:30',
        roomCode: DOCTOR_WORKBENCH_META.roomCode,
        roomName: 'Phòng khám Nội tổng quát 102',
        departmentName: DOCTOR_WORKBENCH_META.departmentName,
        patients: [
          {
            id: `schedule-${date}-p1`,
            patientName: 'Hoàng Minh Khoa',
            patientCode: 'BN-2026-0241',
            appointmentTime: '08:10',
            arrivalStatus: 'NOT_ARRIVED',
            visitCode: 'VIS-2026-0231',
            queueNo: 'B001',
          },
          {
            id: `schedule-${date}-p2`,
            patientName: 'Ngô Thanh Hà',
            patientCode: 'BN-2026-0247',
            appointmentTime: '09:30',
            arrivalStatus: 'NOT_ARRIVED',
            visitCode: 'VIS-2026-0232',
            queueNo: 'B002',
          },
        ],
      },
    ];
  }

  if (offset === 3) {
    return [
      {
        shiftId: `shift-${date}-morning`,
        code: 'MORNING',
        label: 'Ca sáng',
        startTime: '07:30',
        endTime: '11:30',
        roomCode: DOCTOR_WORKBENCH_META.roomCode,
        roomName: 'Phòng khám Nội tổng quát 102',
        departmentName: DOCTOR_WORKBENCH_META.departmentName,
        patients: [
          {
            id: `schedule-${date}-p1`,
            patientName: 'Đinh Quang Vinh',
            patientCode: 'BN-2026-0258',
            appointmentTime: '08:00',
            arrivalStatus: 'NOT_ARRIVED',
            visitCode: 'VIS-2026-0240',
            queueNo: 'B001',
          },
        ],
      },
    ];
  }

  if (offset === 5) {
    return [
      {
        shiftId: `shift-${date}-afternoon`,
        code: 'AFTERNOON',
        label: 'Ca chiều',
        startTime: '13:30',
        endTime: '16:30',
        roomCode: DOCTOR_WORKBENCH_META.roomCode,
        roomName: 'Phòng khám Nội tổng quát 102',
        departmentName: DOCTOR_WORKBENCH_META.departmentName,
        patients: [
          {
            id: `schedule-${date}-p1`,
            patientName: 'Lý Thị Kim Chi',
            patientCode: 'BN-2026-0264',
            appointmentTime: '14:00',
            arrivalStatus: 'NOT_ARRIVED',
            visitCode: 'VIS-2026-0248',
            queueNo: 'B001',
          },
        ],
      },
    ];
  }

  return [];
}

/**
 * Sinh lịch mẫu bám theo "hôm nay" của server clock để màn hình có dữ liệu
 * ngay cả khi BE chưa ship endpoint. Ngày ngoài các mốc mẫu trả về ca rỗng.
 */
export function buildDoctorScheduleMock(
  fromDate: string = getHospitalTodayIso(),
  toDate: string = fromDate,
): DoctorScheduleResponseDto {
  const today = getHospitalTodayIso();
  const days: DoctorScheduleDayDto[] = enumerateIsoDates(fromDate, toDate).map((date) => ({
    date,
    shifts: buildShiftsForDate(date, today),
  }));

  return {
    rangeStartDate: fromDate,
    rangeEndDate: toDate,
    generatedAtUtc: getNow().toISOString(),
    doctorName: DOCTOR_WORKBENCH_META.defaultDoctorName,
    days,
  };
}

export const DOCTOR_PROFILE_MOCK: DoctorProfileDto = {
  userId: 3,
  doctorId: 1,
  doctorCode: 'DOC-001',
  staffCode: 'STF-001',
  fullName: DOCTOR_WORKBENCH_META.defaultDoctorName,
  professionalTitle: 'BS.CKII',
  specialtyName: 'Nội tổng quát',
  departmentName: DOCTOR_WORKBENCH_META.departmentName,
  roomCode: DOCTOR_WORKBENCH_META.roomCode,
  roomName: 'Phòng khám Nội tổng quát 102',
  phone: '0909 123 456',
  email: 'doctor01@medflow.test',
  licenseNumber: 'DEMO-CCHN-001',
  hospitalName: DOCTOR_WORKBENCH_META.facilityName,
  yearsOfExperience: 12,
  bio: 'Phụ trách khám và điều trị nội tổng quát, tư vấn bệnh mạn tính ngoại trú.',
};

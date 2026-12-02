// PROVISIONAL — shape dự kiến cho màn "Lịch làm việc" + "Thông tin cá nhân" bác sĩ.
// BE chưa ship contract `GET /doctor/me/schedule` / `GET /doctor/me/profile`;
// khi BE chốt DTO, cập nhật file này + `api/doctor-schedule.api.ts` (một chỗ duy nhất).

export type DoctorScheduleShiftCode = 'MORNING' | 'AFTERNOON' | 'EVENING' | 'NIGHT';

export type DoctorScheduleArrivalStatus =
  'NOT_ARRIVED' | 'CHECKED_IN' | 'LATE' | 'IN_PROGRESS' | 'COMPLETED' | 'NO_SHOW' | 'CANCELLED';

export interface DoctorSchedulePatientDto {
  id: string;
  patientName: string;
  patientCode: string;
  /** Giờ hẹn hiển thị `HH:mm` theo giờ bệnh viện. */
  appointmentTime: string;
  arrivalStatus: DoctorScheduleArrivalStatus;
  visitCode?: string | null;
  queueNo?: string | null;
}

export interface DoctorScheduleShiftDto {
  shiftId: string;
  code: DoctorScheduleShiftCode;
  label: string;
  /** `HH:mm` theo giờ bệnh viện. */
  startTime: string;
  /** `HH:mm` theo giờ bệnh viện. */
  endTime: string;
  roomCode?: string | null;
  roomName?: string | null;
  departmentName?: string | null;
  patients: DoctorSchedulePatientDto[];
}

export interface DoctorScheduleDayDto {
  /** `yyyy-MM-dd` theo giờ bệnh viện. */
  date: string;
  shifts: DoctorScheduleShiftDto[];
}

export interface DoctorScheduleResponseDto {
  /** `yyyy-MM-dd`. */
  rangeStartDate: string;
  /** `yyyy-MM-dd`. */
  rangeEndDate: string;
  generatedAtUtc: string;
  doctorId?: number | null;
  doctorName: string;
  days: DoctorScheduleDayDto[];
}

export interface DoctorScheduleQueryParams {
  /** `yyyy-MM-dd` theo giờ bệnh viện. */
  fromDate: string;
  /** `yyyy-MM-dd` theo giờ bệnh viện. */
  toDate: string;
}

export interface DoctorProfileDto {
  userId?: number | null;
  doctorId?: number | null;
  doctorCode?: string | null;
  staffCode?: string | null;
  fullName: string;
  /** Học hàm / học vị, vd "BS.CKII". */
  professionalTitle?: string | null;
  specialtyName?: string | null;
  departmentName?: string | null;
  roomCode?: string | null;
  roomName?: string | null;
  phone?: string | null;
  email?: string | null;
  licenseNumber?: string | null;
  hospitalName?: string | null;
  yearsOfExperience?: number | null;
  bio?: string | null;
}

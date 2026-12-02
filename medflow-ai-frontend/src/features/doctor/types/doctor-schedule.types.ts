// Contract thật của BE (prefix `/api/v1`, camelCase):
// - GET /doctor/me/schedule?fromDate=&toDate=&doctorId=
// - GET /doctor/me/schedule/{shiftId}/patients?doctorId=
// - GET /doctor/me/profile?doctorId=

export interface DoctorScheduleShiftDto {
  shiftId: number;
  shiftCode: string;
  /** `yyyy-MM-dd` theo giờ bệnh viện. */
  date: string;
  /** `dd/MM/yyyy` theo giờ bệnh viện. */
  dateDisplay: string;
  /** Thứ trong tuần tiếng Việt, vd "Thứ Hai". */
  dayOfWeek: string;
  /** `HH:mm` theo giờ bệnh viện. */
  startTime: string;
  /** `HH:mm` theo giờ bệnh viện. */
  endTime: string;
  roomId: number | null;
  roomCode: string | null;
  roomName: string | null;
  room: string | null;
  serviceId: number | null;
  serviceCode: string | null;
  serviceName: string | null;
  capacity: number;
  bookedCount: number;
  status: string;
  statusLabel: string;
}

export interface ShiftPatientDto {
  appointmentId: number;
  appointmentCode: string;
  visitId: number | null;
  patientCode: string;
  patientName: string;
  status: string;
  appointmentStatus: string;
  visitStatus: string | null;
  /** `HH:mm` theo giờ bệnh viện. */
  scheduledTime: string;
}

export interface ShiftPatientListResponseDto {
  shiftId: number;
  shiftCode: string;
  /** `yyyy-MM-dd` theo giờ bệnh viện. */
  date: string;
  startTime: string;
  endTime: string;
  doctorId: number;
  doctorName: string;
  roomId: number | null;
  roomCode: string | null;
  roomName: string | null;
  serviceId: number | null;
  serviceName: string | null;
  patients: ShiftPatientDto[];
}

export interface DoctorScheduleDayDto {
  /** `yyyy-MM-dd` theo giờ bệnh viện. */
  date: string;
  dateDisplay: string;
  dayOfWeek: string;
  shifts: DoctorScheduleShiftDto[];
}

export interface DoctorScheduleResponseDto {
  doctorId: number;
  doctorCode: string;
  doctorName: string;
  departmentName: string | null;
  specialtyName: string | null;
  /** `yyyy-MM-dd`. */
  fromDate: string;
  /** `yyyy-MM-dd`. */
  toDate: string;
  generatedAtUtc: string;
  shifts: DoctorScheduleShiftDto[];
}

export interface DoctorScheduleQueryParams {
  /** `yyyy-MM-dd` theo giờ bệnh viện. */
  fromDate: string;
  /** `yyyy-MM-dd` theo giờ bệnh viện. */
  toDate: string;
  /** Bỏ trống khi tài khoản là DOCTOR (xem lịch của chính mình). */
  doctorId?: number;
}

export interface ShiftPatientsQueryParams {
  /** Bỏ trống khi tài khoản là DOCTOR (xem ca của chính mình). */
  doctorId?: number;
}

export interface DoctorProfileQueryParams {
  /** Bỏ trống khi tài khoản là DOCTOR (xem hồ sơ của chính mình). */
  doctorId?: number;
}

export interface DoctorProfileDto {
  doctorId: number;
  userId: number | null;
  doctorCode: string;
  staffCode: string | null;
  fullName: string;
  displayName: string;
  professionalTitle: string | null;
  qualificationsSummary: string | null;
  specialtyCode: string | null;
  specialtyName: string | null;
  departmentId: number | null;
  departmentName: string | null;
  hospitalCode: string | null;
  hospitalName: string | null;
  email: string | null;
  /** Schema bác sĩ không có số điện thoại → BE trả `null`. */
  phone: string | null;
  licenseNumber: string | null;
  yearsOfExperience: number | null;
  profileImageUrl: string | null;
  isActive: boolean;
}

/** PROVISIONAL: contract BE chưa chốt; xem `api/capacity.api.ts`. */
export interface DoctorCapacityConfig {
  doctorId: string;
  dailyPatientLimit: number;
  shiftPatientLimit: number;
}

/** Lựa chọn bác sĩ cho màn cấu hình — `id` là id backend dùng trên endpoint. */
export interface DoctorCapacityDoctorOption {
  id: string;
  code: string;
  name: string;
  department: string;
}

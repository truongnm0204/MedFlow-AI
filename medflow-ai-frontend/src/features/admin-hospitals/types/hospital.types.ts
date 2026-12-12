export type HospitalStatusFilter = 'ALL' | 'ACTIVE' | 'INACTIVE';

export interface AdminHospitalMetrics {
  totalHospitals: number;
  activeHospitals: number;
  inactiveHospitals: number;
  totalDepartments: number;
  totalRooms: number;
}

export interface AdminHospitalItem {
  id: number;
  hospitalCode: string;
  name: string;
  address: string | null;
  isActive: boolean;
  departmentsCount: number;
  activeDepartmentsCount: number;
  activeRoomsCount: number;
  activeStaffCount: number;
}

export interface AdminHospitalListResponse {
  data: AdminHospitalItem[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  metrics: AdminHospitalMetrics;
}

export interface AdminHospitalDependencySummary {
  hospitalId: number;
  hospitalCode: string;
  name: string;
  activeDepartmentsCount: number;
  activeRoomsCount: number;
  activeStaffCount: number;
  activeServicesCount: number;
  canDeactivate: boolean;
  blockingReason: string | null;
}

export interface GetAdminHospitalsParams {
  keyword?: string;
  status?: HospitalStatusFilter;
  page?: number;
  pageSize?: number;
}

export interface CreateHospitalPayload {
  hospitalCode: string;
  name: string;
  address: string | null;
  isActive: boolean;
}

export interface UpdateHospitalPayload {
  hospitalCode: string;
  name: string;
  address: string | null;
  isActive?: boolean;
}

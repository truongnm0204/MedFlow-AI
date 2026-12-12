import axios from 'axios';

import { apiClient } from '@/shared/lib/axios';

import type { Doctor, WorkHistoryEntry } from '../types/doctor.types';

export interface DoctorAdminApiItemDto {
  id: number;
  doctorCode: string;
  hospitalId?: number | null;
  staffId?: number | null;
  staffCode?: string | null;
  fullName: string;
  email?: string | null;
  phone?: string | null;
  degree?: string | null;
  specialtyId?: number | null;
  specialtyName?: string | null;
  departmentId?: number | null;
  departmentName?: string | null;
  licenseNumber?: string | null;
  yearsOfExperience?: number | null;
  isActive: boolean;
  profileImageUrl?: string | null;
  professionalBio?: string | null;
  qualificationsSummary?: string | null;
  defaultRoomId?: number | null;
  defaultRoomCode?: string | null;
  defaultRoomName?: string | null;
  room?: string | null;
  history?: WorkHistoryEntry[];
  hasPendingAppointments?: boolean;
  pendingAppointmentsCount?: number;
}

export interface AdminDoctorDepartmentOption {
  id: number;
  code: string;
  name: string;
  isActive: boolean;
}

export interface AdminDoctorRoomOption {
  id: number;
  roomCode: string;
  name: string;
  label: string;
  departmentName: string;
  roomType: string;
  status: string;
}

export interface DoctorServiceAuthorizationOption {
  serviceId: number;
  serviceCode: string;
  name: string;
  departmentId: number | null;
  departmentName: string | null;
  isAuthorized: boolean;
}

export interface DoctorServiceAuthorizationsResponse {
  doctorId: number;
  doctorCode: string;
  doctorName: string;
  hospitalId: number | null;
  departmentId: number | null;
  departmentName: string | null;
  services: DoctorServiceAuthorizationOption[];
}

export interface AdminDoctorSpecialtyOption {
  id: number;
  code: string;
  name: string;
}

export interface AdminDoctorStaffOption {
  staffId: number;
  code: string;
  fullName: string;
  email: string;
  roleCode: string;
  department: string;
  status: string;
}

interface DoctorAdminListApiResponseDto {
  data?: DoctorAdminApiItemDto[];
  total?: number;
  page?: number;
  pageSize?: number;
  totalPages?: number;
}

interface ProblemDetailsBody {
  detail?: string;
  title?: string;
  message?: string;
}

export interface AdminDoctorRecord extends Doctor {
  backendId: string;
}

function extractDoctorApiError(error: unknown, fallbackMessage: string): Error {
  if (axios.isAxiosError(error)) {
    const body = error.response?.data as ProblemDetailsBody | undefined;
    const msg = body?.detail || body?.message || body?.title;
    if (msg && msg.trim().length > 0) return new Error(msg.trim());
  }
  if (error instanceof Error) return error;
  return new Error(fallbackMessage);
}

function parseQualifications(
  raw?: string | null,
  explicitHistory?: WorkHistoryEntry[],
): { scope: string; history: WorkHistoryEntry[] } {
  if (!raw) {
    return { scope: '', history: explicitHistory ?? [] };
  }
  const parts = raw.split('\n---\n');
  const scope = parts[0]?.trim() ?? '';
  if (explicitHistory && explicitHistory.length > 0) {
    return { scope, history: explicitHistory };
  }
  if (parts.length > 1 && parts[1]) {
    const history = parts[1]
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        const sep = line.indexOf(': ');
        if (sep > 0) {
          return { year: line.slice(0, sep).trim(), description: line.slice(sep + 2).trim() };
        }
        return { year: '', description: line };
      });
    return { scope, history };
  }
  return { scope, history: [] };
}

function serializeQualifications(scope: string, history: WorkHistoryEntry[]): string {
  const validHistory = history.filter((h) => h.year.trim() || h.description.trim());
  if (validHistory.length === 0) return scope.trim();
  const serializedHistory = validHistory
    .map((h) =>
      h.year.trim() ? `${h.year.trim()}: ${h.description.trim()}` : h.description.trim(),
    )
    .join('\n');
  return `${scope.trim()}\n---\n${serializedHistory}`;
}

export function mapAdminDoctorDto(dto: DoctorAdminApiItemDto): AdminDoctorRecord {
  const { scope, history } = parseQualifications(dto.qualificationsSummary, dto.history);
  const formattedRoom =
    dto.room ||
    (dto.defaultRoomCode && dto.defaultRoomName
      ? `${dto.defaultRoomCode} (${dto.defaultRoomName})`
      : dto.defaultRoomCode) ||
    'Chưa phân buồng';
  return {
    backendId: String(dto.id),
    id: dto.doctorCode || `DOC-${String(dto.id).padStart(4, '0')}`,
    staffId: dto.staffCode || (dto.staffId ? `STF-${dto.staffId}` : ''),
    name: dto.fullName,
    email: dto.email || '',
    degree: dto.degree || '',
    specialty: dto.specialtyName || '',
    hospitalId: dto.hospitalId ?? null,
    departmentId: dto.departmentId ?? null,
    department: dto.departmentName || '',
    license: dto.licenseNumber || '',
    defaultRoomId: dto.defaultRoomId ?? null,
    room: formattedRoom,
    phone: dto.phone || '',
    experience: dto.yearsOfExperience ?? 0,
    scope,
    biography: dto.professionalBio || '',
    active: dto.isActive,
    portrait: dto.profileImageUrl || undefined,
    history,
    hasPendingAppointments: dto.hasPendingAppointments ?? (dto.pendingAppointmentsCount ?? 0) > 0,
    pendingAppointmentsCount: dto.pendingAppointmentsCount ?? 0,
  };
}

export async function fetchAdminDoctorsApi(): Promise<AdminDoctorRecord[]> {
  try {
    const { data } = await apiClient.get<DoctorAdminListApiResponseDto | DoctorAdminApiItemDto[]>(
      '/admin/doctors',
      { params: { page: 1, pageSize: 100 } },
    );
    const raw = Array.isArray(data) ? data : (data.data ?? []);
    return raw.map(mapAdminDoctorDto);
  } catch (error) {
    throw extractDoctorApiError(error, 'Không thể tải danh sách bác sĩ.');
  }
}

export async function createAdminDoctorApi(doctor: Doctor): Promise<AdminDoctorRecord> {
  try {
    const { data } = await apiClient.post<DoctorAdminApiItemDto>('/admin/doctors', {
      doctorCode: doctor.id,
      id: doctor.id,
      staffCode: doctor.staffId,
      department: doctor.department,
      specialty: doctor.specialty,
      degree: doctor.degree,
      license: doctor.license,
      experience: doctor.experience,
      biography: doctor.biography,
      scope: serializeQualifications(doctor.scope, doctor.history),
      portrait: doctor.portrait ?? null,
      phone: doctor.phone,
      defaultRoomId: doctor.defaultRoomId ?? null,
      room: doctor.room,
      active: doctor.active,
    });
    return mapAdminDoctorDto({
      ...data,
      history: doctor.history,
    });
  } catch (error) {
    throw extractDoctorApiError(error, 'Không thể tạo hồ sơ bác sĩ.');
  }
}

export async function updateAdminDoctorApi(
  idOrCode: string,
  doctor: Doctor,
): Promise<AdminDoctorRecord> {
  try {
    const { data } = await apiClient.put<DoctorAdminApiItemDto>(
      `/admin/doctors/${encodeURIComponent(idOrCode)}`,
      {
        name: doctor.name,
        fullName: doctor.name,
        department: doctor.department,
        specialty: doctor.specialty,
        degree: doctor.degree,
        license: doctor.license,
        yearsOfExperience: doctor.experience,
        profileImageUrl: doctor.portrait ?? null,
        biography: doctor.biography,
        qualificationsSummary: serializeQualifications(doctor.scope, doctor.history),
        defaultRoomId: doctor.defaultRoomId ?? null,
        room: doctor.room,
        phone: doctor.phone,
        isActive: doctor.active,
      },
    );
    return mapAdminDoctorDto({
      ...data,
      history: doctor.history,
    });
  } catch (error) {
    throw extractDoctorApiError(error, 'Không thể cập nhật hồ sơ bác sĩ.');
  }
}

export async function fetchDoctorDepartmentsApi(): Promise<AdminDoctorDepartmentOption[]> {
  try {
    const { data } = await apiClient.get<
      | {
          data?: Array<{
            id: number;
            code?: string;
            name: string;
            isActive?: boolean;
            status?: string;
          }>;
        }
      | Array<{ id: number; code?: string; name: string; isActive?: boolean; status?: string }>
    >('/admin/departments', { params: { page: 1, pageSize: 100 } });
    const raw = Array.isArray(data) ? data : (data?.data ?? []);
    return raw.map((d) => ({
      id: d.id,
      code: d.code ?? '',
      name: d.name,
      isActive: d.isActive ?? d.status === 'ACTIVE',
    }));
  } catch (error) {
    throw extractDoctorApiError(error, 'Không thể tải danh mục khoa phòng.');
  }
}

export async function fetchDoctorRoomsApi(): Promise<AdminDoctorRoomOption[]> {
  try {
    const { data } = await apiClient.get<
      | {
          data?: Array<{
            id: number;
            roomCode: string;
            name: string;
            departmentName?: string | null;
            roomType?: string | null;
            status?: string | null;
            isActive?: boolean;
          }>;
        }
      | Array<{
          id: number;
          roomCode: string;
          name: string;
          departmentName?: string | null;
          roomType?: string | null;
          status?: string | null;
          isActive?: boolean;
        }>
    >('/admin/rooms', { params: { page: 1, pageSize: 100, roomType: 'EXAMINATION' } });
    const raw = Array.isArray(data) ? data : (data?.data ?? []);
    return raw.map((r) => ({
      id: r.id,
      roomCode: r.roomCode,
      name: r.name,
      label: `${r.roomCode} (${r.name})`,
      departmentName: r.departmentName ?? '',
      roomType: (r.roomType ?? 'EXAMINATION').toUpperCase(),
      status: (r.status ?? (r.isActive === false ? 'INACTIVE' : 'ACTIVE')).toUpperCase(),
    }));
  } catch (error) {
    throw extractDoctorApiError(error, 'Không thể tải danh mục buồng khám.');
  }
}

export async function fetchDoctorSpecialtiesApi(): Promise<AdminDoctorSpecialtyOption[]> {
  try {
    const { data } = await apiClient.get<AdminDoctorSpecialtyOption[]>(
      '/admin/doctors/specialties',
    );
    return Array.isArray(data) ? data : [];
  } catch (error) {
    throw extractDoctorApiError(error, 'Không thể tải danh mục chuyên khoa.');
  }
}

export async function fetchDoctorStaffOptionsApi(): Promise<AdminDoctorStaffOption[]> {
  try {
    const { data } = await apiClient.get<
      | {
          data?: Array<{
            staffId: number;
            code: string;
            fullName: string;
            email?: string;
            roleCode?: string;
            department?: string;
            status?: string;
          }>;
        }
      | Array<{
          staffId: number;
          code: string;
          fullName: string;
          email?: string;
          roleCode?: string;
          department?: string;
          status?: string;
        }>
    >('/admin/staff', { params: { page: 1, pageSize: 100 } });
    const raw = Array.isArray(data) ? data : (data?.data ?? []);
    return raw.map((s) => ({
      staffId: s.staffId,
      code: s.code,
      fullName: s.fullName,
      email: s.email ?? '',
      roleCode: s.roleCode ?? '',
      department: s.department ?? '',
      status: (s.status ?? 'ACTIVE').toUpperCase(),
    }));
  } catch (error) {
    throw extractDoctorApiError(error, 'Không thể tải danh sách nhân sự.');
  }
}

export async function deactivateAdminDoctorApi(idOrCode: string, reason?: string): Promise<void> {
  try {
    await apiClient.patch(`/admin/doctors/${encodeURIComponent(idOrCode)}/deactivate`, {
      reason: reason ?? 'Tạm ngừng nhận lịch từ cổng quản trị',
    });
  } catch (error) {
    throw extractDoctorApiError(error, 'Không thể ngừng hoạt động bác sĩ.');
  }
}

export async function reactivateAdminDoctorApi(idOrCode: string): Promise<void> {
  try {
    await apiClient.patch(`/admin/doctors/${encodeURIComponent(idOrCode)}/reactivate`, {});
  } catch (error) {
    throw extractDoctorApiError(error, 'Không thể kích hoạt lại hồ sơ bác sĩ.');
  }
}

export async function fetchDoctorServiceAuthorizationsApi(
  idOrCode: string,
): Promise<DoctorServiceAuthorizationsResponse> {
  try {
    const { data } = await apiClient.get<DoctorServiceAuthorizationsResponse>(
      `/admin/doctors/${encodeURIComponent(idOrCode)}/services`,
    );
    return data;
  } catch (error) {
    throw extractDoctorApiError(error, 'Không thể tải danh sách dịch vụ phân quyền của bác sĩ.');
  }
}

export async function updateDoctorServiceAuthorizationsApi(
  idOrCode: string,
  serviceIds: number[],
): Promise<DoctorServiceAuthorizationsResponse> {
  try {
    const { data } = await apiClient.put<DoctorServiceAuthorizationsResponse>(
      `/admin/doctors/${encodeURIComponent(idOrCode)}/services`,
      { serviceIds },
    );
    return data;
  } catch (error) {
    throw extractDoctorApiError(error, 'Không thể cập nhật phân quyền dịch vụ khám cho bác sĩ.');
  }
}

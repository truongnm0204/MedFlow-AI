import { apiClient } from '@/shared/lib/axios';
import { getErrorMessage } from '@/shared/lib/get-error-message';

import type {
  AdminHospitalDependencySummary,
  AdminHospitalItem,
  AdminHospitalListResponse,
  CreateHospitalPayload,
  GetAdminHospitalsParams,
  UpdateHospitalPayload,
} from '../types/hospital.types';

export async function fetchAdminHospitalsApi(
  params: GetAdminHospitalsParams = {},
): Promise<AdminHospitalListResponse> {
  try {
    const { data } = await apiClient.get<AdminHospitalListResponse>('/admin/hospitals', {
      params: {
        keyword: params.keyword?.trim() || undefined,
        status: params.status || 'ALL',
        page: params.page ?? 1,
        pageSize: params.pageSize ?? 50,
      },
    });
    return data;
  } catch (error) {
    throw new Error(getErrorMessage(error, 'Không thể tải danh sách cơ sở y tế.'));
  }
}

export async function fetchAdminHospitalByIdApi(id: string | number): Promise<AdminHospitalItem> {
  try {
    const { data } = await apiClient.get<AdminHospitalItem>(`/admin/hospitals/${id}`);
    return data;
  } catch (error) {
    throw new Error(getErrorMessage(error, 'Không thể tải thông tin cơ sở y tế.'));
  }
}

export async function createAdminHospitalApi(
  payload: CreateHospitalPayload,
): Promise<AdminHospitalItem> {
  try {
    const { data } = await apiClient.post<AdminHospitalItem>('/admin/hospitals', payload);
    return data;
  } catch (error) {
    throw new Error(getErrorMessage(error, 'Không thể tạo cơ sở y tế mới.'));
  }
}

export async function updateAdminHospitalApi(
  id: string | number,
  payload: UpdateHospitalPayload,
): Promise<AdminHospitalItem> {
  try {
    const { data } = await apiClient.put<AdminHospitalItem>(`/admin/hospitals/${id}`, payload);
    return data;
  } catch (error) {
    throw new Error(getErrorMessage(error, 'Không thể cập nhật thông tin cơ sở y tế.'));
  }
}

export async function checkHospitalDependenciesApi(
  id: string | number,
): Promise<AdminHospitalDependencySummary> {
  try {
    const { data } = await apiClient.get<AdminHospitalDependencySummary>(
      `/admin/hospitals/${id}/dependencies`,
    );
    return data;
  } catch (error) {
    throw new Error(getErrorMessage(error, 'Không thể kiểm tra đơn vị trực thuộc của cơ sở.'));
  }
}

export async function deactivateAdminHospitalApi(id: string | number): Promise<AdminHospitalItem> {
  try {
    const { data } = await apiClient.patch<AdminHospitalItem>(`/admin/hospitals/${id}/deactivate`);
    return data;
  } catch (error) {
    throw new Error(getErrorMessage(error, 'Không thể ngừng hoạt động cơ sở y tế.'));
  }
}

export async function reactivateAdminHospitalApi(id: string | number): Promise<AdminHospitalItem> {
  try {
    const { data } = await apiClient.patch<AdminHospitalItem>(`/admin/hospitals/${id}/reactivate`);
    return data;
  } catch (error) {
    throw new Error(getErrorMessage(error, 'Không thể kích hoạt lại cơ sở y tế.'));
  }
}

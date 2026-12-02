import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { apiClient } from '@/shared/lib/axios';

import {
  deleteDoctorCapacityApi,
  fetchDoctorCapacityApi,
  fetchDoctorCapacityListApi,
  updateDoctorCapacityApi,
} from '../api/capacity.api';

const DETAIL_DTO = {
  doctorId: 42,
  doctorCode: 'DOC-0042',
  doctorName: 'BS. CKI Nguyễn Văn A',
  hospitalId: 1,
  dailyPatientLimit: null,
  shiftPatientLimit: 6,
  version: 2,
  effectiveFrom: '2026-12-02T08:00:00',
  todayDailyUsed: 3,
  todayShiftUsed: 1,
  todayShiftCode: 'MORNING',
};

describe('doctor capacity API (real B2 contract)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('maps null limits to unlimited and keeps today usage from GET detail', async () => {
    const getSpy = vi.spyOn(apiClient, 'get').mockResolvedValueOnce({ data: DETAIL_DTO });

    const config = await fetchDoctorCapacityApi('42');

    expect(getSpy).toHaveBeenCalledWith('/admin/doctors/42/capacity');
    expect(config).toEqual({
      doctorId: '42',
      doctorCode: 'DOC-0042',
      doctorName: 'BS. CKI Nguyễn Văn A',
      dailyPatientLimit: null,
      shiftPatientLimit: 6,
      todayDailyUsed: 3,
      todayShiftUsed: 1,
      todayShiftCode: 'MORNING',
      version: 2,
      effectiveFrom: '2026-12-02T08:00:00',
    });
  });

  it('loads GET /admin/doctor-capacities and maps the items list', async () => {
    const getSpy = vi.spyOn(apiClient, 'get').mockResolvedValueOnce({
      data: {
        items: [
          DETAIL_DTO,
          {
            ...DETAIL_DTO,
            doctorId: 43,
            doctorCode: 'DOC-0043',
            todayDailyUsed: null,
            todayShiftUsed: null,
            todayShiftCode: null,
          },
        ],
      },
    });

    const items = await fetchDoctorCapacityListApi();

    expect(getSpy).toHaveBeenCalledWith('/admin/doctor-capacities');
    expect(items).toHaveLength(2);
    expect(items[0]?.doctorId).toBe('42');
    expect(items[0]?.dailyPatientLimit).toBeNull();
    expect(items[1]?.doctorId).toBe('43');
    expect(items[1]?.todayShiftCode).toBeNull();
  });

  it('sends null limits in the PUT body to clear a limit', async () => {
    const putSpy = vi.spyOn(apiClient, 'put').mockResolvedValueOnce({
      data: { ...DETAIL_DTO, dailyPatientLimit: null, shiftPatientLimit: null },
    });

    const saved = await updateDoctorCapacityApi('42', {
      dailyPatientLimit: null,
      shiftPatientLimit: null,
    });

    expect(putSpy).toHaveBeenCalledWith('/admin/doctors/42/capacity', {
      dailyPatientLimit: null,
      shiftPatientLimit: null,
    });
    expect(saved.dailyPatientLimit).toBeNull();
    expect(saved.shiftPatientLimit).toBeNull();
  });

  it('resets the configuration to unlimited via DELETE', async () => {
    const deleteSpy = vi.spyOn(apiClient, 'delete').mockResolvedValueOnce({
      data: { ...DETAIL_DTO, dailyPatientLimit: null, shiftPatientLimit: null },
    });

    const reset = await deleteDoctorCapacityApi('42');

    expect(deleteSpy).toHaveBeenCalledWith('/admin/doctors/42/capacity');
    expect(reset.dailyPatientLimit).toBeNull();
    expect(reset.shiftPatientLimit).toBeNull();
  });

  it('rejects an out-of-contract payload instead of silently coercing', async () => {
    vi.spyOn(apiClient, 'get').mockResolvedValueOnce({
      data: { ...DETAIL_DTO, shiftPatientLimit: 0 },
    });

    await expect(fetchDoctorCapacityApi('42')).rejects.toThrow(
      'Dữ liệu cấu hình công suất từ máy chủ không hợp lệ.',
    );
  });
});

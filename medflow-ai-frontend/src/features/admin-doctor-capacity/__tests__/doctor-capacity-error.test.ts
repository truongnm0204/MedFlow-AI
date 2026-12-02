import { AxiosError, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios';
import { describe, expect, it } from 'vitest';

import {
  getDoctorCapacityErrorCode,
  resolveDoctorCapacityError,
} from '@/shared/lib/doctor-capacity-error';

function makeConflictError(data: unknown): AxiosError {
  const config = { headers: {} } as InternalAxiosRequestConfig;
  const response: AxiosResponse = {
    data,
    status: 409,
    statusText: 'Conflict',
    headers: {},
    config,
  };
  return new AxiosError(
    'Request failed with status code 409',
    'ERR_BAD_REQUEST',
    config,
    {},
    response,
  );
}

describe('resolveDoctorCapacityError', () => {
  it('maps DOCTOR_DAILY_CAPACITY_REACHED to a clear Vietnamese message', () => {
    const error = makeConflictError({
      status: 409,
      title: 'Conflict',
      code: 'DOCTOR_DAILY_CAPACITY_REACHED',
    });

    expect(getDoctorCapacityErrorCode(error)).toBe('DOCTOR_DAILY_CAPACITY_REACHED');
    expect(resolveDoctorCapacityError(error)).toContain('giới hạn BN trong ngày');
  });

  it('maps DOCTOR_SHIFT_CAPACITY_REACHED to a clear Vietnamese message', () => {
    const error = makeConflictError({ code: 'DOCTOR_SHIFT_CAPACITY_REACHED' });

    expect(resolveDoctorCapacityError(error)).toContain('giới hạn BN trong ca');
  });

  it('returns null for other conflict codes or non-axios errors', () => {
    expect(resolveDoctorCapacityError(makeConflictError({ code: 'OTHER_CONFLICT' }))).toBeNull();
    expect(resolveDoctorCapacityError(makeConflictError({ detail: 'Conflict' }))).toBeNull();
    expect(resolveDoctorCapacityError(new Error('network'))).toBeNull();
  });
});

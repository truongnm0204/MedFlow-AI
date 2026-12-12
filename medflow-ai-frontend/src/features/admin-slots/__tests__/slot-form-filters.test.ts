import { describe, expect, it } from 'vitest';

import {
  formatSlotDoctorOptionLabel,
  isDoctorSameDepartment,
  matchesHospitalScope,
} from '../lib/slot-form-filters';

describe('slot-form-filters (#973, #983, #987)', () => {
  it('filters by hospitalId rather than facility name even when two hospitals share the same name', () => {
    expect(matchesHospitalScope(2, 'Cơ sở Trùng Tên', 1, 'Cơ sở Trùng Tên')).toBe(false);
    expect(matchesHospitalScope(1, 'Tên mới sau đổi', 1, 'Tên cũ')).toBe(true);
    expect(matchesHospitalScope(null, 'Cơ sở A', null, 'Cơ sở A')).toBe(true);
    expect(matchesHospitalScope(null, 'Cơ sở B', null, 'Cơ sở A')).toBe(false);
  });

  it('detects same-department vs cross-department doctors and formats labels clearly', () => {
    const cardioService = {
      hospitalId: 1,
      departmentId: 2,
      departmentName: 'Khoa Tim mạch',
    };

    expect(isDoctorSameDepartment(2, 'Khoa Tim mạch', cardioService)).toBe(true);
    expect(isDoctorSameDepartment(1, 'Khoa Nội', cardioService)).toBe(false);

    expect(formatSlotDoctorOptionLabel('BS. A', 'Tim mạch', true, true)).toBe(
      'BS. A (Tim mạch) — Cùng khoa',
    );
    expect(formatSlotDoctorOptionLabel('BS. B', 'Nội tiết', true, false)).toBe(
      'BS. B (Nội tiết) — Khác khoa (cần đã cấp quyền dịch vụ)',
    );
  });
});

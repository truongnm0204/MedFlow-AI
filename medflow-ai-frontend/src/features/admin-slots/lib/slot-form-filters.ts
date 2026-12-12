export interface SlotDepartmentScope {
  hospitalId?: number | null;
  departmentId?: number | null;
  departmentName?: string | null;
}

/**
 * Ưu tiên đối chiếu theo `hospitalId` thay vì tên cơ sở (`facility`) để tránh sai lệch
 * khi hai cơ sở trùng tên hoặc đổi tên; chỉ fallback về tên cơ sở khi mock/legacy thiếu `hospitalId`.
 */
export function matchesHospitalScope(
  itemHospitalId?: number | null,
  itemFacility?: string | null,
  targetHospitalId?: number | null,
  targetFacility?: string | null,
): boolean {
  if (targetHospitalId != null && itemHospitalId != null) {
    return itemHospitalId === targetHospitalId;
  }

  if (targetFacility && itemFacility && itemFacility !== 'Cơ sở y tế') {
    return itemFacility === targetFacility;
  }

  return true;
}

/**
 * Kiểm tra bác sĩ có cùng khoa với dịch vụ đang chọn hay không.
 * Nếu thiếu metadata khoa từ payload tối giản/mock, coi như không có cảnh báo lệch khoa.
 */
export function isDoctorSameDepartment(
  doctorDepartmentId?: number | null,
  doctorDepartment?: string | null,
  service?: SlotDepartmentScope | null,
): boolean {
  if (!service) return true;

  if (service.departmentId != null && doctorDepartmentId != null) {
    return doctorDepartmentId === service.departmentId;
  }

  const serviceDept = service.departmentName?.trim().toLowerCase();
  const docDept = doctorDepartment?.trim().toLowerCase();
  if (serviceDept && docDept) {
    return docDept === serviceDept;
  }

  return true;
}

export function formatSlotDoctorOptionLabel(
  name: string,
  specialtyOrDept: string,
  hasSelectedService: boolean,
  sameDepartment: boolean,
): string {
  const base = specialtyOrDept ? `${name} (${specialtyOrDept})` : name;
  if (!hasSelectedService) return base;
  return sameDepartment ? `${base} — Cùng khoa` : `${base} — Khác khoa (cần đã cấp quyền dịch vụ)`;
}

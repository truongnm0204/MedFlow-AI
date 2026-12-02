/**
 * PROVISIONAL contract — owner chốt 02/12.
 * Endpoint `/admin/diagnostic-staff-assignments` chưa merge ở backend. FE chỉ hiển thị đúng
 * dữ liệu server trả; lỗi mạng/empty là trạng thái thật, không dùng mock.
 */
export interface DiagnosticStaffAssignment {
  assignmentId: number;
  staffId: number;
  staffCode: string;
  staffName: string;
  servicePointId: number;
  servicePointCode: string;
  servicePointName: string;
  roomCode: string | null;
  roomName: string | null;
  effectiveFrom: string;
  effectiveTo: string;
  reason: string | null;
  isActive: boolean;
}

export interface DiagnosticStaffAssignmentListResponse {
  items: DiagnosticStaffAssignment[];
  total: number;
}

export interface DiagnosticStaffAssignmentFilters {
  servicePointId?: number;
  staffId?: number;
  /** Ngày lọc theo định dạng YYYY-MM-DD. */
  date?: string;
}

export interface CreateDiagnosticStaffAssignmentPayload {
  staffId: number;
  servicePointId: number;
  effectiveFrom: string;
  effectiveTo: string;
  reason: string | null;
}

export interface UpdateDiagnosticStaffAssignmentPayload {
  effectiveTo: string | null;
  reason: string | null;
}

export interface AssignmentOption {
  value: string;
  label: string;
}

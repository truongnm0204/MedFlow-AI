/**
 * Contract đã merge ở backend (BE 3d32f40).
 * Endpoint `/admin/diagnostic-staff-assignments` trả dữ liệu thật; ngày là DateOnly dạng
 * `YYYY-MM-DD`, `effectiveTo` null nghĩa là không thời hạn. Không dùng mock/fallback.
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
  effectiveTo: string | null;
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
  /** DateOnly dạng YYYY-MM-DD. */
  effectiveFrom: string;
  /** DateOnly dạng YYYY-MM-DD; null/undefined = không thời hạn. */
  effectiveTo?: string | null;
  reason?: string | null;
}

export interface UpdateDiagnosticStaffAssignmentPayload {
  staffId?: number;
  servicePointId?: number;
  /** DateOnly dạng YYYY-MM-DD. */
  effectiveFrom?: string;
  /** DateOnly dạng YYYY-MM-DD. */
  effectiveTo?: string | null;
  reason?: string | null;
  isActive?: boolean;
}

export interface AssignmentOption {
  value: string;
  label: string;
}

export interface DiagnosticStaffAssignmentOptions {
  staff: Array<{
    staffId: number;
    staffCode: string;
    fullName: string;
    departmentName: string | null;
  }>;
  servicePoints: Array<{
    servicePointId: number;
    name: string;
    roomCode: string | null;
    roomName: string | null;
  }>;
}

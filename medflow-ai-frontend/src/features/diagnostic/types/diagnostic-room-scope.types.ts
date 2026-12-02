/**
 * Contract chốt của `GET /diagnostic/me/assignment` (Item 171 QĐ1).
 * Nhân viên CLS có thể phụ trách nhiều điểm phục vụ; UI phải chịu được lỗi/empty thật,
 * tuyệt đối không bịa dữ liệu và không fallback sang dữ liệu toàn khoa.
 * Ngày là DateOnly dạng `YYYY-MM-DD`.
 */
export interface MyDiagnosticAssignmentItem {
  assignmentId: number;
  servicePointId: number;
  servicePointCode: string | null;
  servicePointName: string;
  roomId: number | null;
  roomCode: string | null;
  roomName: string | null;
  roomLocation: string | null;
  effectiveFrom: string;
  effectiveTo: string | null;
  isActive: boolean;
}

export interface MyDiagnosticAssignment {
  isAssigned: boolean;
  assignments: MyDiagnosticAssignmentItem[];
  defaultServicePointId: number | null;
}

/**
 * Contract đã merge ở backend (BE 3d32f40): `GET /diagnostic/me/assignment`.
 * UI phải chịu được lỗi/empty thật, tuyệt đối không bịa dữ liệu và không fallback
 * sang dữ liệu toàn khoa. Ngày là DateOnly dạng `YYYY-MM-DD`.
 */
export interface MyDiagnosticAssignment {
  assignmentId: number | null;
  isAssigned: boolean;
  servicePointId: number | null;
  servicePointCode: string | null;
  servicePointName: string | null;
  roomId: number | null;
  roomCode: string | null;
  roomName: string | null;
  roomLocation: string | null;
  effectiveFrom: string | null;
  effectiveTo: string | null;
}

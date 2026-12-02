/**
 * Contract đã merge ở backend (BE 3d32f40): `GET /doctor/me/duty-room`.
 * `null` nghĩa là ngoài ca trực.
 */
export interface DoctorDutyRoom {
  roomId: number | null;
  roomCode: string | null;
  roomName: string | null;
  servicePointId: number | null;
  servicePointName: string | null;
  slotStartsAt: string | null;
  slotEndsAt: string | null;
}

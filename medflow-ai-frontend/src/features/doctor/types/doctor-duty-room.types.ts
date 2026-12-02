/**
 * PROVISIONAL contract — owner chốt 02/12.
 * `GET /doctor/me/duty-room` chưa merge ở backend; `null` nghĩa là ngoài ca trực.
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

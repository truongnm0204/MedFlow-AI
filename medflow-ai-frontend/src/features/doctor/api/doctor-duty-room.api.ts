import { apiClient } from '@/shared/lib/axios';

import type { DoctorDutyRoom } from '../types/doctor-duty-room.types';

/**
 * Contract đã merge ở backend (BE 3d32f40): `GET /doctor/me/duty-room`.
 * Response `null` = ngoài ca trực.
 */
export async function fetchMyDoctorDutyRoomApi(): Promise<DoctorDutyRoom | null> {
  const { data } = await apiClient.get<DoctorDutyRoom | null>('/doctor/me/duty-room');
  return data ?? null;
}

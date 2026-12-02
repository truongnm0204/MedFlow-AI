import { apiClient } from '@/shared/lib/axios';

import type { DoctorDutyRoom } from '../types/doctor-duty-room.types';

/**
 * PROVISIONAL contract — owner chốt 02/12.
 * `GET /doctor/me/duty-room` chưa merge ở backend. Response `null` = ngoài ca trực.
 */
export async function fetchMyDoctorDutyRoomApi(): Promise<DoctorDutyRoom | null> {
  const { data } = await apiClient.get<DoctorDutyRoom | null>('/doctor/me/duty-room');
  return data ?? null;
}

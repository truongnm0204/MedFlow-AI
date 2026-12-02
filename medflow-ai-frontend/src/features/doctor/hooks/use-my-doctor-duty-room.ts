import { useQuery } from '@tanstack/react-query';

import { fetchMyDoctorDutyRoomApi } from '../api/doctor-duty-room.api';

/**
 * Nguồn duy nhất cho "phòng đang trực" của bác sĩ.
 * Contract đã merge ở backend (BE 3d32f40).
 */
export function useMyDoctorDutyRoom() {
  return useQuery({
    queryKey: ['doctor', 'me-duty-room'],
    queryFn: fetchMyDoctorDutyRoomApi,
    staleTime: 30_000,
  });
}

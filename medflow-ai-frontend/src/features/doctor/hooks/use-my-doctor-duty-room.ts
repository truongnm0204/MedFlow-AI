import { useQuery } from '@tanstack/react-query';

import { fetchMyDoctorDutyRoomApi } from '../api/doctor-duty-room.api';

/**
 * Nguồn duy nhất cho "phòng đang trực" của bác sĩ.
 * PROVISIONAL contract — owner chốt 02/12; endpoint backend chưa merge.
 */
export function useMyDoctorDutyRoom() {
  return useQuery({
    queryKey: ['doctor', 'me-duty-room'],
    queryFn: fetchMyDoctorDutyRoomApi,
    staleTime: 30_000,
  });
}

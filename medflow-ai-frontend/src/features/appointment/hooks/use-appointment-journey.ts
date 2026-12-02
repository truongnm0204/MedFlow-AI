import { useQuery } from '@tanstack/react-query';

import { fetchAppointmentJourneyApi } from '../api/appointment-journey.api';

/**
 * Hook dự phòng khi màn hình chỉ có `appointmentId` mà chưa có sẵn `journey` trong payload.
 * Mặc định tắt để không phát sinh request lặp với detail/list.
 */
export function useAppointmentJourney(appointmentId?: string | null, enabled = false) {
  const normalized = appointmentId?.trim() ?? '';

  return useQuery({
    queryKey: ['appointment', 'journey', normalized],
    queryFn: () => fetchAppointmentJourneyApi(normalized),
    enabled: enabled && Boolean(normalized),
    staleTime: 30_000,
  });
}

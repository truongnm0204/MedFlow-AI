import { useQuery } from '@tanstack/react-query';

import { fetchHospitalsApi } from '../api/hospital.api';
import type { Hospital } from '../types/booking-entry.types';

export function useHospitals(enabled = true) {
  return useQuery<Hospital[], Error>({
    queryKey: ['booking-hospitals'],
    queryFn: fetchHospitalsApi,
    enabled,
    staleTime: 5 * 60 * 1000,
  });
}

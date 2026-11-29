import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import {
  fetchAdministrativeCheckoutStatus,
  submitAdministrativeCheckout,
} from '../api/administrative-checkout.api';
import type { AdministrativeCheckoutRequest } from '../types/administrative-checkout.types';

export const ADMINISTRATIVE_CHECKOUT_QUERY_KEY = 'administrative-checkout';

export function useAdministrativeCheckoutStatus(visitCode: string | null, enabled = true) {
  return useQuery({
    queryKey: [ADMINISTRATIVE_CHECKOUT_QUERY_KEY, visitCode],
    queryFn: () => fetchAdministrativeCheckoutStatus(visitCode!),
    enabled: enabled && Boolean(visitCode),
  });
}

export function useSubmitAdministrativeCheckout(visitCode: string | null) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: AdministrativeCheckoutRequest) => {
      if (!visitCode) throw new Error('Thiếu mã lượt khám để check-out.');
      return submitAdministrativeCheckout(visitCode, body);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: [ADMINISTRATIVE_CHECKOUT_QUERY_KEY, visitCode],
      });
    },
  });
}

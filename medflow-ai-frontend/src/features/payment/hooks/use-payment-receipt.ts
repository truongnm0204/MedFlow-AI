import { useMutation, useQuery } from '@tanstack/react-query';

import { fetchPaymentReceipt, printPaymentReceipt } from '../api/payment-receipt.api';

export const PAYMENT_RECEIPT_QUERY_KEY = 'payment-receipt';

export function usePaymentReceipt(
  visitCode: string | null,
  paymentIdOrCode: string | null,
  enabled = true,
) {
  return useQuery({
    queryKey: [PAYMENT_RECEIPT_QUERY_KEY, visitCode, paymentIdOrCode],
    queryFn: () => fetchPaymentReceipt(visitCode!, paymentIdOrCode!),
    enabled: enabled && Boolean(visitCode && paymentIdOrCode),
  });
}

export function usePrintPaymentReceipt() {
  return useMutation({
    mutationFn: (input: { visitCode: string; paymentIdOrCode: string }) =>
      printPaymentReceipt(input.visitCode, input.paymentIdOrCode),
  });
}

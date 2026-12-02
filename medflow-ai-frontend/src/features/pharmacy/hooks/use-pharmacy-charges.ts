import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import type {
  CollectCashPaymentRequest,
  GenerateQrPaymentResponse,
} from '@/features/payment/types/payment.types';

import {
  collectPharmacyCashPaymentApi,
  fetchPharmacyVisitChargesApi,
  generatePharmacyQrPaymentApi,
  type GeneratePharmacyQrPaymentRequest,
} from '../api/pharmacy-charge.api';

function useChargeInvalidation(visitIdOrCode: string, rxCode?: string) {
  const queryClient = useQueryClient();
  const visitCode = visitIdOrCode.trim();
  const dispenseCode = rxCode?.trim() || '';

  return () => {
    void queryClient.invalidateQueries({
      queryKey: ['pharmacy', 'visit-charges', visitCode],
    });
    if (dispenseCode) {
      // Sau khi thu tiền, ngữ cảnh các bước + ngữ cảnh bàn giao phải tải lại để hết bị chặn.
      void queryClient.invalidateQueries({
        queryKey: ['pharmacy', 'dispense-context', dispenseCode],
        exact: true,
      });
      void queryClient.invalidateQueries({
        queryKey: ['pharmacy', 'dispense-confirm-context', dispenseCode],
        exact: true,
      });
      void queryClient.invalidateQueries({
        queryKey: ['pharmacy', 'prepare-context', dispenseCode],
        exact: true,
      });
      void queryClient.invalidateQueries({ queryKey: ['pharmacy', 'dispense-queue'] });
    }
  };
}

/** Danh sách khoản thu (gồm dòng MEDICINE) của lượt khám tại quầy thuốc. */
export function usePharmacyVisitCharges(visitIdOrCode: string | undefined) {
  const code = visitIdOrCode?.trim() || '';
  return useQuery({
    queryKey: ['pharmacy', 'visit-charges', code] as const,
    queryFn: () => fetchPharmacyVisitChargesApi(code),
    enabled: code.length > 0,
    retry: false,
  });
}

export function useCollectPharmacyCashMutation(visitIdOrCode: string, rxCode?: string) {
  const invalidate = useChargeInvalidation(visitIdOrCode, rxCode);
  return useMutation({
    mutationFn: (payload: CollectCashPaymentRequest) =>
      collectPharmacyCashPaymentApi(visitIdOrCode, payload),
    onSuccess: () => {
      invalidate();
    },
  });
}

export function useGeneratePharmacyQrMutation(visitIdOrCode: string, rxCode?: string) {
  const invalidate = useChargeInvalidation(visitIdOrCode, rxCode);
  return useMutation<GenerateQrPaymentResponse, Error, GeneratePharmacyQrPaymentRequest>({
    mutationFn: (payload) => generatePharmacyQrPaymentApi(visitIdOrCode, payload),
    onSuccess: () => {
      invalidate();
    },
  });
}

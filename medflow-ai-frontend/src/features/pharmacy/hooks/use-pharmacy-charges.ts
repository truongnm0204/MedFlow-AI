import { useMutation, useQueryClient, type QueryKey } from '@tanstack/react-query';

import type {
  CollectCashPaymentRequest,
  GenerateQrPaymentResponse,
} from '@/features/payment/types/payment.types';
import { useVisitPaymentSettlement } from '@/features/payment/hooks/use-visit-payment-settlement';

import {
  collectPharmacyCashPaymentApi,
  fetchPharmacyVisitChargesApi,
  generatePharmacyQrPaymentApi,
  type GeneratePharmacyQrPaymentRequest,
} from '../api/pharmacy-charge.api';

function buildPharmacySettlementExtraKeys(rxCode?: string): QueryKey[] {
  const dispenseCode = rxCode?.trim() || '';
  if (!dispenseCode) return [];
  return [
    ['pharmacy', 'dispense-context', dispenseCode],
    ['pharmacy', 'dispense-confirm-context', dispenseCode],
    ['pharmacy', 'prepare-context', dispenseCode],
    ['pharmacy', 'dispense-queue'],
  ];
}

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

/**
 * Danh sách khoản thu (gồm dòng MEDICINE) của lượt khám tại quầy thuốc.
 * Realtime `VisitPaymentChanged` + polling fallback — khi webhook ngân hàng đánh PAID,
 * cả ngữ cảnh bàn giao (`dispense-context`...) được invalidate cùng để mở khoá bước xuất thuốc.
 */
export function usePharmacyVisitCharges(visitIdOrCode: string | undefined, rxCode?: string) {
  const code = visitIdOrCode?.trim() || '';
  return useVisitPaymentSettlement(
    code,
    ['pharmacy', 'visit-charges', code],
    fetchPharmacyVisitChargesApi,
    {
      enabled: code.length > 0,
      additionalInvalidateKeys: buildPharmacySettlementExtraKeys(rxCode),
    },
  );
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

import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';

import {
  confirmMedicineDispense,
  fetchDispenseConfirmContext,
  fetchFefoBatchSelectionContext,
  fetchPreparePrescriptionContext,
  searchPharmacyPrescriptions,
  submitFefoBatchSelection,
  submitPreparePrescription,
  type PrescriptionSearchQueryParams,
} from '../api/pharmacy.api';
import type { ConfirmDispensePayload } from '../types/dispense-confirm.types';
import type { SelectFefoBatchesPayload } from '../types/fefo-batch.types';
import type { PreparePrescriptionPayload } from '../types/prepare-medicine.types';

/** Làm mới đúng các key liên quan luồng cấp phát; queue dùng prefix vì key chứa params. */
function invalidateDispenseWorkbench(queryClient: QueryClient, idOrCode: string) {
  const code = idOrCode.trim();
  void queryClient.invalidateQueries({ queryKey: ['pharmacy', 'dispense-queue'] });
  if (!code) return;
  void queryClient.invalidateQueries({
    queryKey: ['pharmacy', 'dispense-context', code],
    exact: true,
  });
  void queryClient.invalidateQueries({
    queryKey: ['pharmacy', 'prepare-context', code],
    exact: true,
  });
  void queryClient.invalidateQueries({
    queryKey: ['pharmacy', 'dispense-confirm-context', code],
    exact: true,
  });
}

function patchDispenseContextStatus(
  queryClient: QueryClient,
  idOrCode: string,
  patch: Record<string, unknown>,
) {
  const code = idOrCode.trim();
  if (!code) return;
  queryClient.setQueryData(['pharmacy', 'dispense-context', code], (prev: unknown) =>
    prev && typeof prev === 'object' ? { ...prev, ...patch } : prev,
  );
}

export function usePharmacyPrescriptionSearch(params?: PrescriptionSearchQueryParams) {
  return useQuery({
    queryKey: ['pharmacy', 'prescriptions', params?.query ?? '', params?.status ?? 'ALL'] as const,
    queryFn: () => searchPharmacyPrescriptions(params),
    retry: false,
  });
}

export function usePreparePrescriptionContext(idOrCode: string | undefined) {
  const code = idOrCode?.trim() || '';
  return useQuery({
    queryKey: ['pharmacy', 'prepare-context', code] as const,
    queryFn: () => fetchPreparePrescriptionContext(code),
    enabled: code.length > 0,
    retry: false,
  });
}

export function useSubmitPreparePrescription(idOrCode: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: PreparePrescriptionPayload) =>
      submitPreparePrescription(idOrCode, payload),
    onSuccess: (response) => {
      void queryClient.invalidateQueries({ queryKey: ['pharmacy', 'prescriptions'] });
      patchDispenseContextStatus(queryClient, idOrCode, {
        status: response.status,
      });
      invalidateDispenseWorkbench(queryClient, idOrCode);
    },
  });
}

export function useFefoBatchSelectionContext(idOrCode: string | undefined) {
  const code = idOrCode?.trim() || '';
  return useQuery({
    queryKey: ['pharmacy', 'fefo-batches', code] as const,
    queryFn: () => fetchFefoBatchSelectionContext(code),
    enabled: code.length > 0,
    retry: false,
  });
}

export function useSubmitFefoBatchSelection(idOrCode: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: SelectFefoBatchesPayload) => submitFefoBatchSelection(idOrCode, payload),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['pharmacy', 'prescriptions'] });
      invalidateDispenseWorkbench(queryClient, idOrCode);
    },
  });
}

export function useDispenseConfirmContext(idOrCode: string | undefined) {
  const code = idOrCode?.trim() || '';
  return useQuery({
    queryKey: ['pharmacy', 'dispense-confirm-context', code] as const,
    queryFn: () => fetchDispenseConfirmContext(code),
    enabled: code.length > 0,
    retry: false,
  });
}

export function useConfirmMedicineDispense(idOrCode: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: ConfirmDispensePayload) => confirmMedicineDispense(idOrCode, payload),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['pharmacy', 'prescriptions'] });
      patchDispenseContextStatus(queryClient, idOrCode, { status: 'DISPENSED' });
      invalidateDispenseWorkbench(queryClient, idOrCode);
    },
  });
}

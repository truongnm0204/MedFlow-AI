import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import {
  approveResultApi,
  deleteDiagnosticResultFile,
  enterDiagnosticResult,
  fetchDiagnosticOrdersForResultEntry,
  fetchDiagnosticResultEntryDetail,
  fetchDiagnosticResultFiles,
  fetchResultApprovalsApi,
  updateDiagnosticResult,
  uploadDiagnosticResultFiles,
} from '../api/diagnostic.api';
import type {
  ApproveDiagnosticResultRequest,
  EnterDiagnosticResultRequest,
  GetDiagnosticOrdersForResultEntryParams,
  UpdateDiagnosticResultRequest,
} from '../types/diagnostic-result-entry.types';

export function useDiagnosticOrdersForResultEntry(
  params?: GetDiagnosticOrdersForResultEntryParams,
  enabled = true,
) {
  return useQuery({
    queryKey: ['diagnostic', 'results', 'entry', params ?? {}],
    queryFn: () => fetchDiagnosticOrdersForResultEntry(params),
    enabled,
    staleTime: 30_000,
  });
}

export function useDiagnosticResultEntryDetail(idOrCode?: string | null, enabled = true) {
  const normalized = idOrCode?.trim() ?? '';
  return useQuery({
    queryKey: ['diagnostic', 'results', 'entry', 'detail', normalized],
    queryFn: () => fetchDiagnosticResultEntryDetail(normalized),
    enabled: enabled && Boolean(normalized),
    staleTime: 30_000,
  });
}

export function useEnterDiagnosticResult() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({
      idOrCode,
      payload,
    }: {
      idOrCode: string;
      payload: EnterDiagnosticResultRequest;
    }) => enterDiagnosticResult(idOrCode, payload),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['diagnostic', 'results'] });
      void queryClient.invalidateQueries({ queryKey: ['diagnostic', 'worklist'] });
      void queryClient.invalidateQueries({ queryKey: ['diagnostic', 'queue'] });
      void queryClient.invalidateQueries({ queryKey: ['diagnostic', 'dashboard'] });
      void queryClient.invalidateQueries({ queryKey: ['diagnostic', 'orders'] });
    },
  });
}

export function useUpdateDiagnosticResult() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({
      idOrCode,
      payload,
    }: {
      idOrCode: string;
      payload: UpdateDiagnosticResultRequest;
    }) => updateDiagnosticResult(idOrCode, payload),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['diagnostic', 'results'] });
      void queryClient.invalidateQueries({ queryKey: ['diagnostic', 'worklist'] });
      void queryClient.invalidateQueries({ queryKey: ['diagnostic', 'queue'] });
      void queryClient.invalidateQueries({ queryKey: ['diagnostic', 'dashboard'] });
      void queryClient.invalidateQueries({ queryKey: ['diagnostic', 'orders'] });
    },
  });
}

export function useDiagnosticResultApprovals(idOrCode?: string | null, enabled = true) {
  const normalized = idOrCode?.trim() ?? '';
  return useQuery({
    queryKey: ['diagnostic', 'results', 'entry', 'approvals', normalized],
    queryFn: () => fetchResultApprovalsApi(normalized),
    enabled: enabled && Boolean(normalized),
    staleTime: 15_000,
  });
}

export function useApproveDiagnosticResult() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({
      idOrCode,
      role,
      note,
    }: {
      idOrCode: string;
      role?: ApproveDiagnosticResultRequest['role'];
      note?: string | null;
    }) => approveResultApi(idOrCode, { role, note: note?.trim() || null }),
    onSuccess: (_data, variables) => {
      void queryClient.invalidateQueries({ queryKey: ['diagnostic', 'results'] });
      void queryClient.invalidateQueries({
        queryKey: ['diagnostic', 'results', 'entry', 'approvals', variables.idOrCode.trim()],
      });
      void queryClient.invalidateQueries({ queryKey: ['diagnostic', 'worklist'] });
      void queryClient.invalidateQueries({ queryKey: ['diagnostic', 'orders'] });
      void queryClient.invalidateQueries({ queryKey: ['diagnostic', 'queue'] });
      void queryClient.invalidateQueries({ queryKey: ['diagnostic', 'dashboard'] });
      void queryClient.invalidateQueries({ queryKey: ['diagnostic', 'my-room-queue'] });
    },
  });
}

export function useDiagnosticResultFiles(idOrCode?: string | null, enabled = true) {
  const normalized = idOrCode?.trim() ?? '';
  return useQuery({
    queryKey: ['diagnostic', 'results', 'files', normalized],
    queryFn: () => fetchDiagnosticResultFiles(normalized),
    enabled: enabled && Boolean(normalized),
    staleTime: 15_000,
  });
}

export function useUploadDiagnosticResultFiles() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ idOrCode, files }: { idOrCode: string; files: File[] }) =>
      uploadDiagnosticResultFiles(idOrCode, files),
    onSuccess: (_data, variables) => {
      void queryClient.invalidateQueries({
        queryKey: ['diagnostic', 'results', 'files', variables.idOrCode.trim()],
      });
      void queryClient.invalidateQueries({ queryKey: ['diagnostic', 'results'] });
      void queryClient.invalidateQueries({ queryKey: ['diagnostic', 'worklist'] });
      void queryClient.invalidateQueries({ queryKey: ['diagnostic', 'orders'] });
      void queryClient.invalidateQueries({ queryKey: ['doctor', 'consultation'] });
      void queryClient.invalidateQueries({ queryKey: ['doctor', 'diagnostic-results'] });
      void queryClient.invalidateQueries({ queryKey: ['patient', 'diagnostic-results'] });
    },
  });
}

export function useDeleteDiagnosticResultFile() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ fileId }: { fileId: number; orderCode?: string }) =>
      deleteDiagnosticResultFile(fileId),
    onSuccess: (_data, variables) => {
      if (variables.orderCode) {
        void queryClient.invalidateQueries({
          queryKey: ['diagnostic', 'results', 'files', variables.orderCode.trim()],
        });
      }
      void queryClient.invalidateQueries({ queryKey: ['diagnostic', 'results'] });
      void queryClient.invalidateQueries({ queryKey: ['diagnostic', 'worklist'] });
      void queryClient.invalidateQueries({ queryKey: ['diagnostic', 'orders'] });
      void queryClient.invalidateQueries({ queryKey: ['doctor', 'consultation'] });
      void queryClient.invalidateQueries({ queryKey: ['doctor', 'diagnostic-results'] });
      void queryClient.invalidateQueries({ queryKey: ['patient', 'diagnostic-results'] });
    },
  });
}

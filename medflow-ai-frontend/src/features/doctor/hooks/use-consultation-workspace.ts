import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query';

import {
  approveOverdueReturnResults,
  cancelPrescription,
  completeClinicalReview,
  completeVisit,
  createDiagnosticOrder,
  deleteDraftPrescription,
  fetchConsultationWorkspace,
  fetchDiagnosticOrderCatalog,
  fetchDiagnosticResultsReview,
  handoffToDiagnostic,
  openConsultationWorkspace,
  recordClinicalExamination,
  recordDiagnosis,
  replacePrescription,
  revalidateDiagnosticOrder,
  reviewDiagnosticResults,
  savePrescription,
  searchIcd10Codes,
} from '../api/consultation-workspace.api';
import type {
  ApproveOverdueReturnResultsRequest,
  CancelPrescriptionRequest,
  CompleteClinicalReviewRequest,
  CompleteVisitRequest,
  ConsultationWorkspaceResponseDto,
  CreateDiagnosticOrderRequest,
  CreatePrescriptionRequest,
  HandoffToDiagnosticRequest,
  OpenConsultationWorkspaceRequest,
  RecordClinicalExaminationRequest,
  RecordDiagnosisRequest,
  ReplacePrescriptionRequest,
  RevalidateDiagnosticOrderRequest,
} from '../types/consultation-workspace.types';
import type { ReviewDiagnosticResultsRequest } from '../types/review-diagnostic.types';

export function useConsultationWorkspace(idOrCode: string, enabled = true) {
  const normalized = idOrCode.trim();
  return useQuery({
    queryKey: ['doctor', 'consultation', normalized],
    queryFn: () => fetchConsultationWorkspace(normalized),
    enabled: enabled && normalized.length > 0,
    staleTime: 15_000,
  });
}

export interface OpenConsultationWorkspaceVariables {
  idOrCode: string;
  payload?: OpenConsultationWorkspaceRequest;
}

export function useOpenConsultationWorkspace() {
  const queryClient = useQueryClient();

  return useMutation<ConsultationWorkspaceResponseDto, unknown, OpenConsultationWorkspaceVariables>(
    {
      mutationFn: ({ idOrCode, payload }) => openConsultationWorkspace(idOrCode, payload),
      onSuccess: (data, variables) => {
        const normalized = variables.idOrCode.trim();
        queryClient.setQueryData(['doctor', 'consultation', normalized], data);
        if (data.visit?.visitCode) {
          queryClient.setQueryData(['doctor', 'consultation', data.visit.visitCode], data);
        }
        void queryClient.invalidateQueries({
          queryKey: ['doctor', 'consultation'],
        });
        void queryClient.invalidateQueries({
          queryKey: ['visits', 'timeline'],
        });
        void queryClient.invalidateQueries({
          queryKey: ['doctor', 'assigned-queue'],
        });
        void queryClient.invalidateQueries({
          queryKey: ['doctor', 'dashboard'],
        });
        void queryClient.invalidateQueries({
          queryKey: ['reception', 'examination-queue'],
        });
      },
    },
  );
}

export interface RecordClinicalExaminationVariables {
  idOrCode: string;
  payload: RecordClinicalExaminationRequest;
}

function syncConsultationWorkspaceCache(
  queryClient: QueryClient,
  idOrCode: string,
  data: ConsultationWorkspaceResponseDto,
) {
  const normalized = idOrCode.trim();
  queryClient.setQueryData(['doctor', 'consultation', normalized], data);
  if (data.visit?.visitCode) {
    queryClient.setQueryData(['doctor', 'consultation', data.visit.visitCode], data);
  }
  if (data.visit?.visitId) {
    queryClient.setQueryData(['doctor', 'consultation', `vis-${data.visit.visitId}`], data);
  }
  for (const [queryKey, cached] of queryClient.getQueriesData<ConsultationWorkspaceResponseDto>({
    queryKey: ['doctor', 'consultation'],
  })) {
    if (queryKey.length !== 3) continue;
    const keyCode = String(queryKey[2]).trim().toLowerCase();
    const matchesVisit =
      (data.visit?.visitId && cached?.visit?.visitId === data.visit.visitId) ||
      (data.visit?.visitCode &&
        (cached?.visit?.visitCode === data.visit.visitCode ||
          keyCode === data.visit.visitCode.toLowerCase())) ||
      (data.visit?.visitId &&
        (keyCode === `vis-${data.visit.visitId}` || keyCode === String(data.visit.visitId)));
    if (matchesVisit) {
      queryClient.setQueryData(queryKey, data);
    }
  }
}

export function useRecordClinicalExamination() {
  const queryClient = useQueryClient();

  return useMutation<ConsultationWorkspaceResponseDto, unknown, RecordClinicalExaminationVariables>(
    {
      mutationFn: ({ idOrCode, payload }) => recordClinicalExamination(idOrCode, payload),
      onSuccess: (data, variables) => {
        syncConsultationWorkspaceCache(queryClient, variables.idOrCode, data);
        void queryClient.invalidateQueries({
          queryKey: ['visits', 'timeline'],
        });
        void queryClient.invalidateQueries({
          queryKey: ['doctor', 'medical-history'],
        });
        void queryClient.invalidateQueries({
          queryKey: ['doctor', 'assigned-queue'],
        });
        void queryClient.invalidateQueries({
          queryKey: ['doctor', 'dashboard'],
        });
      },
    },
  );
}

export interface RecordDiagnosisVariables {
  idOrCode: string;
  payload: RecordDiagnosisRequest;
}

export function useRecordDiagnosis() {
  const queryClient = useQueryClient();

  return useMutation<ConsultationWorkspaceResponseDto, unknown, RecordDiagnosisVariables>({
    mutationFn: ({ idOrCode, payload }) => recordDiagnosis(idOrCode, payload),
    onSuccess: (data, variables) => {
      syncConsultationWorkspaceCache(queryClient, variables.idOrCode, data);
      void queryClient.invalidateQueries({
        queryKey: ['visits', 'timeline'],
      });
      void queryClient.invalidateQueries({
        queryKey: ['doctor', 'medical-history'],
      });
      void queryClient.invalidateQueries({
        queryKey: ['doctor', 'assigned-queue'],
      });
      void queryClient.invalidateQueries({
        queryKey: ['doctor', 'dashboard'],
      });
    },
  });
}

export interface SavePrescriptionVariables {
  idOrCode: string;
  payload: CreatePrescriptionRequest;
}

export function useSavePrescription() {
  const queryClient = useQueryClient();

  return useMutation<ConsultationWorkspaceResponseDto, unknown, SavePrescriptionVariables>({
    mutationFn: ({ idOrCode, payload }) => savePrescription(idOrCode, payload),
    onSuccess: (data, variables) => {
      syncConsultationWorkspaceCache(queryClient, variables.idOrCode, data);
      void queryClient.invalidateQueries({
        queryKey: ['visits', 'timeline'],
      });
      void queryClient.invalidateQueries({
        queryKey: ['doctor', 'medical-history'],
      });
      void queryClient.invalidateQueries({
        queryKey: ['doctor', 'assigned-queue'],
      });
      void queryClient.invalidateQueries({
        queryKey: ['doctor', 'dashboard'],
      });
    },
  });
}

export interface DeleteDraftPrescriptionVariables {
  idOrCode: string;
  expectedStateVersion?: number | null;
  expectedRevisionNo?: number | null;
}

export function useDeleteDraftPrescription() {
  const queryClient = useQueryClient();

  return useMutation<ConsultationWorkspaceResponseDto, unknown, DeleteDraftPrescriptionVariables>({
    mutationFn: ({ idOrCode, expectedStateVersion, expectedRevisionNo }) =>
      deleteDraftPrescription(idOrCode, { expectedStateVersion, expectedRevisionNo }),
    onSuccess: (data, variables) => {
      syncConsultationWorkspaceCache(queryClient, variables.idOrCode, data);
      void queryClient.invalidateQueries({ queryKey: ['visits', 'timeline'] });
      void queryClient.invalidateQueries({ queryKey: ['doctor', 'medical-history'] });
      void queryClient.invalidateQueries({ queryKey: ['doctor', 'assigned-queue'] });
      void queryClient.invalidateQueries({ queryKey: ['doctor', 'dashboard'] });
    },
  });
}

export interface ReplacePrescriptionVariables {
  idOrCode: string;
  prescriptionId: number;
  payload: ReplacePrescriptionRequest;
}

export function useReplacePrescription() {
  const queryClient = useQueryClient();

  return useMutation<ConsultationWorkspaceResponseDto, unknown, ReplacePrescriptionVariables>({
    mutationFn: ({ idOrCode, prescriptionId, payload }) =>
      replacePrescription(idOrCode, prescriptionId, payload),
    onSuccess: (data, variables) => {
      syncConsultationWorkspaceCache(queryClient, variables.idOrCode, data);
      void queryClient.invalidateQueries({ queryKey: ['visits', 'timeline'] });
      void queryClient.invalidateQueries({ queryKey: ['visits', 'charges'] });
      void queryClient.invalidateQueries({ queryKey: ['doctor', 'medical-history'] });
      void queryClient.invalidateQueries({ queryKey: ['doctor', 'medical-record-print'] });
      void queryClient.invalidateQueries({ queryKey: ['doctor', 'assigned-queue'] });
      void queryClient.invalidateQueries({ queryKey: ['doctor', 'dashboard'] });
    },
  });
}

export interface CancelPrescriptionVariables {
  idOrCode: string;
  prescriptionId: number;
  payload: CancelPrescriptionRequest;
}

export function useCancelPrescription() {
  const queryClient = useQueryClient();

  return useMutation<ConsultationWorkspaceResponseDto, unknown, CancelPrescriptionVariables>({
    mutationFn: ({ idOrCode, prescriptionId, payload }) =>
      cancelPrescription(idOrCode, prescriptionId, payload),
    onSuccess: (data, variables) => {
      syncConsultationWorkspaceCache(queryClient, variables.idOrCode, data);
      void queryClient.invalidateQueries({ queryKey: ['visits', 'timeline'] });
      void queryClient.invalidateQueries({ queryKey: ['visits', 'charges'] });
      void queryClient.invalidateQueries({ queryKey: ['doctor', 'medical-history'] });
      void queryClient.invalidateQueries({ queryKey: ['doctor', 'medical-record-print'] });
      void queryClient.invalidateQueries({ queryKey: ['doctor', 'assigned-queue'] });
      void queryClient.invalidateQueries({ queryKey: ['doctor', 'dashboard'] });
    },
  });
}

export function useIcd10CatalogSearch(params: { q: string; primaryOnly: boolean }, enabled = true) {
  return useQuery({
    queryKey: ['doctor', 'icd10-codes', params.q.trim(), params.primaryOnly],
    queryFn: () => searchIcd10Codes({ q: params.q, primaryOnly: params.primaryOnly, limit: 20 }),
    enabled,
    staleTime: 5 * 60_000,
    placeholderData: keepPreviousData,
  });
}

export function useDiagnosticOrderCatalog(idOrCode: string, enabled = true) {
  const normalized = idOrCode.trim();
  return useQuery({
    queryKey: ['doctor', 'consultation', normalized, 'diagnostic-orders'],
    queryFn: () => fetchDiagnosticOrderCatalog(normalized),
    enabled: enabled && normalized.length > 0,
    staleTime: 15_000,
  });
}

export interface CreateDiagnosticOrderVariables {
  idOrCode: string;
  payload: CreateDiagnosticOrderRequest;
}

export function useCreateDiagnosticOrder() {
  const queryClient = useQueryClient();

  return useMutation<ConsultationWorkspaceResponseDto, unknown, CreateDiagnosticOrderVariables>({
    mutationFn: ({ idOrCode, payload }) => createDiagnosticOrder(idOrCode, payload),
    onSuccess: (data, variables) => {
      const normalized = variables.idOrCode.trim();
      syncConsultationWorkspaceCache(queryClient, normalized, data);
      // Refetch đúng query workspace gốc để `clinicalContext.diagnosticSummary.totalDiagnosticOrders`
      // và `diagnosticOrders` cập nhật ngay cả khi response tạo phiếu thiếu snapshot mới nhất.
      void queryClient.invalidateQueries({
        queryKey: ['doctor', 'consultation'],
        refetchType: 'all',
      });
      void queryClient.invalidateQueries({
        queryKey: ['doctor', 'consultation', normalized, 'diagnostic-orders'],
      });
      if (data.visit?.visitCode) {
        void queryClient.invalidateQueries({
          queryKey: ['doctor', 'consultation', data.visit.visitCode, 'diagnostic-orders'],
        });
      }
      if (data.visit?.visitId) {
        void queryClient.invalidateQueries({
          queryKey: ['doctor', 'consultation', `vis-${data.visit.visitId}`, 'diagnostic-orders'],
        });
      }
      void queryClient.invalidateQueries({
        queryKey: ['doctor', 'consultation', normalized, 'diagnostic-results'],
      });
      if (data.visit?.visitCode) {
        void queryClient.invalidateQueries({
          queryKey: ['doctor', 'consultation', data.visit.visitCode, 'diagnostic-results'],
        });
      }
      if (data.visit?.visitId) {
        void queryClient.invalidateQueries({
          queryKey: ['doctor', 'consultation', `vis-${data.visit.visitId}`, 'diagnostic-results'],
        });
      }
      void queryClient.invalidateQueries({
        queryKey: ['visits', 'timeline'],
      });
      void queryClient.invalidateQueries({
        queryKey: ['doctor', 'medical-history'],
      });
      void queryClient.invalidateQueries({
        queryKey: ['doctor', 'assigned-queue'],
      });
      void queryClient.invalidateQueries({
        queryKey: ['doctor', 'dashboard'],
      });
      void queryClient.invalidateQueries({
        queryKey: ['diagnostic', 'dashboard'],
      });
    },
  });
}

export interface CompleteVisitVariables {
  idOrCode: string;
  payload?: CompleteVisitRequest;
}

export function useCompleteVisit() {
  const queryClient = useQueryClient();

  return useMutation<ConsultationWorkspaceResponseDto, unknown, CompleteVisitVariables>({
    mutationFn: ({ idOrCode, payload }) => completeVisit(idOrCode, payload),
    onSuccess: (data, variables) => {
      const normalized = variables.idOrCode.trim();
      queryClient.setQueryData(['doctor', 'consultation', normalized], data);
      if (data.visit?.visitCode) {
        queryClient.setQueryData(['doctor', 'consultation', data.visit.visitCode], data);
      }
      void queryClient.invalidateQueries({
        queryKey: ['doctor', 'consultation', normalized, 'diagnostic-orders'],
      });
      if (data.visit?.visitCode) {
        void queryClient.invalidateQueries({
          queryKey: ['doctor', 'consultation', data.visit.visitCode, 'diagnostic-orders'],
        });
      }
      void queryClient.invalidateQueries({
        queryKey: ['doctor', 'assigned-queue'],
      });
      void queryClient.invalidateQueries({
        queryKey: ['doctor', 'dashboard'],
      });
      void queryClient.invalidateQueries({
        queryKey: ['doctor', 'medical-history'],
      });
      void queryClient.invalidateQueries({
        queryKey: ['reception', 'examination-queue'],
      });
      void queryClient.invalidateQueries({
        queryKey: ['pharmacy', 'dashboard'],
      });
    },
  });
}

export function useDiagnosticResultsReview(idOrCode: string, enabled = true) {
  const normalized = idOrCode.trim();
  return useQuery({
    queryKey: ['doctor', 'consultation', normalized, 'diagnostic-results'],
    queryFn: () => fetchDiagnosticResultsReview(normalized),
    enabled: enabled && normalized.length > 0,
    staleTime: 15_000,
    refetchInterval: 30_000,
  });
}

export interface ReviewDiagnosticResultsVariables {
  idOrCode: string;
  payload: ReviewDiagnosticResultsRequest;
}

export function useReviewDiagnosticResults() {
  const queryClient = useQueryClient();

  return useMutation<ConsultationWorkspaceResponseDto, unknown, ReviewDiagnosticResultsVariables>({
    mutationFn: ({ idOrCode, payload }) => reviewDiagnosticResults(idOrCode, payload),
    onSuccess: (data, variables) => {
      const normalized = variables.idOrCode.trim();
      queryClient.setQueryData(['doctor', 'consultation', normalized], data);
      if (data.visit?.visitCode) {
        queryClient.setQueryData(['doctor', 'consultation', data.visit.visitCode], data);
      }
      void queryClient.invalidateQueries({
        queryKey: ['doctor', 'consultation', normalized, 'diagnostic-results'],
      });
      if (data.visit?.visitCode) {
        void queryClient.invalidateQueries({
          queryKey: ['doctor', 'consultation', data.visit.visitCode, 'diagnostic-results'],
        });
      }
      void queryClient.invalidateQueries({
        queryKey: ['doctor', 'diagnostic-results', 'tracking'],
      });
      void queryClient.invalidateQueries({
        queryKey: ['doctor', 'dashboard'],
      });
    },
  });
}

export interface RevalidateDiagnosticOrderVariables {
  idOrCode: string;
  orderIdOrCode: number | string;
  payload: RevalidateDiagnosticOrderRequest;
}

export function useRevalidateDiagnosticOrder() {
  const queryClient = useQueryClient();

  return useMutation<ConsultationWorkspaceResponseDto, unknown, RevalidateDiagnosticOrderVariables>(
    {
      mutationFn: ({ idOrCode, orderIdOrCode, payload }) =>
        revalidateDiagnosticOrder(idOrCode, orderIdOrCode, payload),
      onSuccess: (data, variables) => {
        const normalized = variables.idOrCode.trim();
        queryClient.setQueryData(['doctor', 'consultation', normalized], data);
        if (data.visit?.visitCode) {
          queryClient.setQueryData(['doctor', 'consultation', data.visit.visitCode], data);
        }
        void queryClient.invalidateQueries({
          queryKey: ['doctor', 'consultation', normalized, 'diagnostic-orders'],
        });
        void queryClient.invalidateQueries({
          queryKey: ['doctor', 'assigned-queue'],
        });
      },
    },
  );
}

export interface CompleteClinicalReviewVariables {
  idOrCode: string;
  payload: CompleteClinicalReviewRequest;
}

export function useCompleteClinicalReview() {
  const queryClient = useQueryClient();

  return useMutation<ConsultationWorkspaceResponseDto, unknown, CompleteClinicalReviewVariables>({
    mutationFn: ({ idOrCode, payload }) => completeClinicalReview(idOrCode, payload),
    onSuccess: (data, variables) => {
      const normalized = variables.idOrCode.trim();
      queryClient.setQueryData(['doctor', 'consultation', normalized], data);
      if (data.visit?.visitCode) {
        queryClient.setQueryData(['doctor', 'consultation', data.visit.visitCode], data);
      }
      void queryClient.invalidateQueries({
        queryKey: ['doctor', 'consultation', normalized, 'diagnostic-orders'],
      });
      void queryClient.invalidateQueries({
        queryKey: ['doctor', 'assigned-queue'],
      });
      void queryClient.invalidateQueries({
        queryKey: ['doctor', 'dashboard'],
      });
      void queryClient.invalidateQueries({
        queryKey: ['reception', 'examination-queue'],
      });
    },
  });
}

export interface ApproveOverdueReturnResultsVariables {
  idOrCode: string;
  payload: ApproveOverdueReturnResultsRequest;
}

export function useApproveOverdueReturnResults() {
  const queryClient = useQueryClient();

  return useMutation<
    ConsultationWorkspaceResponseDto,
    unknown,
    ApproveOverdueReturnResultsVariables
  >({
    mutationFn: ({ idOrCode, payload }) => approveOverdueReturnResults(idOrCode, payload),
    onSuccess: (data, variables) => {
      const normalized = variables.idOrCode.trim();
      queryClient.setQueryData(['doctor', 'consultation', normalized], data);
      if (data.visit?.visitCode) {
        queryClient.setQueryData(['doctor', 'consultation', data.visit.visitCode], data);
      }
      void queryClient.invalidateQueries({
        queryKey: ['doctor', 'assigned-queue'],
      });
    },
  });
}

export interface HandoffToDiagnosticVariables {
  idOrCode: string;
  payload?: HandoffToDiagnosticRequest;
}

export function useHandoffToDiagnostic() {
  const queryClient = useQueryClient();

  return useMutation<ConsultationWorkspaceResponseDto, unknown, HandoffToDiagnosticVariables>({
    mutationFn: ({ idOrCode, payload }) => handoffToDiagnostic(idOrCode, payload),
    onSuccess: (data, variables) => {
      const normalized = variables.idOrCode.trim();
      queryClient.setQueryData(['doctor', 'consultation', normalized], data);
      if (data.visit?.visitCode) {
        queryClient.setQueryData(['doctor', 'consultation', data.visit.visitCode], data);
      }
      void queryClient.invalidateQueries({
        queryKey: ['doctor', 'consultation'],
      });
      void queryClient.invalidateQueries({
        queryKey: ['visits', 'timeline'],
      });
      void queryClient.invalidateQueries({
        queryKey: ['doctor', 'assigned-queue'],
      });
      void queryClient.invalidateQueries({
        queryKey: ['doctor', 'dashboard'],
      });
      void queryClient.invalidateQueries({
        queryKey: ['reception', 'examination-queue'],
      });
      void queryClient.invalidateQueries({
        queryKey: ['diagnostic', 'dashboard'],
      });
      void queryClient.invalidateQueries({
        queryKey: ['diagnostic', 'queue'],
      });
    },
  });
}

import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';

import { useAuthStore } from '@/features/auth/store/auth.store';
import { useRealtimeSubscription } from '@/shared/hooks/use-realtime-subscription';
import { scheduleCoalescedInvalidation, type RealtimeChannel } from '@/shared/lib/realtime-client';

import {
  assignDoctorToVisit,
  assignRoomToVisit,
  checkInScheduledPatient,
  createPatientAtReception,
  createWalkInVisit,
  fetchAssignableDoctors,
  fetchAvailableRooms,
  fetchPatientDetail,
  fetchReceptionDashboardSummary,
  fetchReceptionUpcomingAppointments,
  fetchWalkInCatalog,
  searchReceptionPatients,
  updatePatientAtReception,
} from '../api/reception.api';
import type { VisitPurpose } from '../constants/visit-purpose';
import type { AssignDoctorPayload } from '../types/assign-doctor.types';
import type { CheckInFormData } from '../types/checkin.types';
import type { CreatePatientFormData } from '../types/create-patient.types';
import type { PatientEditableFields } from '../types/update-patient.types';
import type { ClinicalPriority, PaymentMethod, WalkInPatient } from '../types/walk-in-visit.types';
import { fetchReceptionVisitChargesApi } from '../api/reception-cash-payment.api';

export const RECEPTION_DASHBOARD_SUMMARY_QUERY_KEY = ['reception', 'dashboard-summary'] as const;
export const RECEPTION_UPCOMING_APPOINTMENTS_QUERY_KEY = [
  'reception',
  'upcoming-appointments',
] as const;
const HOSPITAL_QUEUE_CHANNEL: RealtimeChannel = { type: 'hospital-queue' };
const DASHBOARD_SUMMARY_CONNECTED_POLL_MS = 30_000;
const DASHBOARD_SUMMARY_FALLBACK_POLL_MS = 15_000;

export function useReceptionDashboardSummary(enabled = true) {
  const queryClient = useQueryClient();
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);

  const handleQueueChanged = useCallback(() => {
    scheduleCoalescedInvalidation(queryClient, RECEPTION_DASHBOARD_SUMMARY_QUERY_KEY);
  }, [queryClient]);

  const { isLive } = useRealtimeSubscription({
    channel: HOSPITAL_QUEUE_CHANNEL,
    event: 'QueueChanged',
    onEvent: handleQueueChanged,
    onReconnected: handleQueueChanged,
    enabled: enabled && isAuthenticated,
  });

  return useQuery({
    queryKey: RECEPTION_DASHBOARD_SUMMARY_QUERY_KEY,
    queryFn: fetchReceptionDashboardSummary,
    enabled,
    staleTime: 30_000,
    refetchInterval:
      enabled && isAuthenticated
        ? isLive
          ? DASHBOARD_SUMMARY_CONNECTED_POLL_MS
          : DASHBOARD_SUMMARY_FALLBACK_POLL_MS
        : false,
  });
}

export function useReceptionUpcomingAppointments(days?: number) {
  return useQuery({
    queryKey: [...RECEPTION_UPCOMING_APPOINTMENTS_QUERY_KEY, days ?? null],
    queryFn: () => fetchReceptionUpcomingAppointments(days),
    staleTime: 30_000,
  });
}

export function useReceptionPatientSearch(query: string, tab: string, page = 1, pageSize = 20) {
  return useQuery({
    queryKey: ['reception', 'search', query, tab, page, pageSize],
    queryFn: () => searchReceptionPatients({ query, tab, page, pageSize }),
    placeholderData: keepPreviousData,
  });
}

export function useCheckInMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { appointmentIdOrCode: string; form: CheckInFormData }) =>
      checkInScheduledPatient(input.appointmentIdOrCode, input.form),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['reception', 'search'] });
      void queryClient.invalidateQueries({ queryKey: RECEPTION_DASHBOARD_SUMMARY_QUERY_KEY });
      void queryClient.invalidateQueries({ queryKey: RECEPTION_UPCOMING_APPOINTMENTS_QUERY_KEY });
    },
  });
}

export function useWalkInCatalog() {
  return useQuery({
    queryKey: ['reception', 'walk-in', 'catalog'],
    queryFn: fetchWalkInCatalog,
    staleTime: 60_000,
  });
}

export function useCreateWalkInMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      patient: WalkInPatient;
      departmentId: string;
      serviceId: string;
      reasonForVisit: string;
      symptoms: string[];
      clinicalPriority: ClinicalPriority;
      priorityVerificationConfirmed?: boolean;
      paymentMethod: PaymentMethod;
      serviceName: string;
      priceFormatted: string;
      visitPurpose?: VisitPurpose;
      followUpOfVisitId?: number;
    }) => createWalkInVisit(input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['reception', 'search'] });
      void queryClient.invalidateQueries({ queryKey: RECEPTION_DASHBOARD_SUMMARY_QUERY_KEY });
    },
  });
}

export function useAssignableDoctors(visitIdOrCode: string) {
  return useQuery({
    queryKey: ['reception', 'visit', visitIdOrCode, 'doctors'],
    queryFn: () => fetchAssignableDoctors(visitIdOrCode),
    enabled: Boolean(visitIdOrCode),
  });
}

/** Khoản phí + QR đang chờ của lượt khám, dùng để cảnh báo trước khi đổi giá bác sĩ. */
export function useReceptionVisitCharges(visitIdOrCode: string) {
  return useQuery({
    queryKey: ['reception', 'visit', visitIdOrCode, 'charges'],
    queryFn: () => fetchReceptionVisitChargesApi(visitIdOrCode),
    enabled: Boolean(visitIdOrCode),
    retry: false,
  });
}

export function useAssignDoctorMutation(visitIdOrCode: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: AssignDoctorPayload) => assignDoctorToVisit(visitIdOrCode, payload),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: ['reception', 'visit', visitIdOrCode, 'doctors'],
      });
      void queryClient.invalidateQueries({
        queryKey: ['reception', 'visit', visitIdOrCode, 'charges'],
      });
      void queryClient.invalidateQueries({ queryKey: ['reception'] });
    },
  });
}

export function useAvailableRooms(visitIdOrCode: string) {
  return useQuery({
    queryKey: ['reception', 'visit', visitIdOrCode, 'rooms'],
    queryFn: () => fetchAvailableRooms(visitIdOrCode),
    enabled: Boolean(visitIdOrCode),
  });
}

export function useAssignRoomMutation(visitIdOrCode: string) {
  return useMutation({
    mutationFn: (roomId: string) => assignRoomToVisit(visitIdOrCode, roomId),
  });
}

export function usePatientDetail(idOrCode: string | null) {
  return useQuery({
    queryKey: ['reception', 'patient', idOrCode],
    queryFn: () => fetchPatientDetail(idOrCode!),
    enabled: Boolean(idOrCode),
  });
}

export function useUpdatePatientMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { idOrCode: string; values: PatientEditableFields }) =>
      updatePatientAtReception(input.idOrCode, input.values),
    onSuccess: (_data, input) => {
      queryClient.invalidateQueries({ queryKey: ['reception', 'patient', input.idOrCode] });
      queryClient.invalidateQueries({ queryKey: ['reception', 'search'] });
    },
  });
}

export function useCreatePatientMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: CreatePatientFormData) => createPatientAtReception(data),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['reception', 'search'] });
      void queryClient.invalidateQueries({ queryKey: RECEPTION_DASHBOARD_SUMMARY_QUERY_KEY });
    },
  });
}

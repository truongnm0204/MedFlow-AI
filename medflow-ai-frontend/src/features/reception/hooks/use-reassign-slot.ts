import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { toast } from '@/shared/ui/toast';

import {
  cancelReceptionAppointment,
  fetchAlternativeSlots,
  reassignAppointmentSlot,
} from '../api/reassign-slot.api';
import type {
  AlternativeSlot,
  CancelAppointmentResult,
  ReassignSlotResult,
} from '../types/reassign-slot.types';

const alternativeSlotsKey = (idOrCode: string) =>
  ['reception', 'appointment-alternative-slots', idOrCode] as const;

/** Slot thay thế của lịch hẹn — chỉ gọi khi modal đang mở. */
export function useAlternativeSlots(idOrCode: string | null | undefined, enabled = true) {
  const normalizedId = String(idOrCode ?? '').trim();
  return useQuery({
    queryKey: alternativeSlotsKey(normalizedId),
    queryFn: () => fetchAlternativeSlots(normalizedId),
    enabled: enabled && Boolean(normalizedId),
    staleTime: 0,
    retry: false,
  });
}

interface ReassignSlotMutationInput {
  appointmentIdOrCode: string;
  targetSlotId: number | string;
  reason: string;
  slot: AlternativeSlot;
}

/** Đổi bác sĩ/ca rồi làm mới mọi dữ liệu lịch hẹn liên quan (lễ tân, hồ sơ, quét mã). */
export function useReassignSlotMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: ReassignSlotMutationInput): Promise<ReassignSlotResult> => {
      const result = await reassignAppointmentSlot(input.appointmentIdOrCode, {
        targetSlotId: input.targetSlotId,
        reason: input.reason,
      });
      return {
        ...result,
        slot: {
          ...input.slot,
          slotId: result.newSlotId ?? result.targetSlotId ?? input.slot.slotId,
          doctorId: result.doctorId ?? input.slot.doctorId,
          doctorName: result.doctorName ?? input.slot.doctorName,
          roomCode: result.roomCode ?? input.slot.roomCode,
          roomName: result.roomName ?? input.slot.roomName,
          startsAt: result.startsAt ?? input.slot.startsAt,
          timeRange: result.timeRange ?? input.slot.timeRange,
        },
      };
    },
    onSuccess: (result) => {
      void queryClient.invalidateQueries({ queryKey: ['reception'] });
      void queryClient.invalidateQueries({ queryKey: ['patient-scan-resolve'] });
      toast.success(
        `Đã đổi lịch hẹn sang ${result.slot.doctorName} lúc ${result.timeRange ?? result.slot.timeRange}.`,
        'Đổi bác sĩ / ca khác thành công',
      );
    },
  });
}

interface CancelAppointmentMutationInput {
  appointmentIdOrCode: string;
  reason: string;
}

/** Huỷ lịch hẹn tại quầy rồi làm mới dữ liệu lịch hẹn liên quan. */
export function useCancelAppointmentMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: CancelAppointmentMutationInput): Promise<CancelAppointmentResult> =>
      cancelReceptionAppointment(input.appointmentIdOrCode, { reason: input.reason }),
    onSuccess: (_result, input) => {
      void queryClient.invalidateQueries({ queryKey: ['reception'] });
      void queryClient.invalidateQueries({ queryKey: ['patient-scan-resolve'] });
      toast.success(`Đã huỷ lịch hẹn ${input.appointmentIdOrCode}.`, 'Huỷ lịch hẹn thành công');
    },
  });
}

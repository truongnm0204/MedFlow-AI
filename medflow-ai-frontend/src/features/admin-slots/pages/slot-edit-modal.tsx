import { zodResolver } from '@hookform/resolvers/zod';
import { useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Info, Loader2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { useNavigate, useParams } from 'react-router-dom';

import { useAdminDepartments } from '@/features/admin-departments/hooks/use-departments';
import { useAdminDoctors } from '@/features/admin-doctors/hooks/use-admin-doctors';
import { useAdminRooms } from '@/features/admin-rooms/hooks/use-rooms';
import { useAdminExaminationServices } from '@/features/admin-services/hooks/use-examination-services';
import { useAuthStore } from '@/features/auth/store/auth.store';
import { FormField, formControlClass } from '@/shared/components/form/form-primitives';
import { UnsavedChangesModal, useUnsavedChanges } from '@/shared/hooks/use-unsaved-changes';
import { Button } from '@/shared/ui/button';

import {
  closeAdminExaminationSlotApi,
  reopenAdminExaminationSlotApi,
} from '../api/examination-slot.api';
import { SlotEditFooter, SlotEditHeader } from '../components/slot-edit-chrome';
import {
  adminExaminationSlotsQueryKey,
  useAdminExaminationSlots,
  useUpdateExaminationSlotMutation,
} from '../hooks/use-examination-slots';
import {
  CLOSE_SLOT_REASONS,
  examinationSlotSchema,
  type ExaminationSlotFormValues,
} from '../schemas/examination-slot.schema';
import {
  formatSlotDoctorOptionLabel,
  isDoctorSameDepartment,
  matchesHospitalScope,
} from '../lib/slot-form-filters';
import { useExaminationSlotStore } from '../store/examination-slot.store';
import type { CloseSlotReasonCode, ServiceType, SlotStatus } from '../types/examination-slot.types';

export function SlotEditModal() {
  const { slotId } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const user = useAuthStore((state) => state.user);
  const isHospitalAdmin = Boolean(
    user?.roles.includes('HOSPITAL_ADMIN') && !user?.roles.includes('SYSTEM_ADMIN'),
  );

  const { isLoading } = useAdminExaminationSlots();
  const updateSlotMutation = useUpdateExaminationSlotMutation();
  const { data: apiServices = [] } = useAdminExaminationServices();
  const { data: apiDepartments = [] } = useAdminDepartments();
  const { data: apiDoctors = [] } = useAdminDoctors();
  const { data: roomsData } = useAdminRooms();

  const slots = useExaminationSlotStore((state) => state.slots);
  const updateSlotInStore = useExaminationSlotStore((state) => state.updateSlot);

  const slot = useMemo(
    () =>
      slots.find(
        (item) =>
          item.id.toLowerCase() === (slotId ?? '').toLowerCase() ||
          item.code.toLowerCase() === (slotId ?? '').toLowerCase(),
      ),
    [slotId, slots],
  );

  const serviceOptions = useMemo(() => {
    const list = apiServices.map((srv) => ({
      id: srv.id,
      code: srv.code,
      name: srv.name,
      specialty: srv.department,
      type: (srv.category === 'Cận lâm sàng kỹ thuật' ? 'DIAGNOSTIC' : 'OUTPATIENT') as ServiceType,
      hospitalId: srv.hospitalId ?? null,
      departmentId: srv.departmentId ?? null,
    }));
    if (slot && slot.serviceId && !list.some((s) => s.id === slot.serviceId)) {
      list.unshift({
        id: slot.serviceId,
        code: slot.serviceCode,
        name: slot.serviceName,
        specialty: slot.specialty,
        type: slot.serviceType,
        hospitalId: slot.hospitalId ?? null,
        departmentId: null,
      });
    }
    return list;
  }, [apiServices, slot]);

  const [message, setMessage] = useState('');
  const [closeReasonCode, setCloseReasonCode] = useState<CloseSlotReasonCode>('DOCTOR_UNAVAILABLE');
  const [closeNote, setCloseNote] = useState('');
  const [confirmCloseUnderstood, setConfirmCloseUnderstood] = useState(false);

  const {
    register,
    handleSubmit,
    setValue,
    getValues,
    control,
    reset,
    formState: { errors, isDirty },
  } = useForm<ExaminationSlotFormValues>({
    resolver: zodResolver(examinationSlotSchema),
    defaultValues: slot
      ? {
          code: slot.code,
          serviceType: slot.serviceType,
          serviceId: slot.serviceId,
          serviceName: slot.serviceName,
          serviceCode: slot.serviceCode,
          specialty: slot.specialty,
          date: slot.date,
          startTime: slot.startTime,
          endTime: slot.endTime,
          facility: slot.facility || 'Cơ sở y tế',
          capacityMax: slot.capacityMax,
          room: slot.room,
          doctorId: slot.doctorId,
          doctorName: slot.doctorName,
          status: slot.status,
        }
      : undefined,
  });

  const { isBlocked, confirmNavigation, cancelNavigation, allowNavigation, guardAction } =
    useUnsavedChanges(isDirty);

  const syncedSlotIdRef = useRef<string | null>(slot?.id ?? null);
  useEffect(() => {
    if (!slot) return;
    if (syncedSlotIdRef.current !== slot.id || !isDirty) {
      syncedSlotIdRef.current = slot.id;
      reset({
        code: slot.code,
        serviceType: slot.serviceType,
        serviceId: slot.serviceId,
        serviceName: slot.serviceName,
        serviceCode: slot.serviceCode,
        specialty: slot.specialty,
        date: slot.date,
        startTime: slot.startTime,
        endTime: slot.endTime,
        facility: slot.facility || 'Cơ sở y tế',
        capacityMax: slot.capacityMax,
        room: slot.room,
        doctorId: slot.doctorId,
        doctorName: slot.doctorName,
        status: slot.status,
      });
    }
  }, [isDirty, slot, reset]);

  const status = useWatch({ control, name: 'status' }) ?? 'OPEN';
  const serviceType = useWatch({ control, name: 'serviceType' }) ?? 'OUTPATIENT';
  const selectedServiceId = useWatch({ control, name: 'serviceId' }) ?? '';
  const selectedDoctorId = useWatch({ control, name: 'doctorId' }) ?? '';
  const capacityMax = useWatch({ control, name: 'capacityMax' }) ?? 8;

  const selectedService = useMemo(
    () => serviceOptions.find((s) => s.id === selectedServiceId) ?? null,
    [selectedServiceId, serviceOptions],
  );
  const targetHospitalId = slot?.hospitalId ?? selectedService?.hospitalId ?? null;

  const doctorOptions = useMemo(() => {
    const scope = selectedService
      ? {
          hospitalId: selectedService.hospitalId ?? null,
          departmentId: selectedService.departmentId ?? null,
          departmentName: selectedService.specialty,
        }
      : null;

    const list = apiDoctors
      .filter(
        (doc) =>
          (doc.backendId || doc.id) === slot?.doctorId ||
          matchesHospitalScope(doc.hospitalId ?? null, null, targetHospitalId, null),
      )
      .map((doc) => ({
        id: doc.backendId || doc.id,
        name: doc.name,
        specialty: doc.specialty || doc.department,
        sameDepartment: isDoctorSameDepartment(doc.departmentId ?? null, doc.department, scope),
      }));
    if (slot && slot.doctorId && !list.some((d) => d.id === slot.doctorId)) {
      list.unshift({
        id: slot.doctorId,
        name: slot.doctorName,
        specialty: slot.specialty,
        sameDepartment: true,
      });
    }
    return list.sort((a, b) => Number(b.sameDepartment) - Number(a.sameDepartment));
  }, [apiDoctors, selectedService, slot, targetHospitalId]);

  const roomOptions = useMemo(() => {
    const roomTypeMap = new Map((roomsData?.records ?? []).map((rec) => [rec.id, rec.type]));
    const targetRoomType = serviceType === 'DIAGNOSTIC' ? 'DIAGNOSTIC' : 'EXAMINATION';

    const list = (roomsData?.rooms ?? [])
      .filter((rm) => {
        if (rm.roomCode === slot?.room) return true;
        if (rm.status !== 'ACTIVE') return false;
        const roomType = roomTypeMap.get(rm.id) ?? 'EXAMINATION';
        if (roomType !== targetRoomType) return false;
        return matchesHospitalScope(
          rm.hospitalId ?? null,
          rm.facility,
          targetHospitalId,
          slot?.facility,
        );
      })
      .map((rm) => ({
        id: rm.id,
        code: rm.roomCode,
        name: `${rm.roomCode} (${rm.roomName})`,
      }));
    if (slot && slot.room && !list.some((r) => r.code === slot.room)) {
      list.unshift({ id: slot.room, code: slot.room, name: slot.room });
    }
    return list;
  }, [roomsData?.records, roomsData?.rooms, serviceType, slot, targetHospitalId]);

  const specialtyOptions = useMemo(() => {
    const set = new Set<string>();
    if (slot?.specialty) set.add(slot.specialty);
    for (const s of serviceOptions) {
      if (s.specialty) set.add(s.specialty);
    }
    for (const dept of apiDepartments) {
      if (dept.status === 'ACTIVE' && dept.name) set.add(dept.name);
    }
    return Array.from(set);
  }, [apiDepartments, serviceOptions, slot?.specialty]);

  const filteredServices = serviceOptions.filter((s) => s.type === serviceType);

  const requestClose = () => {
    guardAction(() => navigate('/admin/slots'));
  };

  useEffect(() => {
    const handleKeys = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        guardAction(() => navigate('/admin/slots'));
      }
      if (event.ctrlKey && event.key.toLowerCase() === 's') {
        event.preventDefault();
        document.getElementById('slot-edit-submit')?.click();
      }
    };
    window.addEventListener('keydown', handleKeys);
    return () => window.removeEventListener('keydown', handleKeys);
  }, [guardAction, navigate]);

  if (isLoading && !slot) {
    return (
      <div className="fixed inset-0 z-50 grid place-items-center bg-slate-900/60 p-4">
        <div className="flex items-center gap-2 rounded-xl bg-white p-6 text-sm text-sub">
          <Loader2 className="h-4 w-4 animate-spin text-primary" aria-hidden="true" />
          <span>Đang tải thông tin khung giờ khám...</span>
        </div>
      </div>
    );
  }

  if (!slot) {
    return (
      <div className="fixed inset-0 z-50 grid place-items-center bg-slate-900/60 p-4">
        <div className="rounded-xl bg-white p-8 text-sm">
          <p>Không tìm thấy thông tin khung giờ khám.</p>
          <Button className="mt-4" onClick={() => navigate('/admin/slots')}>
            Quay lại danh sách
          </Button>
        </div>
      </div>
    );
  }

  const isTransitioningToClosed = slot.status !== 'CLOSED' && status === 'CLOSED';
  const isTransitioningFromClosed = slot.status === 'CLOSED' && status !== 'CLOSED';

  const save = async (values: ExaminationSlotFormValues) => {
    setMessage('');
    if (isTransitioningToClosed) {
      if (slot.capacityBooked > 0 && !confirmCloseUnderstood) {
        setMessage(
          `Vui lòng tích chọn xác nhận đã kiểm tra ${slot.capacityBooked} lượt đặt trước khi đóng khung giờ.`,
        );
        return;
      }
      if (closeReasonCode === 'OTHER' && !closeNote.trim()) {
        setMessage('Vui lòng nhập ghi chú lý do đóng khung giờ.');
        return;
      }
    }

    const rawSnapshot = structuredClone(getValues());
    try {
      let updated = slot;
      if (isTransitioningFromClosed) {
        await reopenAdminExaminationSlotApi(slot.id);
      }

      const payloadValues = isTransitioningToClosed ? { ...values, status: slot.status } : values;
      updated = await updateSlotMutation.mutateAsync({
        slotId: slot.id,
        values: payloadValues,
      });

      if (isTransitioningToClosed) {
        const selectedReasonObj = CLOSE_SLOT_REASONS.find((r) => r.code === closeReasonCode);
        await closeAdminExaminationSlotApi(slot.id, {
          slotId: slot.id,
          reasonCode: closeReasonCode,
          reasonText: selectedReasonObj?.label ?? closeReasonCode,
          note: closeNote.trim() || undefined,
          notifyDoctor: true,
          notifyPatients: true,
          affectedBookingsAction: 'KEEP_EXISTING',
        });
        updated = {
          ...updated,
          status: 'CLOSED',
          closeReason: selectedReasonObj?.label ?? closeReasonCode,
          closeReasonCode,
        };
      }

      const editedDuringSubmit = JSON.stringify(getValues()) !== JSON.stringify(rawSnapshot);
      updateSlotInStore(slot.id, updated);
      await queryClient.invalidateQueries({ queryKey: adminExaminationSlotsQueryKey });
      reset(rawSnapshot, { keepValues: true });
      if (!editedDuringSubmit) {
        allowNavigation();
        navigate('/admin/slots');
      } else {
        guardAction(() => navigate('/admin/slots'));
      }
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Không thể cập nhật khung giờ khám.');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-slate-900/60 p-3 backdrop-blur-[2px]"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) requestClose();
      }}
    >
      <form
        role="dialog"
        aria-modal="true"
        aria-labelledby="slot-edit-title"
        onSubmit={handleSubmit(save)}
        noValidate
        className="my-auto flex max-h-[calc(100vh-24px)] w-full max-w-[896px] flex-col overflow-hidden rounded-2xl border border-border bg-white shadow-2xl"
      >
        <SlotEditHeader slot={slot} status={status} onClose={requestClose} />

        <div className="overflow-y-auto">
          <div className="mx-6 mt-5 flex items-start gap-2 rounded-lg border border-sky-200 bg-sky-50 px-4 py-3 text-[11px] leading-relaxed text-sky-900">
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
            <p>
              <b>Lưu ý vận hành Khám Ngoại trú:</b> Cập nhật thông tin khung giờ khám sẽ tự động
              đồng bộ thời gian thực đến Cổng đặt hẹn người bệnh và Lịch làm việc Bác sĩ. Các lượt
              khám đã đặt ({slot.capacityBooked}/{slot.capacityMax} chỗ) được bảo lưu.
            </p>
          </div>

          {message && (
            <p
              role="status"
              className="mx-6 mt-3 rounded border border-amber-200 bg-amber-50 p-2 text-xs text-amber-700"
            >
              {message}
            </p>
          )}

          <div className="grid gap-x-5 gap-y-4 px-6 py-5 sm:grid-cols-2">
            <FormField
              label="Mã Slot khám (Slot ID)"
              required
              hint="Định danh chuẩn hệ thống duy nhất."
            >
              <input
                readOnly
                className={`${formControlClass} bg-slate-100 font-mono font-bold text-slate-700 cursor-not-allowed`}
                {...register('code')}
              />
            </FormField>

            <FormField label="Phân loại dịch vụ" required error={errors.serviceType?.message}>
              <select
                className={formControlClass}
                {...register('serviceType', {
                  onChange: (e) => {
                    const newType = e.target.value as ServiceType;
                    const matched = serviceOptions.find((s) => s.type === newType);
                    if (matched) {
                      setValue('serviceId', matched.id, {
                        shouldDirty: true,
                        shouldValidate: true,
                      });
                      setValue('serviceName', matched.name, {
                        shouldDirty: true,
                        shouldValidate: true,
                      });
                      setValue('serviceCode', matched.code, {
                        shouldDirty: true,
                        shouldValidate: true,
                      });
                      setValue('specialty', matched.specialty, {
                        shouldDirty: true,
                        shouldValidate: true,
                      });
                    }
                  },
                })}
              >
                <option value="OUTPATIENT">Khám Ngoại trú (OUTPATIENT)</option>
                <option value="DIAGNOSTIC">Cận lâm sàng (DIAGNOSTIC)</option>
                <option value="INPATIENT">Nội trú (INPATIENT)</option>
              </select>
            </FormField>

            <FormField label="Dịch vụ khám" required error={errors.serviceId?.message}>
              <select
                className={formControlClass}
                value={selectedServiceId}
                onChange={(e) => {
                  const found = serviceOptions.find((s) => s.id === e.target.value);
                  if (found) {
                    setValue('serviceId', found.id, { shouldValidate: true, shouldDirty: true });
                    setValue('serviceName', found.name, {
                      shouldValidate: true,
                      shouldDirty: true,
                    });
                    setValue('serviceCode', found.code, {
                      shouldValidate: true,
                      shouldDirty: true,
                    });
                    setValue('specialty', found.specialty, {
                      shouldValidate: true,
                      shouldDirty: true,
                    });
                  }
                }}
              >
                {filteredServices.map((srv) => (
                  <option key={srv.id} value={srv.id}>
                    {srv.code} - {srv.name}
                  </option>
                ))}
              </select>
            </FormField>

            <FormField label="Chuyên khoa" required error={errors.specialty?.message}>
              <select className={formControlClass} {...register('specialty')}>
                {specialtyOptions.map((item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </select>
            </FormField>

            <FormField label="Bác sĩ phụ trách" required error={errors.doctorId?.message}>
              <select
                className={formControlClass}
                value={selectedDoctorId}
                onChange={(e) => {
                  const found = doctorOptions.find((d) => d.id === e.target.value);
                  if (found) {
                    setValue('doctorId', found.id, { shouldValidate: true, shouldDirty: true });
                    setValue('doctorName', found.name, { shouldValidate: true, shouldDirty: true });
                  } else {
                    setValue('doctorId', '', { shouldValidate: true, shouldDirty: true });
                    setValue('doctorName', '', { shouldValidate: true, shouldDirty: true });
                  }
                }}
              >
                <option value="">-- Chưa phân công bác sĩ --</option>
                {doctorOptions.map((item) => (
                  <option key={item.id} value={item.id}>
                    {formatSlotDoctorOptionLabel(
                      item.name,
                      item.specialty,
                      Boolean(selectedService),
                      item.sameDepartment,
                    )}
                  </option>
                ))}
              </select>
            </FormField>

            <FormField label="Phòng khám / Buồng khám" required error={errors.room?.message}>
              <select className={formControlClass} {...register('room')}>
                {roomOptions.map((rm) => (
                  <option key={rm.id} value={rm.code}>
                    {rm.name}
                  </option>
                ))}
              </select>
            </FormField>

            <FormField label="Ngày áp dụng (YYYY-MM-DD)" required error={errors.date?.message}>
              <input type="date" className={formControlClass} {...register('date')} />
            </FormField>

            <div>
              <div className="grid grid-cols-2 gap-2">
                <FormField label="Giờ bắt đầu" required error={errors.startTime?.message}>
                  <input type="time" className={formControlClass} {...register('startTime')} />
                </FormField>
                <FormField label="Giờ kết thúc" required error={errors.endTime?.message}>
                  <input type="time" className={formControlClass} {...register('endTime')} />
                </FormField>
              </div>
            </div>

            <FormField
              label="Sức chứa tiếp nhận tối đa"
              required
              error={errors.capacityMax?.message}
              hint={`Đã tiếp nhận ${slot.capacityBooked}/${slot.capacityMax} lượt khám.`}
            >
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min={Math.max(1, slot.capacityBooked)}
                  max={100}
                  className={formControlClass}
                  {...register('capacityMax', { valueAsNumber: true })}
                />
                <div className="flex shrink-0 gap-1 pt-1.5">
                  {[4, 6, 8, 10, 12].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() =>
                        setValue('capacityMax', preset, {
                          shouldDirty: true,
                          shouldValidate: true,
                        })
                      }
                      className={`rounded border px-2 py-1 text-[11px] font-semibold transition-colors cursor-pointer ${
                        capacityMax === preset
                          ? 'border-primary bg-sky-50 text-primary'
                          : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      {preset}
                    </button>
                  ))}
                </div>
              </div>
            </FormField>

            <FormField label="Trạng thái khung giờ" required error={errors.status?.message}>
              <select className={formControlClass} {...register('status')}>
                <option value="OPEN">Đang mở</option>
                <option value="FULL">Hết chỗ</option>
                <option value="CLOSED">Đã đóng</option>
              </select>
            </FormField>

            {isTransitioningToClosed && (
              <div className="sm:col-span-2 space-y-3 rounded-xl border border-amber-300 bg-amber-50 p-4">
                <div className="flex items-start gap-2.5">
                  <AlertTriangle
                    className="mt-0.5 h-5 w-5 shrink-0 text-amber-600"
                    aria-hidden="true"
                  />
                  <div>
                    <h4 className="text-xs font-bold text-amber-900">
                      Xác nhận đóng khung giờ khám
                      {slot.capacityBooked > 0
                        ? ` (hiện có ${slot.capacityBooked} lượt đặt hẹn)`
                        : ''}
                    </h4>
                    <p className="mt-0.5 text-xs leading-relaxed text-amber-800">
                      Hệ thống sẽ ngừng nhận lượt đặt mới và ghi nhận lý do đóng khung giờ trên nhật
                      ký vận hành.
                    </p>
                  </div>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="slot-edit-close-reason"
                      className="mb-1 block text-xs font-semibold text-amber-950"
                    >
                      Lý do đóng khung giờ *
                    </label>
                    <select
                      id="slot-edit-close-reason"
                      value={closeReasonCode}
                      onChange={(e) => setCloseReasonCode(e.target.value as CloseSlotReasonCode)}
                      className={formControlClass}
                    >
                      {CLOSE_SLOT_REASONS.map((r) => (
                        <option key={r.code} value={r.code}>
                          {r.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label
                      htmlFor="slot-edit-close-note"
                      className="mb-1 block text-xs font-semibold text-amber-950"
                    >
                      Ghi chú bổ sung {closeReasonCode === 'OTHER' ? '*' : '(tùy chọn)'}
                    </label>
                    <input
                      id="slot-edit-close-note"
                      value={closeNote}
                      onChange={(e) => setCloseNote(e.target.value)}
                      placeholder="Nhập chi tiết lý do đóng khung giờ..."
                      className={formControlClass}
                    />
                  </div>
                </div>
                {slot.capacityBooked > 0 && (
                  <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-amber-950">
                    <input
                      type="checkbox"
                      checked={confirmCloseUnderstood}
                      onChange={(e) => setConfirmCloseUnderstood(e.target.checked)}
                      className="h-4 w-4 accent-amber-600"
                    />
                    <span>
                      Tôi xác nhận đã kiểm tra {slot.capacityBooked} lượt đặt phụ thuộc khi đóng
                      khung giờ này.
                    </span>
                  </label>
                )}
              </div>
            )}

            <div className="sm:col-span-2">
              <FormField label="Cơ sở y tế áp dụng" required error={errors.facility?.message}>
                <input
                  readOnly={isHospitalAdmin}
                  className={`${formControlClass} ${isHospitalAdmin ? 'cursor-not-allowed bg-slate-100 text-slate-700' : ''}`}
                  placeholder="Cơ sở y tế áp dụng"
                  {...register('facility')}
                />
              </FormField>
            </div>
          </div>
        </div>

        <SlotEditFooter
          isOpen={status === 'OPEN'}
          onClose={requestClose}
          onToggleStatus={() => {
            const next: SlotStatus = status === 'OPEN' ? 'CLOSED' : 'OPEN';
            setValue('status', next, { shouldDirty: true });
            setMessage(
              next === 'CLOSED'
                ? 'Khung giờ đã chuyển sang trạng thái Đã đóng.'
                : 'Khung giờ đã chuyển sang trạng thái Đang mở.',
            );
          }}
        />
      </form>
      <UnsavedChangesModal open={isBlocked} onStay={cancelNavigation} onLeave={confirmNavigation} />
    </div>
  );
}

export { SlotEditModal as ExaminationSlotEditModal };

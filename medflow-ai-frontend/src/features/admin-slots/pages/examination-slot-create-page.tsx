import { zodResolver } from '@hookform/resolvers/zod';
import { Clock, Info } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { Link, useNavigate } from 'react-router-dom';

import { useAdminHospitalOptions } from '@/features/admin-departments/hooks/use-departments';
import { useAuthStore } from '@/features/auth/store/auth.store';
import { AdminPortalShell } from '@/shared/components/layout/admin-portal-shell';
import { UnsavedChangesModal, useUnsavedChanges } from '@/shared/hooks/use-unsaved-changes';
import { loadAdminDraft, removeAdminDraft, saveAdminDraft } from '@/shared/lib/admin-draft-storage';

import { SlotCreateActionBar } from '../components/slot-create-action-bar';
import { SlotCreateForm } from '../components/slot-create-form';
import { SlotCreateSidebar } from '../components/slot-create-sidebar';
import {
  useAdminExaminationSlots,
  useCreateExaminationSlotMutation,
} from '../hooks/use-examination-slots';
import {
  DEFAULT_SLOT_FORM_VALUES,
  examinationSlotSchema,
  type ExaminationSlotFormValues,
} from '../schemas/examination-slot.schema';
import { useExaminationSlotStore } from '../store/examination-slot.store';
import type { ServiceType } from '../types/examination-slot.types';

export function ExaminationSlotCreatePage() {
  const navigate = useNavigate();
  const user = useAuthStore((state) => state.user);
  useAdminExaminationSlots();
  const createSlotMutation = useCreateExaminationSlotMutation();
  const slots = useExaminationSlotStore((state) => state.slots);
  const draft = useExaminationSlotStore((state) => state.draft);
  const addSlot = useExaminationSlotStore((state) => state.addSlot);
  const saveDraft = useExaminationSlotStore((state) => state.saveDraft);
  const clearDraft = useExaminationSlotStore((state) => state.clearDraft);

  const { data: apiHospitals = [] } = useAdminHospitalOptions();
  const isHospitalAdmin = Boolean(
    user?.roles.includes('HOSPITAL_ADMIN') && !user?.roles.includes('SYSTEM_ADMIN'),
  );
  const [message, setMessage] = useState<string | null>(null);
  const [messageTone, setMessageTone] = useState<'error' | 'info'>('info');
  const [isDraftSaved, setIsDraftSaved] = useState(false);
  const [conflictStatus, setConflictStatus] = useState<{
    checked: boolean;
    hasConflict: boolean;
    message: string;
  } | null>(null);

  const [initialDefaults] = useState<ExaminationSlotFormValues>(() => {
    const persisted =
      draft ??
      loadAdminDraft<Partial<ExaminationSlotFormValues>>('examination-slot-create', {
        userId: user?.id ?? null,
      });
    return {
      code: persisted?.code ?? DEFAULT_SLOT_FORM_VALUES.code,
      serviceType: persisted?.serviceType ?? DEFAULT_SLOT_FORM_VALUES.serviceType,
      serviceId: persisted?.serviceId ?? DEFAULT_SLOT_FORM_VALUES.serviceId,
      serviceName: persisted?.serviceName ?? DEFAULT_SLOT_FORM_VALUES.serviceName,
      serviceCode: persisted?.serviceCode ?? DEFAULT_SLOT_FORM_VALUES.serviceCode,
      specialty: persisted?.specialty ?? DEFAULT_SLOT_FORM_VALUES.specialty,
      date: persisted?.date ?? DEFAULT_SLOT_FORM_VALUES.date,
      startTime: persisted?.startTime ?? DEFAULT_SLOT_FORM_VALUES.startTime,
      endTime: persisted?.endTime ?? DEFAULT_SLOT_FORM_VALUES.endTime,
      facility: persisted?.facility ?? DEFAULT_SLOT_FORM_VALUES.facility,
      capacityMax: persisted?.capacityMax ?? DEFAULT_SLOT_FORM_VALUES.capacityMax,
      room: persisted?.room ?? DEFAULT_SLOT_FORM_VALUES.room,
      doctorId: persisted?.doctorId ?? DEFAULT_SLOT_FORM_VALUES.doctorId,
      doctorName: persisted?.doctorName ?? DEFAULT_SLOT_FORM_VALUES.doctorName,
      status: persisted?.status ?? DEFAULT_SLOT_FORM_VALUES.status,
    };
  });

  const form = useForm<ExaminationSlotFormValues>({
    resolver: zodResolver(examinationSlotSchema),
    defaultValues: initialDefaults,
  });

  const {
    handleSubmit,
    setValue,
    getValues,
    reset,
    control,
    formState: { isDirty, isSubmitting },
  } = form;

  const { isBlocked, confirmNavigation, cancelNavigation, allowNavigation, guardAction } =
    useUnsavedChanges(isDirty);

  const currentServiceType = useWatch({ control, name: 'serviceType' }) ?? 'OUTPATIENT';
  const currentRoom = useWatch({ control, name: 'room' }) ?? '';
  const currentCapacity = useWatch({ control, name: 'capacityMax' }) ?? 8;
  const currentFacility = useWatch({ control, name: 'facility' }) ?? '';

  useEffect(() => {
    if (!currentFacility && apiHospitals.length === 1 && apiHospitals[0]?.name) {
      setValue('facility', apiHospitals[0].name, { shouldDirty: false });
    }
  }, [apiHospitals, currentFacility, setValue]);

  // Auto-save draft every 30s when dirty (skip while error/submitting)
  useEffect(() => {
    if (!isDirty || isSubmitting) return;
    const timer = window.setInterval(() => {
      if (messageTone === 'error' && message) return;
      const snapshot: ExaminationSlotFormValues = { ...getValues() };
      const saved = saveAdminDraft('examination-slot-create', snapshot, {
        userId: user?.id ?? null,
      });
      if (saved.ok) {
        saveDraft(snapshot);
        setIsDraftSaved(true);
      }
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [getValues, isDirty, isSubmitting, message, messageTone, saveDraft, user?.id]);

  // Global hotkeys (Esc to cancel, Ctrl+S to save)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        guardAction(() => navigate('/admin/slots'));
      }
      if (e.ctrlKey && e.key.toLowerCase() === 's') {
        e.preventDefault();
        document.getElementById('slot-create-submit')?.click();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [guardAction, navigate]);

  const handleManualDraftSave = () => {
    const snapshot: ExaminationSlotFormValues = { ...getValues() };
    const saved = saveAdminDraft('examination-slot-create', snapshot, {
      userId: user?.id ?? null,
    });
    if (!saved.ok) {
      setMessageTone('error');
      setMessage(saved.error);
      return;
    }
    saveDraft(snapshot);
    reset(snapshot, { keepValues: true });
    setIsDraftSaved(true);
    setMessageTone('info');
    setMessage('Đã lưu bản nháp khung giờ khám vào bộ nhớ phiên làm việc.');
    setTimeout(() => setMessage(null), 3000);
  };

  const handleCheckConflict = () => {
    const values = getValues();
    if (!values.date || !values.startTime || !values.endTime) {
      setConflictStatus({
        checked: true,
        hasConflict: true,
        message: 'Vui lòng điền đầy đủ ngày khám, giờ bắt đầu và giờ kết thúc để kiểm tra.',
      });
      return;
    }

    // Check doctor conflict
    if (values.doctorId) {
      const doctorConflict = slots.find(
        (s) =>
          s.date === values.date &&
          s.doctorId === values.doctorId &&
          !(values.endTime <= s.startTime || values.startTime >= s.endTime),
      );
      if (doctorConflict) {
        setConflictStatus({
          checked: true,
          hasConflict: true,
          message: `Xung đột lịch bác sĩ: ${doctorConflict.doctorName} đã có slot ${doctorConflict.code} (${doctorConflict.startTime}–${doctorConflict.endTime}) vào ngày này.`,
        });
        return;
      }
    }

    // Check room conflict
    if (values.room) {
      const roomConflict = slots.find(
        (s) =>
          s.date === values.date &&
          s.room === values.room &&
          !(values.endTime <= s.startTime || values.startTime >= s.endTime),
      );
      if (roomConflict) {
        setConflictStatus({
          checked: true,
          hasConflict: true,
          message: `Xung đột phòng khám: Phòng ${values.room} đã có slot ${roomConflict.code} (${roomConflict.startTime}–${roomConflict.endTime}) vào ngày này.`,
        });
        return;
      }
    }

    setConflictStatus({
      checked: true,
      hasConflict: false,
      message: 'Tài nguyên hợp lệ, không phát hiện xung đột lịch bác sĩ và phòng khám.',
    });
  };

  const handleViewBookings = () => {
    setMessageTone('info');
    setMessage('Hiện chưa có lượt đặt nào trên khung giờ mới khởi tạo.');
    setTimeout(() => setMessage(null), 3000);
  };

  const handleCreate = async (values: ExaminationSlotFormValues) => {
    setMessage(null);
    const trimmedCode = values.code.trim();
    const rawSnapshot = structuredClone(getValues());
    if (
      trimmedCode &&
      slots.some((s) => s.code.toLowerCase() === trimmedCode.toLowerCase())
    ) {
      setIsDraftSaved(false);
      setMessageTone('error');
      setMessage(`Mã slot "${trimmedCode}" đã tồn tại trên hệ thống.`);
      return;
    }

    try {
      const created = await createSlotMutation.mutateAsync(values);
      const editedDuringSubmit = JSON.stringify(getValues()) !== JSON.stringify(rawSnapshot);
      addSlot(created);
      clearDraft();
      removeAdminDraft('examination-slot-create', { userId: user?.id ?? null });
      reset(rawSnapshot, { keepValues: true });
      if (!editedDuringSubmit) {
        allowNavigation();
        navigate('/admin/slots');
      } else {
        guardAction(() => navigate('/admin/slots'));
      }
    } catch (err) {
      setIsDraftSaved(false);
      setMessageTone('error');
      setMessage(err instanceof Error ? err.message : 'Không thể tạo mới khung giờ khám.');
    }
  };

  return (
    <AdminPortalShell
      activeTab="Quản lý Slot khám"
      showTabs={false}
      breadcrumbs={[
        { label: 'Cấu hình Cơ sở' },
        { label: 'Quản lý Slot khám', href: '/admin/slots' },
        { label: 'Tạo khung giờ khám' },
      ]}
    >
      <form onSubmit={handleSubmit(handleCreate)}>
        <main className="mx-auto max-w-[1720px] px-6 pb-28 pt-6">
          {/* Subheader bar matching Figma SCR-ADM-SLT-02 */}
          <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-3">
              <Link
                to="/admin/slots"
                className="rounded-lg border border-border bg-white px-3 py-1.5 text-xs text-sub shadow-2xs hover:border-slate-300 hover:text-primary transition-colors"
              >
                ← Quay lại Danh sách Slot khám
              </Link>
              <span className="text-slate-300">|</span>
              <span className="rounded-full border border-sky-200 bg-sky-50 px-3 py-1 text-[11px] font-semibold text-primary">
                ● Tạo mới (Draft Mode)
              </span>
            </div>

            <div className="flex items-center gap-2 text-xs text-slate-500">
              <Clock className="h-3.5 w-3.5 text-slate-400" />
              <span>{isDraftSaved ? 'Đã lưu bản nháp' : 'Thay đổi chưa lưu'}</span>
            </div>
          </div>

          {/* Page Heading */}
          <div className="mt-4">
            <h1 className="text-2xl font-bold tracking-tight text-ink">Tạo khung giờ khám</h1>
            <p className="mt-1 text-xs text-slate-500">
              Gán dịch vụ, bác sĩ, thời gian, phòng và sức chứa cho slot.
            </p>
          </div>

          {/* Operational Notice Banner */}
          <div className="my-5 flex items-start gap-3 rounded-lg border border-sky-200 bg-sky-50/70 p-4 text-xs leading-relaxed text-sky-900 shadow-2xs">
            <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-white text-sky-600 shadow-2xs mt-0.5">
              <Info className="h-4 w-4" />
            </span>
            <p>
              <span className="font-bold">Lưu ý vận hành:</span> Mở slot khi dịch vụ hợp lệ, giờ kết
              thúc sau giờ bắt đầu và tài nguyên không xung đột. Không giảm sức chứa dưới số lượt đã
              đặt.
            </p>
          </div>

          {/* Status Message / Notification */}
          {message && (
            <div
              role={messageTone === 'error' ? 'alert' : 'status'}
              className={`mb-5 rounded-lg border p-3 text-xs shadow-2xs ${
                messageTone === 'error'
                  ? 'border-rose-200 bg-rose-50 text-rose-800'
                  : 'border-amber-200 bg-amber-50 text-amber-800'
              }`}
            >
              {message}
            </div>
          )}

          {/* Main 2-Column Grid */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
            {/* Left 2 Cols: Form Fields */}
            <div className="lg:col-span-2">
              <SlotCreateForm
                form={form}
                serviceType={currentServiceType as ServiceType}
                facilityLocked={isHospitalAdmin && apiHospitals.length === 1}
                onServiceTypeChange={(type) => {
                  setValue('serviceType', type, { shouldValidate: true, shouldDirty: true });
                  // Reset service when type changes
                  setValue('serviceId', '', { shouldValidate: true, shouldDirty: true });
                }}
                selectedRoom={currentRoom}
                onRoomSelect={(roomCode) =>
                  setValue('room', roomCode, { shouldValidate: true, shouldDirty: true })
                }
                onRoomClear={() =>
                  setValue('room', '', { shouldValidate: true, shouldDirty: true })
                }
                capacityMax={currentCapacity}
                onCapacityQuickPick={(cap) =>
                  setValue('capacityMax', cap, { shouldValidate: true, shouldDirty: true })
                }
              />
            </div>

            {/* Right 1 Col: Resource Verification & Capacity Control Sidebar */}
            <div className="lg:col-span-1">
              <SlotCreateSidebar
                onCheckConflict={handleCheckConflict}
                conflictStatus={conflictStatus}
                onViewBookings={handleViewBookings}
              />
            </div>
          </div>
        </main>

        {/* Bottom Fixed Action Bar */}
        <SlotCreateActionBar
          onCancel={() => guardAction(() => navigate('/admin/slots'))}
          onSaveDraft={handleManualDraftSave}
          isSubmitting={isSubmitting}
        />
      </form>

      <UnsavedChangesModal open={isBlocked} onStay={cancelNavigation} onLeave={confirmNavigation} />
    </AdminPortalShell>
  );
}

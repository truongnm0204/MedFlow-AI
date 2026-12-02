import { zodResolver } from '@hookform/resolvers/zod';
import { Clock, Info } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { type FieldErrors, useForm, useWatch } from 'react-hook-form';
import { Link, useNavigate } from 'react-router-dom';

import { useAuthStore } from '@/features/auth/store/auth.store';
import { AdminPortalShell } from '@/shared/components/layout/admin-portal-shell';
import { UnsavedChangesModal, useUnsavedChanges } from '@/shared/hooks/use-unsaved-changes';
import { loadAdminDraft, removeAdminDraft, saveAdminDraft } from '@/shared/lib/admin-draft-storage';

import { ServiceCreateActionBar } from '../components/service-create-action-bar';
import { ServiceCreateForm } from '../components/service-create-form';
import { ServiceCreateSidebar } from '../components/service-create-sidebar';
import {
  useCreateExaminationServiceMutation,
  useServiceDepartments,
} from '../hooks/use-examination-services';
import {
  examinationServiceSchema,
  type ExaminationServiceFormValues,
} from '../schemas/examination-service.schema';
import { useExaminationServiceStore } from '../store/examination-service.store';

const EMPTY_SERVICE_FORM_VALUES: ExaminationServiceFormValues = {
  code: '',
  name: '',
  category: 'Khám Lâm sàng',
  department: '',
  description: '',
  onlineBooking: true,
  status: 'ACTIVE',
};

export function ExaminationServiceCreatePage() {
  const navigate = useNavigate();
  const user = useAuthStore((state) => state.user);
  const draft = useExaminationServiceStore((state) => state.draft);
  const saveDraft = useExaminationServiceStore((state) => state.saveDraft);
  const clearDraft = useExaminationServiceStore((state) => state.clearDraft);
  const createServiceMutation = useCreateExaminationServiceMutation();
  const { data: apiDepartments = [], isPending: isLoadingDepartments } = useServiceDepartments();
  const activeDepartments = useMemo(
    () => apiDepartments.filter((dept) => dept.isActive),
    [apiDepartments],
  );

  const [message, setMessage] = useState<string | null>(null);
  const [isDraftSaved, setIsDraftSaved] = useState(false);

  const [initialDefaults] = useState<ExaminationServiceFormValues>(() => {
    const persisted =
      draft ??
      loadAdminDraft<Partial<ExaminationServiceFormValues>>('examination-service-create', {
        userId: user?.id ?? null,
      });
    return {
      code: persisted?.code ?? EMPTY_SERVICE_FORM_VALUES.code,
      name: persisted?.name ?? EMPTY_SERVICE_FORM_VALUES.name,
      category: persisted?.category ?? EMPTY_SERVICE_FORM_VALUES.category,
      department: persisted?.department ?? EMPTY_SERVICE_FORM_VALUES.department,
      description: persisted?.description ?? EMPTY_SERVICE_FORM_VALUES.description,
      onlineBooking: persisted?.onlineBooking ?? EMPTY_SERVICE_FORM_VALUES.onlineBooking,
      status: persisted?.status ?? EMPTY_SERVICE_FORM_VALUES.status,
    };
  });

  const {
    register,
    handleSubmit,
    setValue,
    getValues,
    reset,
    control,
    formState: { errors, isDirty },
  } = useForm<ExaminationServiceFormValues>({
    resolver: zodResolver(examinationServiceSchema),
    defaultValues: initialDefaults,
  });

  const { isBlocked, confirmNavigation, cancelNavigation, allowNavigation, guardAction } =
    useUnsavedChanges(isDirty);

  const category = useWatch({ control, name: 'category' }) ?? 'Khám Lâm sàng';
  const onlineBooking = useWatch({ control, name: 'onlineBooking' }) ?? true;
  const description = useWatch({ control, name: 'description' }) ?? '';

  useEffect(() => {
    if (!isDirty) return;
    const timer = window.setInterval(() => {
      const snapshot: ExaminationServiceFormValues = { ...getValues() };
      const saved = saveAdminDraft('examination-service-create', snapshot, {
        userId: user?.id ?? null,
      });
      if (saved.ok) {
        saveDraft(snapshot);
        setIsDraftSaved(true);
      }
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [getValues, isDirty, saveDraft, user?.id]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        guardAction(() => navigate('/admin/services'));
      }
      if (e.ctrlKey && e.key.toLowerCase() === 's') {
        e.preventDefault();
        document.getElementById('service-create-submit')?.click();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [guardAction, navigate]);

  const handleManualDraftSave = () => {
    const snapshot: ExaminationServiceFormValues = { ...getValues() };
    const saved = saveAdminDraft('examination-service-create', snapshot, {
      userId: user?.id ?? null,
    });
    if (!saved.ok) {
      setMessage(saved.error);
      return;
    }
    saveDraft(snapshot);
    reset(snapshot, { keepValues: true });
    setIsDraftSaved(true);
    setMessage('Đã lưu bản nháp vào bộ nhớ tạm của phiên.');
    setTimeout(() => setMessage(null), 3000);
  };

  const handleInvalid = (fieldErrors: FieldErrors<ExaminationServiceFormValues>) => {
    const firstError = Object.values(fieldErrors).find((item) => item?.message);
    setMessage(
      firstError?.message
        ? `Không thể tạo dịch vụ: ${firstError.message}`
        : 'Vui lòng kiểm tra lại các trường bắt buộc trước khi tạo dịch vụ.',
    );
  };

  const handleCreate = async (values: ExaminationServiceFormValues) => {
    setMessage(null);
    const matchedDept = activeDepartments.find((dept) => dept.name === values.department);
    if (activeDepartments.length > 0 && !matchedDept) {
      setMessage('Khoa chuyên môn không tồn tại trong danh mục DB. Vui lòng chọn lại.');
      return;
    }
    const rawSnapshot = structuredClone(getValues());
    try {
      await createServiceMutation.mutateAsync({
        values,
        departmentId: matchedDept?.id ?? null,
      });
      const editedDuringSubmit = JSON.stringify(getValues()) !== JSON.stringify(rawSnapshot);
      clearDraft();
      removeAdminDraft('examination-service-create', { userId: user?.id ?? null });
      reset(rawSnapshot, { keepValues: true });
      if (!editedDuringSubmit) {
        allowNavigation();
        navigate('/admin/services');
      } else {
        guardAction(() => navigate('/admin/services'));
      }
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Không thể tạo mới dịch vụ khám.');
    }
  };

  return (
    <AdminPortalShell
      showTabs={false}
      breadcrumbs={[
        { label: 'Cấu hình Cơ sở' },
        { label: 'Danh mục Dịch vụ Khám', href: '/admin/services' },
        { label: 'Thêm mới Dịch vụ Khám' },
      ]}
    >
      <form onSubmit={handleSubmit(handleCreate, handleInvalid)} noValidate>
        <main className="px-6 pb-28 pt-6">
          <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-3">
              <Link
                to="/admin/services"
                className="rounded-lg border border-border bg-white px-3 py-1.5 text-xs text-sub shadow-xs hover:border-slate-300 hover:text-primary transition-colors"
              >
                ← Quay lại Danh mục Dịch vụ
              </Link>
              <span className="text-slate-300">|</span>
              <span className="rounded-full border border-sky-200 bg-sky-50 px-3 py-1 text-[11px] font-semibold text-primary">
                ● Tạo mới (Draft Mode)
              </span>
            </div>

            <div className="flex items-center gap-2 text-xs text-slate-500">
              <Clock className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
              <span>{isDraftSaved ? 'Đã lưu bản nháp' : 'Thay đổi chưa lưu'}</span>
            </div>
          </div>

          <div className="mt-4">
            <h1 className="text-2xl font-bold tracking-tight text-ink">
              Thêm mới Dịch vụ Khám Ngoại trú
            </h1>
            <p className="mt-1 text-xs text-slate-500">
              Khai báo mã, tên, loại và khoa quản lý. Bật đặt lịch trực tuyến khi dịch vụ còn slot
              hợp lệ.
            </p>
          </div>

          <div className="my-5 flex items-start gap-3 rounded-lg border border-sky-200 bg-sky-50/70 p-4 text-xs leading-relaxed text-sky-900 shadow-xs">
            <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-white text-sky-600 shadow-2xs mt-0.5">
              <Info className="h-4 w-4" aria-hidden="true" />
            </span>
            <p>
              <span className="font-bold">Lưu ý vận hành Khám Ngoại trú:</span> Dịch vụ lưu thông
              tin danh mục và cờ đặt lịch trực tuyến. Thời lượng, bác sĩ và phòng được gán theo slot
              tại khung giờ khám; biểu phí áp dụng theo bảng giá cơ sở (không tự động gán giá mặc
              định).
            </p>
          </div>

          {message && (
            <div
              role="status"
              className="mb-5 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800 shadow-xs"
            >
              {message}
            </div>
          )}

          <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1.65fr)_minmax(340px,1fr)]">
            <ServiceCreateForm
              register={register}
              errors={errors}
              category={category}
              onCategoryChange={(val) => setValue('category', val, { shouldDirty: true })}
              onlineBooking={onlineBooking}
              onOnlineBookingChange={(val) => setValue('onlineBooking', val, { shouldDirty: true })}
              descriptionLength={description.length}
              departments={activeDepartments}
              isLoadingDepartments={isLoadingDepartments}
            />

            <ServiceCreateSidebar />
          </div>
        </main>

        <ServiceCreateActionBar
          onCancel={() => guardAction(() => navigate('/admin/services'))}
          onSaveDraft={handleManualDraftSave}
        />
      </form>

      <UnsavedChangesModal open={isBlocked} onStay={cancelNavigation} onLeave={confirmNavigation} />
    </AdminPortalShell>
  );
}

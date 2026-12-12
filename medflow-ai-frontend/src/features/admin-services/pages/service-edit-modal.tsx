import { zodResolver } from '@hookform/resolvers/zod';
import { DollarSign, Info, Loader2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { type FieldErrors, useForm, useWatch } from 'react-hook-form';
import { useNavigate, useParams } from 'react-router-dom';

import { FormField, formControlClass } from '@/shared/components/form/form-primitives';
import { UnsavedChangesModal, useUnsavedChanges } from '@/shared/hooks/use-unsaved-changes';
import { Button } from '@/shared/ui/button';

import { ServiceEditFooter, ServiceEditHeader } from '../components/service-edit-chrome';
import { ServicePriceHistoryModal } from '../components/service-price-history-modal';
import { ServicePriceUpdateModal } from '../components/service-price-update-modal';
import {
  useAdminExaminationServices,
  useServiceDepartments,
  useUpdateExaminationServiceMutation,
} from '../hooks/use-examination-services';
import {
  examinationServiceSchema,
  type ExaminationServiceFormValues,
} from '../schemas/examination-service.schema';
import { useExaminationServiceStore } from '../store/examination-service.store';

export function ServiceEditModal() {
  const { serviceId } = useParams();
  const navigate = useNavigate();

  const { isLoading } = useAdminExaminationServices();
  const { data: apiDepartments = [], isPending: isLoadingDepartments } = useServiceDepartments();
  const updateMutation = useUpdateExaminationServiceMutation();

  const services = useExaminationServiceStore((state) => state.services);
  const updateServiceInStore = useExaminationServiceStore((state) => state.updateService);
  const setPriceHistoryService = useExaminationServiceStore(
    (state) => state.setPriceHistoryService,
  );
  const setUpdatePriceService = useExaminationServiceStore((state) => state.setUpdatePriceService);

  const service = useMemo(
    () =>
      services.find(
        (item) =>
          item.id.toLowerCase() === (serviceId ?? '').toLowerCase() ||
          item.code.toLowerCase() === (serviceId ?? '').toLowerCase(),
      ),
    [serviceId, services],
  );

  const serviceDepartment = service?.department;
  const departmentOptions = useMemo(() => {
    const set = new Set<string>(
      apiDepartments.filter((item) => item.isActive).map((item) => item.name),
    );
    if (
      serviceDepartment &&
      serviceDepartment !== 'Chưa phân khoa' &&
      (isLoadingDepartments || !set.has(serviceDepartment))
    ) {
      set.add(serviceDepartment);
    }
    return Array.from(set);
  }, [apiDepartments, isLoadingDepartments, serviceDepartment]);

  const [message, setMessage] = useState('');

  const {
    register,
    handleSubmit,
    setValue,
    getValues,
    control,
    reset,
    formState: { errors, isDirty },
  } = useForm<ExaminationServiceFormValues>({
    resolver: zodResolver(examinationServiceSchema),
    defaultValues: service,
  });

  const { isBlocked, confirmNavigation, cancelNavigation, allowNavigation, guardAction } =
    useUnsavedChanges(isDirty);

  const syncedServiceIdRef = useRef<string | null>(service?.id ?? null);
  useEffect(() => {
    if (!service) return;
    if (syncedServiceIdRef.current !== service.id || !isDirty) {
      syncedServiceIdRef.current = service.id;
      reset(service);
    }
  }, [isDirty, service, reset]);

  const status = useWatch({ control, name: 'status' });
  const onlineBooking = useWatch({ control, name: 'onlineBooking' }) ?? true;
  const description = useWatch({ control, name: 'description' }) ?? '';

  const requestClose = () => {
    guardAction(() => navigate('/admin/services'));
  };

  useEffect(() => {
    const handleKeys = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        guardAction(() => navigate('/admin/services'));
      }
      if (event.ctrlKey && event.key.toLowerCase() === 's') {
        event.preventDefault();
        document.getElementById('service-edit-submit')?.click();
      }
    };
    window.addEventListener('keydown', handleKeys);
    return () => window.removeEventListener('keydown', handleKeys);
  }, [guardAction, navigate]);

  if (isLoading && !service) {
    return (
      <div className="fixed inset-0 z-50 grid place-items-center bg-slate-900/60 p-4">
        <div className="flex items-center gap-2 rounded-xl bg-white p-6 text-sm text-sub">
          <Loader2 className="h-4 w-4 animate-spin text-primary" aria-hidden="true" />
          <span>Đang tải thông tin dịch vụ khám...</span>
        </div>
      </div>
    );
  }

  if (!service) {
    return (
      <div className="fixed inset-0 z-50 grid place-items-center bg-slate-900/60 p-4">
        <div className="rounded-xl bg-white p-8 text-sm">
          <p>Không tìm thấy hồ sơ dịch vụ khám.</p>
          <Button className="mt-4" onClick={() => navigate('/admin/services')}>
            Quay lại danh sách
          </Button>
        </div>
      </div>
    );
  }

  const handleInvalid = (fieldErrors: FieldErrors<ExaminationServiceFormValues>) => {
    const firstError = Object.values(fieldErrors).find((item) => item?.message);
    setMessage(
      firstError?.message
        ? `Không thể cập nhật dịch vụ: ${firstError.message}`
        : 'Vui lòng kiểm tra lại các trường bắt buộc trước khi lưu.',
    );
  };

  const save = async (values: ExaminationServiceFormValues) => {
    setMessage('');
    const matchedDept = apiDepartments.find((dept) => dept.name === values.department);
    if (apiDepartments.length > 0 && !matchedDept) {
      setMessage('Khoa chuyên môn không tồn tại trong danh mục DB. Vui lòng chọn lại.');
      return;
    }
    const rawSnapshot = structuredClone(getValues());
    try {
      await updateMutation.mutateAsync({
        serviceId: service.id,
        values: { ...values, code: service.code },
        departmentId: matchedDept?.id ?? null,
      });
      const editedDuringSubmit = JSON.stringify(getValues()) !== JSON.stringify(rawSnapshot);
      updateServiceInStore(service.id, {
        name: values.name,
        category: values.category,
        department: values.department,
        description: values.description,
        onlineBooking: values.onlineBooking,
        status: values.status,
      });
      reset(rawSnapshot, { keepValues: true });
      if (!editedDuringSubmit) {
        allowNavigation();
        navigate('/admin/services');
      } else {
        guardAction(() => navigate('/admin/services'));
      }
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Không thể cập nhật dịch vụ khám.');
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
        aria-labelledby="service-edit-title"
        onSubmit={handleSubmit(save, handleInvalid)}
        noValidate
        className="my-auto flex max-h-[calc(100vh-24px)] w-full max-w-[896px] flex-col overflow-hidden rounded-2xl border border-border bg-white shadow-2xl"
      >
        <ServiceEditHeader
          service={service}
          isActive={status === 'ACTIVE'}
          onClose={requestClose}
        />

        <div className="overflow-y-auto">
          <div className="mx-6 mt-5 flex items-start gap-2 rounded-lg border border-sky-200 bg-sky-50 px-4 py-3 text-[11px] leading-relaxed text-sky-900">
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
            <p>
              <b>Lưu ý vận hành Khám Ngoại trú:</b> Cập nhật thông tin dịch vụ khám và cờ đặt lịch
              trực tuyến sẽ áp dụng trực tiếp trên hệ thống. Biểu phí được đồng bộ theo Bảng giá cơ
              sở; buồng khám và slot phân bổ theo khung giờ khám.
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
              label="Mã Dịch vụ khám (Service ID)"
              required
              hint="Định danh chuẩn quốc tế và HIS (VD: EX-GI-01, EX-2-09)."
              error={errors.code?.message}
            >
              <input
                readOnly
                disabled
                className={`${formControlClass} bg-slate-100 font-mono font-bold text-slate-700 cursor-not-allowed`}
                {...register('code')}
              />
            </FormField>

            <FormField
              label="Khoa công tác trực thuộc / Chuyên môn quản lý"
              required
              error={errors.department?.message}
            >
              <select className={formControlClass} {...register('department')}>
                {departmentOptions.map((item) => (
                  <option key={item}>{item}</option>
                ))}
              </select>
            </FormField>

            <div className="sm:col-span-2">
              <FormField label="Tên Dịch vụ khám ngoại trú" required error={errors.name?.message}>
                <input
                  id="service-name-input"
                  className={formControlClass}
                  placeholder="Nhập tên dịch vụ khám ngoại trú..."
                  {...register('name')}
                />
              </FormField>
            </div>

            <FormField label="Phân loại dịch vụ" required error={errors.category?.message}>
              <select className={formControlClass} {...register('category')}>
                <option value="Khám Lâm sàng">Khám Lâm sàng (EXAMINATION)</option>
                <option value="Hội chẩn Lâm sàng">Hội chẩn Lâm sàng (CONSULTATION)</option>
                <option value="Cận lâm sàng kỹ thuật">Cận lâm sàng kỹ thuật (DIAGNOSTIC)</option>
              </select>
            </FormField>

            <FormField
              label="Đơn giá niêm yết hiện hành"
              hint="Chỉ xem tại đây. Biểu phí được phê duyệt theo quy trình Bảng giá cơ sở."
            >
              <div className="flex gap-2">
                <input
                  readOnly
                  className={`${formControlClass} bg-slate-100 font-bold text-slate-800`}
                  value={service.price.toLocaleString('vi-VN') + ' đ'}
                />
                <button
                  type="button"
                  className="mt-1.5 rounded border border-emerald-300 bg-emerald-50 px-2.5 text-[10px] font-semibold text-emerald-800 hover:bg-emerald-100 transition-colors cursor-pointer inline-flex items-center gap-1"
                  onClick={() => setUpdatePriceService(service)}
                  title="Cập nhật giá dịch vụ theo Bảng giá cơ sở"
                >
                  <DollarSign className="h-3 w-3" aria-hidden="true" />
                  Điều chỉnh giá
                </button>
                <button
                  type="button"
                  className="mt-1.5 rounded border border-border px-2 text-[10px] text-sub hover:text-primary transition-colors cursor-pointer"
                  onClick={() => setPriceHistoryService(service)}
                  title="Xem lịch sử giá"
                >
                  Lịch sử
                </button>
              </div>
            </FormField>

            <label className="flex items-center justify-between gap-2 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-[11px] sm:col-span-2 cursor-pointer">
              <span>
                <b>● Cho phép đặt lịch trực tuyến (Online Booking)</b>
                <small className="block text-sub">
                  Mở cho người bệnh đặt hẹn trực tuyến trên Cổng Patient Portal khi có slot khám
                </small>
              </span>
              <input
                type="checkbox"
                className="accent-primary h-4 w-4 rounded cursor-pointer"
                checked={onlineBooking}
                onChange={(event) =>
                  setValue('onlineBooking', event.target.checked, { shouldDirty: true })
                }
              />
            </label>

            <label
              className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-[11px] sm:col-span-2 cursor-pointer ${
                status === 'ACTIVE'
                  ? 'border-emerald-200 bg-emerald-50'
                  : 'border-slate-200 bg-slate-50'
              }`}
            >
              <span>
                <b>
                  {status === 'ACTIVE'
                    ? '● Đang hoạt động (Active)'
                    : '○ Tạm ngừng dịch vụ (Suspended)'}
                </b>
                <small className="block text-sub">
                  {status === 'ACTIVE'
                    ? 'Cho phép đặt lịch khám trực tuyến và tiếp nhận tại quầy'
                    : 'Tạm ngừng cung cấp, không nhận lịch hoặc phân bổ mới'}
                </small>
              </span>
              <input
                type="checkbox"
                aria-label="Trạng thái dịch vụ"
                className="accent-primary h-4 w-4 rounded cursor-pointer"
                checked={status === 'ACTIVE'}
                onChange={(event) =>
                  setValue('status', event.target.checked ? 'ACTIVE' : 'SUSPENDED', {
                    shouldDirty: true,
                  })
                }
              />
            </label>

            <div className="sm:col-span-2">
              <FormField
                label="Mô tả chi tiết phạm vi khám & Chỉ định lâm sàng"
                error={errors.description?.message}
              >
                <textarea
                  id="service-description-input"
                  rows={3}
                  maxLength={500}
                  className={formControlClass}
                  placeholder="Mô tả tóm tắt phạm vi khám, chỉ định cận lâm sàng..."
                  {...register('description')}
                />
              </FormField>
              <div className="mt-1 flex justify-between text-[10px] text-slate-400">
                <span>Nội dung hiển thị trên Cổng thông tin người bệnh và tiếp nhận.</span>
                <span>{description.length} / 500 ký tự</span>
              </div>
            </div>
          </div>
        </div>

        <ServiceEditFooter
          isActive={status === 'ACTIVE'}
          onClose={requestClose}
          onToggleStatus={() => {
            const next = status === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE';
            setValue('status', next, { shouldDirty: true });
            setMessage(
              next === 'SUSPENDED'
                ? 'Dịch vụ đã chuyển sang trạng thái Tạm dừng.'
                : 'Dịch vụ đã chuyển sang trạng thái Hoạt động.',
            );
          }}
        />
      </form>
      <ServicePriceHistoryModal />
      <ServicePriceUpdateModal />
      <UnsavedChangesModal open={isBlocked} onStay={cancelNavigation} onLeave={confirmNavigation} />
    </div>
  );
}

export { ServiceEditModal as ExaminationServiceEditModal };

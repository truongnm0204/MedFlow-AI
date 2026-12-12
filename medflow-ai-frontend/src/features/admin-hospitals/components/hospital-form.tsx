import { zodResolver } from '@hookform/resolvers/zod';
import { Building2, MapPin } from 'lucide-react';
import { useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { useNavigate } from 'react-router-dom';

import { UnsavedChangesModal, useUnsavedChanges } from '@/shared/hooks/use-unsaved-changes';
import { toast } from '@/shared/ui';

import { hospitalFormSchema, type HospitalFormValues } from '../schemas/hospital.schema';

const LIST_PATH = '/system-admin/hospitals';

export interface HospitalFormProps {
  mode: 'create' | 'edit';
  initialValues?: HospitalFormValues;
  isPending?: boolean;
  submitLabel: string;
  onSubmitForm: (values: HospitalFormValues) => Promise<void>;
}

export function HospitalForm({
  mode,
  initialValues,
  isPending = false,
  submitLabel,
  onSubmitForm,
}: HospitalFormProps) {
  const navigate = useNavigate();
  const [submitError, setSubmitError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    getValues,
    reset,
    control,
    formState: { errors, isSubmitting, isDirty },
  } = useForm<HospitalFormValues>({
    resolver: zodResolver(hospitalFormSchema),
    defaultValues: initialValues ?? {
      hospitalCode: '',
      name: '',
      address: '',
      status: 'ACTIVE',
    },
  });

  const watched = useWatch({ control });
  const { isBlocked, confirmNavigation, cancelNavigation, allowNavigation, guardAction } =
    useUnsavedChanges(isDirty);

  const onSubmit = async (values: HospitalFormValues) => {
    setSubmitError(null);
    const snapshot = structuredClone(getValues());
    try {
      await onSubmitForm({
        ...values,
        hospitalCode: values.hospitalCode.trim().toUpperCase(),
        name: values.name.trim(),
        address: values.address.trim(),
      });
      toast.success(
        mode === 'create'
          ? `Đã tạo cơ sở ${values.name.trim()} (${values.hospitalCode.trim().toUpperCase()}).`
          : `Đã cập nhật cơ sở ${values.name.trim()}.`,
        mode === 'create' ? 'Tạo cơ sở thành công' : 'Cập nhật cơ sở thành công',
      );
      const editedDuringSubmit = JSON.stringify(getValues()) !== JSON.stringify(snapshot);
      reset(snapshot, { keepValues: true });
      if (!editedDuringSubmit) {
        allowNavigation();
        navigate(LIST_PATH);
      } else {
        guardAction(() => navigate(LIST_PATH));
      }
    } catch (error) {
      setSubmitError(
        error instanceof Error ? error.message : 'Không thể lưu thông tin cơ sở y tế.',
      );
    }
  };

  const inputClass =
    'w-full rounded-lg border border-border bg-white px-3 py-2 text-sm text-ink focus:border-primary focus:outline-none';
  const labelClass = 'mb-1 block text-sm font-semibold text-navy';

  return (
    <form onSubmit={handleSubmit(onSubmit)} noValidate>
      {submitError && (
        <div
          role="alert"
          className="mb-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-700"
        >
          {submitError}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-[2fr_1fr]">
        <div className="space-y-6 rounded-xl border border-border bg-white p-6">
          <section className="space-y-4">
            <h2 className="text-xs font-bold uppercase tracking-wide text-sub">
              THÔNG TIN CƠ SỞ Y TẾ
            </h2>

            <div>
              <label htmlFor="hospital-code" className={labelClass}>
                Mã cơ sở *
              </label>
              <input
                id="hospital-code"
                placeholder="VD: MF-DN-01"
                className={`${inputClass} font-mono uppercase`}
                {...register('hospitalCode')}
              />
              <p className="mt-1 text-xs text-sub">
                {mode === 'create'
                  ? 'Hệ thống tự chuẩn hóa chữ in hoa (2–40 ký tự chữ không dấu, số, - hoặc _).'
                  : 'Mã định danh duy nhất của cơ sở trên toàn hệ thống.'}
              </p>
              {errors.hospitalCode && (
                <p role="alert" className="mt-1 text-xs text-rose-600">
                  {errors.hospitalCode.message}
                </p>
              )}
            </div>

            <div>
              <label htmlFor="hospital-name" className={labelClass}>
                Tên cơ sở y tế *
              </label>
              <input
                id="hospital-name"
                placeholder="VD: Bệnh viện Đa khoa MedFlow — Cơ sở Đà Nẵng"
                className={inputClass}
                {...register('name')}
              />
              {errors.name && (
                <p role="alert" className="mt-1 text-xs text-rose-600">
                  {errors.name.message}
                </p>
              )}
            </div>

            <div>
              <label htmlFor="hospital-address" className={labelClass}>
                Địa chỉ cơ sở
              </label>
              <textarea
                id="hospital-address"
                rows={3}
                placeholder="VD: 123 Nguyễn Văn Linh, Quận Hải Châu, TP. Đà Nẵng"
                className={inputClass}
                {...register('address')}
              />
              {errors.address && (
                <p role="alert" className="mt-1 text-xs text-rose-600">
                  {errors.address.message}
                </p>
              )}
            </div>
          </section>

          <section className="space-y-3">
            <h2 className="text-xs font-bold uppercase tracking-wide text-sub">
              TRẠNG THÁI VẬN HÀNH
            </h2>
            <fieldset>
              <legend className={labelClass}>Trạng thái *</legend>
              <div className="flex flex-wrap gap-4">
                <label className="flex items-center gap-2 text-sm text-ink">
                  <input type="radio" value="ACTIVE" {...register('status')} />
                  Đang hoạt động
                </label>
                <label className="flex items-center gap-2 text-sm text-ink">
                  <input type="radio" value="INACTIVE" {...register('status')} />
                  Tạm ngừng
                </label>
              </div>
            </fieldset>
          </section>
        </div>

        <aside
          aria-label="Xem trước cơ sở y tế"
          className="h-fit space-y-3 rounded-xl border border-border bg-white p-6"
        >
          <h2 className="flex items-center gap-2 text-sm font-bold text-navy">
            <Building2 className="h-4 w-4 text-primary" aria-hidden="true" />
            Xem trước cơ sở
          </h2>
          <dl className="space-y-2.5 text-sm">
            <div>
              <dt className="text-xs text-sub">Mã cơ sở</dt>
              <dd data-testid="hospital-preview-code" className="font-mono font-semibold text-ink">
                {watched.hospitalCode?.trim().toUpperCase() || 'CHƯA NHẬP'}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-sub">Tên cơ sở y tế</dt>
              <dd data-testid="hospital-preview-name" className="font-semibold text-ink">
                {watched.name?.trim() || 'Chưa nhập tên cơ sở'}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-sub">Địa chỉ</dt>
              <dd className="flex items-start gap-1.5 text-xs text-sub">
                <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
                <span>{watched.address?.trim() || 'Chưa cập nhật địa chỉ'}</span>
              </dd>
            </div>
            <div>
              <dt className="text-xs text-sub">Trạng thái</dt>
              <dd className="text-ink">
                {watched.status === 'INACTIVE' ? 'Tạm ngừng' : 'Đang hoạt động'}
              </dd>
            </div>
          </dl>
        </aside>
      </div>

      <div className="sticky bottom-0 mt-6 flex justify-end gap-3 border-t border-border bg-white px-6 py-4">
        <button
          type="button"
          onClick={() => guardAction(() => navigate(LIST_PATH))}
          className="rounded-lg border border-border px-4 py-2 text-sm font-semibold text-navy hover:bg-slate-50"
        >
          Hủy bỏ
        </button>
        <button
          type="submit"
          disabled={isSubmitting || isPending}
          className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-white hover:bg-primary-dark disabled:opacity-50"
        >
          {submitLabel}
        </button>
      </div>

      <UnsavedChangesModal open={isBlocked} onStay={cancelNavigation} onLeave={confirmNavigation} />
    </form>
  );
}

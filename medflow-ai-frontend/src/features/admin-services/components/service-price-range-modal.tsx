import { zodResolver } from '@hookform/resolvers/zod';
import { AlertCircle, CheckCircle2, SlidersHorizontal, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';

import { FormField, formControlClass } from '@/shared/components/form/form-primitives';
import { Alert } from '@/shared/ui/alert';
import { Button } from '@/shared/ui/button';

import {
  type ServicePriceRangeFormValues,
  servicePriceRangeSchema,
} from '../schemas/service-price-range.schema';
import { useExaminationServiceStore } from '../store/examination-service.store';
import {
  useExaminationServicePriceRange,
  useUpdateExaminationServicePriceRangeMutation,
} from '../hooks/use-examination-services';

function formatVnd(value: number): string {
  return `${value.toLocaleString('vi-VN')} đ`;
}

/** PROVISIONAL: modal sửa khung giá min–max, dùng API tạm `/price-range`. */
export function ServicePriceRangeModal() {
  const service = useExaminationServiceStore((state) => state.priceRangeService);
  const setPriceRangeService = useExaminationServiceStore((state) => state.setPriceRangeService);
  const updateService = useExaminationServiceStore((state) => state.updateService);

  const rangeQuery = useExaminationServicePriceRange(service?.id ?? null);
  const mutation = useUpdateExaminationServicePriceRangeMutation();

  const [feedback, setFeedback] = useState<{
    serviceId: string;
    success?: string;
    error?: string;
  } | null>(null);

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<ServicePriceRangeFormValues>({
    resolver: zodResolver(servicePriceRangeSchema),
    defaultValues: { minPrice: service?.price ?? 0, maxPrice: service?.price ?? 0 },
  });

  useEffect(() => {
    if (!service) return;
    const range = rangeQuery.data ?? service.priceRange ?? null;
    reset({
      minPrice: range?.minPrice ?? service.price,
      maxPrice: range?.maxPrice ?? service.price,
    });
  }, [service, rangeQuery.data, reset]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setFeedback(null);
        setPriceRangeService(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [setPriceRangeService]);

  if (!service) return null;

  const currentRange = rangeQuery.data ?? service.priceRange ?? null;
  const successMessage = feedback?.serviceId === service.id ? feedback.success : null;
  const errorMessage = feedback?.serviceId === service.id ? feedback.error : null;

  const closeModal = () => {
    setFeedback(null);
    setPriceRangeService(null);
  };

  const onSubmit = async (values: ServicePriceRangeFormValues) => {
    setFeedback({ serviceId: service.id });
    try {
      const saved = await mutation.mutateAsync({
        idOrCode: service.id,
        range: { minPrice: values.minPrice, maxPrice: values.maxPrice },
      });
      updateService(service.id, { priceRange: saved });
      setFeedback({
        serviceId: service.id,
        success: `Đã lưu khung giá ${formatVnd(saved.minPrice)} – ${formatVnd(saved.maxPrice)}.`,
      });
      setTimeout(closeModal, 700);
    } catch (error) {
      setFeedback({
        serviceId: service.id,
        error:
          error instanceof Error ? error.message : 'Không thể cập nhật khung giá dịch vụ khám.',
      });
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="service-price-range-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) closeModal();
      }}
    >
      <div className="w-full max-w-lg overflow-hidden rounded-2xl border border-border bg-white shadow-2xl">
        <header className="flex items-center justify-between border-b border-border bg-canvas px-6 py-4">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
              <SlidersHorizontal className="h-5 w-5" aria-hidden="true" />
            </span>
            <div>
              <span className="rounded bg-sky-100 px-2 py-0.5 font-mono text-[11px] font-bold text-primary">
                {service.code}
              </span>
              <h2 id="service-price-range-title" className="text-base font-bold text-ink">
                Khung giá dịch vụ khám
              </h2>
            </div>
          </div>
          <button
            type="button"
            aria-label="Đóng modal khung giá"
            onClick={closeModal}
            className="rounded-lg p-1.5 text-sub transition-colors hover:bg-white hover:text-ink"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </header>

        <form noValidate onSubmit={handleSubmit(onSubmit)} className="space-y-4 p-6">
          <div className="rounded-xl border border-border bg-canvas p-4 text-xs">
            <p className="text-sm font-bold text-ink">{service.name}</p>
            <p className="mt-1 text-sub">
              Giá hiệu lực hiện tại: <b className="text-emerald-700">{formatVnd(service.price)}</b>
            </p>
            <p className="mt-0.5 text-sub">
              Khung giá quản trị min–max dùng làm giới hạn cho giá khám riêng của từng bác sĩ.
            </p>
            {currentRange ? (
              <p className="mt-1 font-semibold text-primary">
                Khung hiện tại: {formatVnd(currentRange.minPrice)} –{' '}
                {formatVnd(currentRange.maxPrice)}
              </p>
            ) : (
              <p className="mt-1 text-sub">Chưa thiết lập khung giá cho dịch vụ này.</p>
            )}
          </div>

          {rangeQuery.isError && (
            <Alert tone="warning">
              Không tải được khung giá từ máy chủ. Bạn vẫn có thể nhập và lưu khung giá mới.
            </Alert>
          )}

          {successMessage && (
            <div
              role="status"
              className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-800"
            >
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
              <span>{successMessage}</span>
            </div>
          )}

          {errorMessage && (
            <div
              role="alert"
              className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800"
            >
              <AlertCircle className="h-4 w-4 shrink-0 text-red-600" aria-hidden="true" />
              <span>{errorMessage}</span>
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label="Giá tối thiểu (VNĐ)" required error={errors.minPrice?.message}>
              <input
                id="service-price-range-min"
                type="number"
                min="1"
                step="1000"
                className={`${formControlClass} mt-1 font-mono font-bold`}
                placeholder="Nhập giá tối thiểu..."
                {...register('minPrice', { valueAsNumber: true })}
              />
            </FormField>
            <FormField label="Giá tối đa (VNĐ)" required error={errors.maxPrice?.message}>
              <input
                id="service-price-range-max"
                type="number"
                min="1"
                step="1000"
                className={`${formControlClass} mt-1 font-mono font-bold`}
                placeholder="Nhập giá tối đa..."
                {...register('maxPrice', { valueAsNumber: true })}
              />
            </FormField>
          </div>

          <p className="text-[11px] leading-relaxed text-sub">
            Giá tối thiểu và tối đa phải lớn hơn 0, đồng thời giá tối thiểu không được lớn hơn giá
            tối đa. Bác sĩ chỉ được nhập giá khám nằm trong khung này.
          </p>

          <footer className="flex justify-end gap-2 border-t border-border pt-4">
            <Button type="button" variant="secondary" size="sm" onClick={closeModal}>
              Hủy bỏ
            </Button>
            <Button type="submit" size="sm" loading={isSubmitting || mutation.isPending}>
              Lưu khung giá
            </Button>
          </footer>
        </form>
      </div>
    </div>
  );
}

import { zodResolver } from '@hookform/resolvers/zod';
import { AlertCircle, CheckCircle2, History, SlidersHorizontal, X } from 'lucide-react';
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
import type {
  ExaminationPriceRange,
  ExaminationPriceRangeHistoryEntry,
} from '../types/examination-service.types';

function formatVnd(value: number): string {
  return `${value.toLocaleString('vi-VN')} đ`;
}

function formatDate(value: string | null): string {
  return value ? value.slice(0, 10).split('-').reverse().join('/') : '—';
}

const RANGE_STATUS_LABELS: Readonly<Record<string, string>> = {
  ACTIVE: 'Đang hiệu lực',
  SCHEDULED: 'Chờ hiệu lực',
  EXPIRED: 'Hết hiệu lực',
};

function statusLabel(status: string): string {
  return RANGE_STATUS_LABELS[status] ?? status;
}

function historyKey(entry: ExaminationPriceRangeHistoryEntry): string {
  return `${entry.id}-${entry.effectiveFrom}`;
}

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

  const range: ExaminationPriceRange | undefined = rangeQuery.data;

  useEffect(() => {
    if (!service) return;
    reset({
      minPrice: range?.minPrice ?? service.price,
      maxPrice: range?.maxPrice ?? service.price,
      effectiveFrom: range?.hasActiveRange ? (range.effectiveFrom?.slice(0, 10) ?? '') : '',
      effectiveTo: range?.hasActiveRange ? (range.effectiveTo?.slice(0, 10) ?? '') : '',
      reason: '',
    });
  }, [service, range, reset]);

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

  const successMessage = feedback?.serviceId === service.id ? feedback.success : null;
  const errorMessage = feedback?.serviceId === service.id ? feedback.error : null;
  const history = range?.history ?? [];

  const closeModal = () => {
    setFeedback(null);
    setPriceRangeService(null);
  };

  const onSubmit = async (values: ServicePriceRangeFormValues) => {
    setFeedback({ serviceId: service.id });
    try {
      const saved = await mutation.mutateAsync({
        idOrCode: service.id,
        payload: {
          minPrice: values.minPrice,
          maxPrice: values.maxPrice,
          effectiveFrom: values.effectiveFrom || undefined,
          validTo: values.effectiveTo || null,
          reason: values.reason || undefined,
        },
      });
      updateService(service.id, {
        priceRange:
          saved.hasActiveRange && saved.minPrice != null && saved.maxPrice != null
            ? { minPrice: saved.minPrice, maxPrice: saved.maxPrice }
            : null,
      });
      setFeedback({
        serviceId: service.id,
        success: saved.hasActiveRange
          ? `Đã lưu khung giá ${formatVnd(saved.minPrice ?? 0)} – ${formatVnd(saved.maxPrice ?? 0)}.`
          : 'Đã lưu khung giá mới cho dịch vụ.',
      });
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
      <div className="max-h-[92vh] w-full max-w-3xl overflow-y-auto rounded-2xl border border-border bg-white shadow-2xl">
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
              Giá dịch vụ hiện hành: <b className="text-emerald-700">{formatVnd(service.price)}</b>
            </p>
            {range?.hasActiveRange && range.minPrice != null && range.maxPrice != null ? (
              <div className="mt-2 space-y-0.5">
                <p className="font-semibold text-primary">
                  Khung đang hiệu lực: {formatVnd(range.minPrice)} – {formatVnd(range.maxPrice)}
                </p>
                <p className="text-sub">
                  Hiệu lực: {formatDate(range.effectiveFrom)} – {formatDate(range.effectiveTo)}
                </p>
                {range.reason ? <p className="text-sub">Lý do: {range.reason}</p> : null}
              </div>
            ) : (
              <p className="mt-2 font-semibold text-amber-700">
                Chưa có khung giá đang hiệu lực cho dịch vụ này.
              </p>
            )}
          </div>

          {rangeQuery.isError ? (
            <Alert tone="warning">
              Không tải được khung giá và lịch sử từ máy chủ. Bạn vẫn có thể nhập và lưu khung giá
              mới.
            </Alert>
          ) : null}

          {successMessage ? (
            <div
              role="status"
              className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-800"
            >
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
              <span>{successMessage}</span>
            </div>
          ) : null}

          {errorMessage ? (
            <div
              role="alert"
              className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800"
            >
              <AlertCircle className="h-4 w-4 shrink-0 text-red-600" aria-hidden="true" />
              <span>{errorMessage}</span>
            </div>
          ) : null}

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
            <FormField label="Hiệu lực từ" error={errors.effectiveFrom?.message}>
              <input
                id="service-price-range-from"
                type="date"
                className={`${formControlClass} mt-1`}
                {...register('effectiveFrom')}
              />
            </FormField>
            <FormField label="Hiệu lực đến" error={errors.effectiveTo?.message}>
              <input
                id="service-price-range-to"
                type="date"
                className={`${formControlClass} mt-1`}
                {...register('effectiveTo')}
              />
            </FormField>
          </div>

          <FormField label="Lý do thay đổi" error={errors.reason?.message}>
            <input
              id="service-price-range-reason"
              type="text"
              maxLength={500}
              className={`${formControlClass} mt-1`}
              placeholder="Ví dụ: Điều chỉnh khung giá theo quyết định 123/BV-KH"
              {...register('reason')}
            />
          </FormField>

          <p className="text-[11px] leading-relaxed text-sub">
            Khung giá chỉ áp dụng cho dịch vụ khám. Giá mặc định và giá riêng của bác sĩ phải nằm
            trong khung; máy chủ sẽ từ chối nếu còn mức giá nằm ngoài khung mới.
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

        <section
          aria-label="Lịch sử khung giá"
          className="border-t border-border bg-canvas/50 px-6 py-4"
        >
          <h3 className="flex items-center gap-1.5 text-xs font-bold text-ink">
            <History className="h-4 w-4 text-primary" aria-hidden="true" />
            Lịch sử khung giá
          </h3>
          {rangeQuery.isLoading ? (
            <p className="mt-2 text-xs text-sub">Đang tải lịch sử khung giá...</p>
          ) : (
            <div className="mt-2 overflow-x-auto rounded-lg border border-border bg-white">
              <table className="w-full min-w-[600px] text-left text-[11px]">
                <thead className="border-b border-border bg-slate-50 text-[10px] font-bold uppercase text-sub">
                  <tr>
                    <th className="px-3 py-2">Hiệu lực từ</th>
                    <th className="px-3 py-2">Hiệu lực đến</th>
                    <th className="px-3 py-2">Khung giá</th>
                    <th className="px-3 py-2">Trạng thái</th>
                    <th className="px-3 py-2">Lý do</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {history.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-3 py-4 text-center text-sub">
                        Chưa có lịch sử khung giá.
                      </td>
                    </tr>
                  ) : (
                    history.map((entry) => (
                      <tr key={historyKey(entry)}>
                        <td className="px-3 py-2 font-medium text-slate-800">
                          {formatDate(entry.effectiveFrom)}
                        </td>
                        <td className="px-3 py-2 text-sub">{formatDate(entry.effectiveTo)}</td>
                        <td className="px-3 py-2 font-mono font-semibold text-ink">
                          {formatVnd(entry.minPrice)} – {formatVnd(entry.maxPrice)}
                        </td>
                        <td className="px-3 py-2">
                          <span
                            className={
                              entry.status === 'ACTIVE'
                                ? 'font-semibold text-emerald-700'
                                : 'text-sub'
                            }
                          >
                            {statusLabel(entry.status)}
                          </span>
                        </td>
                        <td className="px-3 py-2 text-sub">{entry.reason || '—'}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

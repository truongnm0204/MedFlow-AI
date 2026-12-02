import { zodResolver } from '@hookform/resolvers/zod';
import { Save } from 'lucide-react';
import { useEffect } from 'react';
import { useForm } from 'react-hook-form';

import { FormField, formControlClass } from '@/shared/components/form/form-primitives';
import { Button } from '@/shared/ui/button';

import {
  doctorCapacitySchema,
  type DoctorCapacityFormValues,
} from '../schemas/doctor-capacity.schema';

export interface DoctorCapacityFormProps {
  doctorName: string;
  initialValues?: DoctorCapacityFormValues;
  isSubmitting?: boolean;
  onSubmit: (values: DoctorCapacityFormValues) => void;
  onCancel?: () => void;
}

export function DoctorCapacityForm({
  doctorName,
  initialValues,
  isSubmitting = false,
  onSubmit,
  onCancel,
}: DoctorCapacityFormProps) {
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<DoctorCapacityFormValues>({
    resolver: zodResolver(doctorCapacitySchema),
    defaultValues: initialValues ?? {},
  });

  useEffect(() => {
    reset(initialValues ?? {});
  }, [initialValues, reset]);

  return (
    <form onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-6">
      <div>
        <h2 className="text-sm font-bold text-ink">Giới hạn công suất</h2>
        <p className="mt-0.5 text-xs text-sub">
          Áp dụng cho <span className="font-semibold text-ink">{doctorName}</span>. Giới hạn theo ca
          không được vượt giới hạn theo ngày.
        </p>
      </div>

      <div className="grid gap-5 md:grid-cols-2">
        <FormField
          label="Số bệnh nhân tối đa mỗi ngày"
          required
          topNote="Số nguyên dương"
          hint="Tổng số bệnh nhân bác sĩ được nhận trong một ngày làm việc."
          error={errors.dailyPatientLimit?.message}
        >
          <div className="relative mt-1.5 flex items-center">
            <input
              id="doctor-capacity-daily-limit"
              type="number"
              step={1}
              min={1}
              className={`${formControlClass} !mt-0 pr-20 font-mono font-semibold`}
              aria-invalid={Boolean(errors.dailyPatientLimit)}
              {...register('dailyPatientLimit', { valueAsNumber: true })}
            />
            <span className="pointer-events-none absolute right-3 text-[11px] font-medium text-sub">
              BN/ngày
            </span>
          </div>
        </FormField>

        <FormField
          label="Số bệnh nhân tối đa mỗi ca"
          required
          topNote="Số nguyên dương"
          hint="Tổng số bệnh nhân bác sĩ được nhận trong một ca khám."
          error={errors.shiftPatientLimit?.message}
        >
          <div className="relative mt-1.5 flex items-center">
            <input
              id="doctor-capacity-shift-limit"
              type="number"
              step={1}
              min={1}
              className={`${formControlClass} !mt-0 pr-20 font-mono font-semibold`}
              aria-invalid={Boolean(errors.shiftPatientLimit)}
              {...register('shiftPatientLimit', { valueAsNumber: true })}
            />
            <span className="pointer-events-none absolute right-3 text-[11px] font-medium text-sub">
              BN/ca
            </span>
          </div>
        </FormField>
      </div>

      <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-slate-100 pt-4">
        {onCancel ? (
          <Button type="button" variant="secondary" onClick={onCancel} disabled={isSubmitting}>
            Hủy
          </Button>
        ) : null}
        <Button type="submit" loading={isSubmitting} className="gap-2">
          <Save className="h-4 w-4" aria-hidden="true" />
          Lưu cấu hình
        </Button>
      </div>
    </form>
  );
}

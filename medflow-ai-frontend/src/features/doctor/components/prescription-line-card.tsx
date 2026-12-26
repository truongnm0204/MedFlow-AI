import { Trash2 } from 'lucide-react';

import { Button } from '@/shared/ui/button';
import { Card, CardContent } from '@/shared/ui/card';

import { MedicinePickerCombobox } from './medicine-picker-combobox';
import type { PrescriptionLineFormValues } from '../schemas/create-prescription.schema';
import type { DoctorMedicineItemDto } from '../types/doctor-medicine.types';

export interface PrescriptionLineCardProps {
  line: PrescriptionLineFormValues;
  index: number;
  disabled: boolean;
  canRemove: boolean;
  onChange: (patch: Partial<PrescriptionLineFormValues>) => void;
  onRemove: () => void;
}

/** Một dòng thuốc của đơn nháp; giữ nguyên bộ trường và nhãn màn kê đơn cũ. */
export function PrescriptionLineCard({
  line,
  index,
  disabled,
  canRemove,
  onChange,
  onRemove,
}: PrescriptionLineCardProps) {
  const fieldClass =
    'rounded-lg border border-border px-3 py-2 text-sm font-normal text-ink disabled:opacity-60';

  /** Chọn thuốc từ danh mục DB: lưu ngầm ID + mã + tên hiển thị vào dòng đơn. */
  const handleSelectMedicine = (medicine: DoctorMedicineItemDto) => {
    onChange({
      medicineId: String(medicine.medicineId),
      medicineCode: medicine.medicineCode,
      medicineName: medicine.medicineName,
    });
  };

  const isSelectedFromDb = line.medicineId.trim().length > 0 && Number(line.medicineId) > 0;
  const displayValue = line.medicineName?.trim() || line.medicineCode;

  return (
    <Card>
      <CardContent className="grid gap-3 md:grid-cols-2">
        <div className="md:col-span-2">
          <MedicinePickerCombobox
            id={`medicine-picker-line-${index + 1}`}
            label="Tên thuốc"
            value={displayValue}
            selectedMedicineCode={line.medicineCode}
            selectedMedicineName={line.medicineName}
            isSelectedFromDb={isSelectedFromDb}
            disabled={disabled}
            onTextChange={(text) =>
              onChange({
                medicineId: '',
                medicineCode: text,
                medicineName: '',
              })
            }
            onSelect={handleSelectMedicine}
          />
        </div>
        <label className="flex flex-col gap-1 text-xs font-semibold text-navy">
          Số lượng
          <input
            inputMode="decimal"
            value={line.prescribedQuantity}
            disabled={disabled}
            onChange={(event) => onChange({ prescribedQuantity: event.target.value })}
            className={fieldClass}
          />
        </label>
        <label className="flex flex-col gap-1 text-xs font-semibold text-navy">
          Lịch dùng
          <input
            value={line.doseScheduleText}
            disabled={disabled}
            onChange={(event) => onChange({ doseScheduleText: event.target.value })}
            className={fieldClass}
          />
        </label>
        <label className="flex flex-col gap-1 text-xs font-semibold text-navy md:col-span-2">
          Hướng dẫn
          <input
            value={line.instructions}
            disabled={disabled}
            onChange={(event) => onChange({ instructions: event.target.value })}
            className={fieldClass}
          />
        </label>
        <div className="md:col-span-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={disabled || !canRemove}
            onClick={onRemove}
          >
            <Trash2 className="h-4 w-4" aria-hidden="true" />
            Xóa thuốc
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

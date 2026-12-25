import { CheckCircle2, Search } from 'lucide-react';
import { useState } from 'react';

import { useScrollIntoViewOnOpen } from '@/shared/hooks/use-scroll-into-view-on-open';
import { getErrorMessage } from '@/shared/lib/get-error-message';
import { Spinner } from '@/shared/ui/spinner';

import { useDoctorMedicineSearch } from '../hooks/use-doctor-medicines';
import type { DoctorMedicineItemDto } from '../types/doctor-medicine.types';

export interface MedicinePickerComboboxProps {
  id: string;
  label: string;
  /** Giá trị hiển thị trong ô tìm kiếm (tên thuốc hoặc mã thuốc đang gõ). */
  value: string;
  /** Mã thuốc đã xác nhận từ danh mục DB (khi đã chọn một thuốc hợp lệ). */
  selectedMedicineCode?: string;
  /** Tên thuốc đã xác nhận từ danh mục DB. */
  selectedMedicineName?: string;
  /** Đã chọn đúng thuốc trong DB hay chưa. */
  isSelectedFromDb?: boolean;
  disabled?: boolean;
  placeholder?: string;
  onTextChange: (text: string) => void;
  onSelect: (medicine: DoctorMedicineItemDto) => void;
}

function medicineSubtitle(medicine: DoctorMedicineItemDto): string {
  return [medicine.activeIngredient, medicine.strength, medicine.dosageForm]
    .map((part) => part?.trim() ?? '')
    .filter((part) => part.length > 0)
    .join(' · ');
}

/**
 * Combobox tìm thuốc theo tên/hoạt chất/mã (`GET /doctor/medicines`, debounce 350ms).
 * Chỉ chấp nhận thuốc có trong danh mục DB của bệnh viện.
 */
export function MedicinePickerCombobox({
  id,
  label,
  value,
  selectedMedicineCode,
  selectedMedicineName,
  isSelectedFromDb = false,
  disabled = false,
  placeholder = 'Gõ tên thuốc hoặc hoạt chất để chọn từ danh mục…',
  onTextChange,
  onSelect,
}: MedicinePickerComboboxProps) {
  const [open, setOpen] = useState(false);
  const search = useDoctorMedicineSearch(value, open && !disabled);

  const listId = `${id}-listbox`;
  const hasQuery = search.debouncedQuery.length > 0;
  const options = search.data?.items ?? [];
  const showLoading = search.isLoading || (search.isDebouncing && options.length === 0);
  const listboxOpen = open && !disabled;
  const listboxRef = useScrollIntoViewOnOpen<HTMLUListElement>(listboxOpen, options);

  const handleSelect = (medicine: DoctorMedicineItemDto) => {
    onSelect(medicine);
    setOpen(false);
  };

  return (
    <div className="relative">
      <label htmlFor={id} className="mb-1 block text-xs font-semibold text-navy">
        {label}
      </label>
      <div className="relative">
        <Search
          className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-sub"
          aria-hidden="true"
        />
        <input
          id={id}
          type="text"
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          value={value}
          disabled={disabled}
          placeholder={placeholder}
          autoComplete="off"
          onChange={(event) => {
            onTextChange(event.target.value);
            if (!disabled) setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          onKeyDown={(event) => {
            if (event.key === 'Escape') setOpen(false);
          }}
          className="w-full rounded-lg border border-border bg-white py-2 pr-3 pl-9 text-sm text-ink outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 disabled:opacity-60"
        />
      </div>

      {isSelectedFromDb && (selectedMedicineName || selectedMedicineCode) ? (
        <p className="mt-1 flex items-center gap-1.5 text-[11px] font-medium text-emerald-700">
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>
            Đã chọn từ danh mục: <strong>{selectedMedicineName || selectedMedicineCode}</strong>
          </span>
        </p>
      ) : value.trim().length > 0 && !open ? (
        <p className="mt-1 text-[11px] font-medium text-amber-700">
          Vui lòng chọn một thuốc có sẵn trong danh sách gợi ý của bệnh viện.
        </p>
      ) : null}

      {listboxOpen && (
        <ul
          ref={listboxRef}
          id={listId}
          role="listbox"
          aria-label={`Gợi ý thuốc cho ${label}`}
          className="absolute z-50 mt-1 max-h-60 w-full overflow-y-auto rounded-lg border border-border bg-white py-1 shadow-lg"
        >
          {search.isError ? (
            <li role="alert" className="px-3 py-2 text-xs text-rose-600">
              {getErrorMessage(search.error, 'Không tải được danh mục thuốc từ hệ thống.')}
            </li>
          ) : showLoading ? (
            <li className="flex items-center gap-2 px-3 py-2 text-xs text-sub">
              <Spinner className="h-3.5 w-3.5" />
              Đang tìm thuốc trong danh mục…
            </li>
          ) : options.length === 0 ? (
            <li className="px-3 py-2 text-xs text-sub">
              {hasQuery
                ? 'Không tìm thấy thuốc này trong danh mục bệnh viện.'
                : 'Danh mục thuốc hiện chưa có dữ liệu khả dụng.'}
            </li>
          ) : (
            options.map((medicine) => (
              <li
                key={medicine.medicineId}
                role="option"
                aria-selected={selectedMedicineCode === medicine.medicineCode}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => handleSelect(medicine)}
                className="flex cursor-pointer flex-col gap-0.5 px-3 py-2 text-sm text-ink hover:bg-canvas"
              >
                <span className="min-w-0 truncate font-semibold text-navy">
                  {medicine.medicineName}
                </span>
                <span className="min-w-0 truncate text-xs text-sub">
                  {medicineSubtitle(medicine)}
                </span>
              </li>
            ))
          )}
        </ul>
      )}
    </div>
  );
}

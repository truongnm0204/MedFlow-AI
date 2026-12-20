import { Search } from 'lucide-react';
import { useState } from 'react';

import { useScrollIntoViewOnOpen } from '@/shared/hooks/use-scroll-into-view-on-open';
import { getErrorMessage } from '@/shared/lib/get-error-message';
import { Spinner } from '@/shared/ui/spinner';

import { useDoctorMedicineSearch } from '../hooks/use-doctor-medicines';
import type { DoctorMedicineItemDto } from '../types/doctor-medicine.types';

export interface MedicinePickerComboboxProps {
  id: string;
  label: string;
  /** Giá trị ô nhập — free-solo: gõ tay tên/mã thuốc ngoài danh mục vẫn giữ nguyên. */
  value: string;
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
 * Free-solo: không bắt buộc chọn từ gợi ý. Item trong dropdown dùng
 * `onMouseDown preventDefault` để click chuột đăng ký trước khi blur đóng dropdown.
 */
export function MedicinePickerCombobox({
  id,
  label,
  value,
  disabled = false,
  placeholder = 'Gõ mã, tên thuốc hoặc hoạt chất…',
  onTextChange,
  onSelect,
}: MedicinePickerComboboxProps) {
  const [open, setOpen] = useState(false);
  const search = useDoctorMedicineSearch(value, open && !disabled);

  const listId = `${id}-listbox`;
  const hasQuery = search.debouncedQuery.length > 0;
  const options = search.data?.items ?? [];
  const showLoading =
    hasQuery && (search.isLoading || (search.isDebouncing && options.length === 0));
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
              {getErrorMessage(search.error, 'Không tải được danh mục thuốc — vẫn nhập tay được.')}
            </li>
          ) : showLoading ? (
            <li className="flex items-center gap-2 px-3 py-2 text-xs text-sub">
              <Spinner className="h-3.5 w-3.5" />
              Đang tìm thuốc…
            </li>
          ) : !hasQuery ? (
            <li className="px-3 py-2 text-xs text-sub">
              Gõ tên, hoạt chất hoặc mã thuốc để tìm trong danh mục — vẫn nhập tay được.
            </li>
          ) : options.length === 0 ? (
            <li className="px-3 py-2 text-xs text-sub">
              Không tìm thấy thuốc trong danh mục — vẫn nhập tay được.
            </li>
          ) : (
            options.map((medicine) => (
              <li
                key={medicine.medicineId}
                role="option"
                aria-selected={false}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => handleSelect(medicine)}
                className="flex cursor-pointer flex-col gap-0.5 px-3 py-2 text-sm text-ink hover:bg-canvas"
              >
                <span className="min-w-0 truncate font-semibold text-navy">
                  {medicine.medicineName}
                  <span className="ml-2 font-normal text-sub">{medicine.medicineCode}</span>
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

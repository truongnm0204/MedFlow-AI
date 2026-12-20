import { useEffect, useState } from 'react';

import { keepPreviousData, useQuery } from '@tanstack/react-query';

import { searchDoctorMedicines } from '../api/doctor-medicine.api';

export const MEDICINE_SEARCH_DEBOUNCE_MS = 350;

/**
 * Tìm thuốc cho combobox kê đơn với debounce: truy vấn chỉ chạy sau khi bác sĩ
 * ngừng gõ ~350ms. Ô trống (chưa nhập gì) không gọi API — danh mục chỉ tìm theo `q`.
 */
export function useDoctorMedicineSearch(query: string, enabled = true) {
  const [debouncedQuery, setDebouncedQuery] = useState(query);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedQuery(query), MEDICINE_SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [query]);

  const normalized = debouncedQuery.trim();
  const search = useQuery({
    queryKey: ['doctor', 'medicines', normalized],
    queryFn: () => searchDoctorMedicines({ q: normalized, page: 1, pageSize: 20 }),
    enabled: enabled && normalized.length > 0,
    staleTime: 60_000,
    placeholderData: keepPreviousData,
  });

  return { ...search, debouncedQuery: normalized, isDebouncing: query !== debouncedQuery };
}

import type { ServicePriceSource } from '@/shared/types/service-price.types';

export interface DoctorPricePresentation {
  /** Chuỗi giá hiển thị; không suy diễn khi BE không trả giá. */
  display: string;
  /** Nhãn nguồn giá chỉ xuất hiện khi BE trả `priceSource`. */
  sourceLabel: string | null;
}

export function getPriceSourceLabel(source?: ServicePriceSource | null): string | null {
  if (source === 'DOCTOR_SERVICE') return 'Giá khám theo bác sĩ';
  if (source === 'SERVICE_DEFAULT') return 'Giá niêm yết dịch vụ khám';
  return null;
}

/**
 * Giá đã được BE resolve (giá bác sĩ nếu có, ngược lại giá dịch vụ).
 * Thiếu `price` thì dùng `priceFormatted`; cả hai thiếu → "Chưa cập nhật".
 */
export function resolveDoctorPricePresentation(
  price: number | null | undefined,
  priceFormatted: string | null | undefined,
  priceSource: ServicePriceSource | null | undefined,
): DoctorPricePresentation {
  const display =
    price != null
      ? `${new Intl.NumberFormat('vi-VN').format(price)} VNĐ`
      : priceFormatted?.trim() || 'Chưa cập nhật';
  return { display, sourceLabel: getPriceSourceLabel(priceSource) };
}

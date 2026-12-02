import type { ServicePriceRange } from '@/shared/types/service-price.types';

/** Trả message lỗi client-side nếu giá nằm ngoài khung hoặc không hợp lệ. */
export function validateDoctorServicePrice(
  price: number,
  range: ServicePriceRange | null,
): string | null {
  if (!Number.isFinite(price) || price <= 0) {
    return 'Vui lòng nhập giá khám lớn hơn 0.';
  }
  if (!range) return null;
  if (price < range.minPrice || price > range.maxPrice) {
    return `Giá khám phải nằm trong khung ${range.minPrice.toLocaleString('vi-VN')} – ${range.maxPrice.toLocaleString('vi-VN')} đ.`;
  }
  return null;
}

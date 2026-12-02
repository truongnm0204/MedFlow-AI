/** Nguồn giá BE resolve cho dịch vụ khám: giá riêng bác sĩ hay giá mặc định dịch vụ. */
export type ServicePriceSource = 'SERVICE_DEFAULT' | 'DOCTOR_SERVICE';

/** Khung giá min–max do quản trị cơ sở đặt cho một dịch vụ khám. */
export interface ServicePriceRange {
  minPrice: number;
  maxPrice: number;
}

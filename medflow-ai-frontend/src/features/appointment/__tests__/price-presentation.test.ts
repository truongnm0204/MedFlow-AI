import { describe, expect, it } from 'vitest';

import { getPriceSourceLabel, resolveDoctorPricePresentation } from '../utils/price-presentation';

describe('doctor price presentation', () => {
  it('uses the resolved price and labels doctor-specific pricing', () => {
    expect(resolveDoctorPricePresentation(350000, 'ignored', 'DOCTOR_SERVICE')).toEqual({
      display: '350.000 VNĐ',
      sourceLabel: 'Giá khám theo bác sĩ',
    });
  });

  it('labels service-default pricing without inventing a source when missing', () => {
    expect(resolveDoctorPricePresentation(250000, undefined, 'SERVICE_DEFAULT')).toEqual({
      display: '250.000 VNĐ',
      sourceLabel: 'Giá niêm yết dịch vụ khám',
    });
    expect(resolveDoctorPricePresentation(250000, undefined, null).sourceLabel).toBeNull();
    expect(getPriceSourceLabel(undefined)).toBeNull();
  });

  it('falls back to BE-formatted text, then "Chưa cập nhật" when price is absent', () => {
    expect(resolveDoctorPricePresentation(null, 'Liên hệ', null).display).toBe('Liên hệ');
    expect(resolveDoctorPricePresentation(null, null, null).display).toBe('Chưa cập nhật');
  });
});

import { describe, expect, it } from 'vitest';

import {
  getPatientNavLinks,
  isNavLinkActive,
  PATIENT_NAV_LINKS,
  PUBLIC_NAV_LINKS,
} from '../nav-links';

function activeLabels(pathname: string, links = PATIENT_NAV_LINKS): string[] {
  return links.filter((l) => isNavLinkActive(pathname, l)).map((l) => l.label);
}

describe('isNavLinkActive', () => {
  it.each([
    ['/appointment/doctors/doc-01/booking', ['Bác sĩ']],
    ['/doctors/doc-01', ['Bác sĩ']],
    ['/doctors', ['Bác sĩ']],
    ['/services/srv-th-01', ['Dịch vụ khám']],
    ['/appointment/services/srv-01/booking', ['Dịch vụ khám']],
    ['/booking', ['Đặt lịch khám']],
    ['/appointment/book', ['Đặt lịch khám']],
    ['/', ['Trang chủ']],
    ['/patient', ['Trang chủ']],
    ['/patient/home', ['Trang chủ']],
    ['/doctorsX', []],
    ['/appointments/apt-01', ['Lịch hẹn của tôi']],
    ['/emr/emr-01', ['Hồ sơ bệnh án']],
    ['/nowhere', []],
  ])('pathname %s → active [%s]', (pathname, expected) => {
    expect(activeLabels(pathname)).toEqual(expected);
  });

  it('patient account → đầy đủ link cổng bệnh nhân', () => {
    expect(getPatientNavLinks(false)).toBe(PATIENT_NAV_LINKS);
    expect(getPatientNavLinks(false).map((l) => l.label)).toContain('Lịch hẹn của tôi');
  });

  it('staff account → chỉ giữ link công khai vô hại, bỏ link cần hồ sơ bệnh nhân', () => {
    const labels = getPatientNavLinks(true).map((l) => l.label);
    expect(labels).toEqual(['Trang chủ', 'Bác sĩ', 'Dịch vụ khám']);
    expect(labels).not.toContain('Đặt lịch khám');
    expect(labels).not.toContain('Lịch hẹn của tôi');
    expect(labels).not.toContain('Viện phí');
    expect(labels).not.toContain('Hồ sơ bệnh án');
  });

  it('hash links (Chuyên khoa / Giới thiệu) are never active', () => {
    const hashLinks = PUBLIC_NAV_LINKS.filter((l) => l.to.includes('#'));
    for (const link of hashLinks) {
      expect(isNavLinkActive('/', link)).toBe(false);
      expect(isNavLinkActive('/anything', link)).toBe(false);
    }
  });
});

import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';

import { useAuthStore } from '@/features/auth/store/auth.store';
import { PatientNavbar } from '../patient-navbar';
import type { UserMenuUser } from '../user-menu';

function renderNavbar(user: UserMenuUser) {
  return render(
    <MemoryRouter>
      <PatientNavbar user={user} onLogout={() => {}} />
    </MemoryRouter>,
  );
}

const patientLinks = ['Lịch hẹn của tôi', 'Viện phí', 'Hồ sơ bệnh án', 'Đặt lịch khám'];

describe('PatientNavbar', () => {
  beforeEach(() => {
    // Store chưa đăng nhập để NotificationBell không gọi API; navbar nhận user qua props.
    useAuthStore.setState({
      user: null,
      accessToken: null,
      refreshToken: null,
      isAuthenticated: false,
    });
  });

  it('tài khoản bệnh nhân thuần → hiển thị đầy đủ link cổng bệnh nhân, không có nút màn làm việc', () => {
    renderNavbar({ fullName: 'Bệnh nhân A', roles: ['PATIENT'] });

    for (const label of patientLinks) {
      expect(screen.getByRole('link', { name: label })).toBeDefined();
    }
    expect(screen.queryByRole('link', { name: 'Vào màn làm việc' })).toBeNull();
  });

  it.each([
    ['DOCTOR', '/doctor'],
    ['RECEPTION', '/reception'],
    ['DIAGNOSTIC_STAFF', '/diagnostic/my-room-queue'],
    ['PHARMACY_STAFF', '/pharmacy'],
    ['HOSPITAL_ADMIN', '/hospital-admin'],
    ['SYSTEM_ADMIN', '/system-admin'],
  ])('staff role %s → ẩn link cổng bệnh nhân, nút màn làm việc trỏ %s', (role, href) => {
    renderNavbar({ fullName: 'Nhân viên', roles: [role] });

    for (const label of patientLinks) {
      expect(screen.queryByRole('link', { name: label })).toBeNull();
    }
    expect(screen.getByRole('link', { name: 'Trang chủ' })).toHaveAttribute('href', '/');
    expect(screen.getByRole('link', { name: 'Bác sĩ' })).toHaveAttribute('href', '/doctors');
    expect(screen.getByRole('link', { name: 'Dịch vụ khám' })).toHaveAttribute('href', '/services');
    expect(screen.getByRole('link', { name: 'Vào màn làm việc' })).toHaveAttribute('href', href);
  });

  it('staff + PATIENT → staff ưu tiên, không hiện link cần hồ sơ bệnh nhân', () => {
    renderNavbar({ fullName: 'BS kiêm bệnh nhân', roles: ['DOCTOR', 'PATIENT'] });

    expect(screen.queryByRole('link', { name: 'Lịch hẹn của tôi' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Vào màn làm việc' })).toHaveAttribute(
      'href',
      '/doctor',
    );
  });

  it('menu di động của staff cũng ẩn link cổng bệnh nhân và có nút màn làm việc', () => {
    renderNavbar({ fullName: 'Dược sĩ', roles: ['PHARMACY_STAFF'] });

    fireEvent.click(screen.getByRole('button', { name: 'Mở menu' }));

    const mobileNav = screen.getByRole('navigation', { name: 'Menu di động' });
    expect(mobileNav.textContent).not.toContain('Lịch hẹn của tôi');
    expect(mobileNav.textContent).not.toContain('Viện phí');
    expect(mobileNav.textContent).not.toContain('Hồ sơ bệnh án');
    const workbenchLinks = screen.getAllByRole('link', { name: 'Vào màn làm việc' });
    expect(workbenchLinks).toHaveLength(2);
    expect(workbenchLinks[1]).toHaveAttribute('href', '/pharmacy');
  });
});

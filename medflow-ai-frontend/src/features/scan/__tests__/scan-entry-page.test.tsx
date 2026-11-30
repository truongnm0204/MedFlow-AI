import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';

import { RequireAuth } from '@/app/router/guards';
import { useAuthStore } from '@/features/auth/store/auth.store';
import { resolvePostLoginRedirect } from '@/features/auth/utils/role-landing';

import { ScanEntryPage } from '../pages/scan-entry-page';

const CODE = 'RS-7K2MPQ9XTB';

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location-probe">{location.pathname + location.search}</div>;
}

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route
          path="/s/:code"
          element={
            <RequireAuth>
              <ScanEntryPage />
            </RequireAuth>
          }
        />
        <Route path="/login" element={<LocationProbe />} />
        <Route path="/reception" element={<LocationProbe />} />
      </Routes>
    </MemoryRouter>,
  );
}

function signIn(roles: string[]) {
  useAuthStore.setState({
    user: {
      id: 1,
      email: 'staff@medflow.vn',
      fullName: 'Nhân sự',
      roles,
      patientCode: null,
    },
    accessToken: 'tok',
    refreshToken: 'rtok',
    isAuthenticated: true,
  });
}

describe('ScanEntryPage /s/:code', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('chưa đăng nhập → /login?returnUrl giữ nguyên /s/<CODE>', () => {
    useAuthStore.setState({
      user: null,
      accessToken: null,
      refreshToken: null,
      isAuthenticated: false,
    });

    renderAt(`/s/${CODE}`);

    expect(screen.getByTestId('location-probe')).toHaveTextContent(
      `/login?returnUrl=%2Fs%2F${CODE}`,
    );
  });

  it('lễ tân đã login → chuyển sang /reception?scan=<CODE>', () => {
    signIn(['RECEPTION']);

    renderAt(`/s/${CODE.toLowerCase()}`);

    expect(screen.getByTestId('location-probe')).toHaveTextContent(`/reception?scan=${CODE}`);
  });

  it('người dùng không phải lễ tân → thông báo đưa phiếu cho quầy tiếp đón', () => {
    signIn(['PATIENT']);

    renderAt(`/s/${CODE}`);

    expect(screen.getByText('Phiếu hẹn điện tử')).toBeInTheDocument();
    expect(screen.getByText(/Vui lòng đưa phiếu này cho quầy tiếp đón/i)).toBeInTheDocument();
  });

  it('returnUrl /s/<CODE> được giữ sau đăng nhập cho lễ tân', () => {
    expect(resolvePostLoginRedirect(`/s/${CODE}`, ['RECEPTION'])).toBe(`/s/${CODE}`);
  });
});

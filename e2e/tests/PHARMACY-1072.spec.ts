import { expect, request as playwrightRequest, test, type Page } from '@playwright/test';

import { resetDemoClock, setDemoClock } from '../fixtures/clock';

/**
 * E2E verification for GitHub Issue #1072:
 * Seeded DISPENSED prescriptions (RX-202610-0001..0010) must have MEDICINE visit_charges + PAID
 * allocations from migration 067 and must NOT display "Chưa có giá — báo bộ phận bảng giá"
 * when opened on /pharmacy/dispense-workbench?tab=ALL&order=RX-202610-0001.
 */

const API_URL = (process.env.E2E_API_URL ?? 'http://localhost:5168').replace(/\/+$/, '');
const DEMO_PASSWORD = 'Demo@12345';

interface AuthSession {
  accessToken: string;
  refreshToken: string;
  user: {
    id: number;
    email: string;
    fullName: string | null;
    roles: string[];
    patientCode: string | null;
    staffCode?: string | null;
    permissions?: string[];
  };
}

let pharmacySession: AuthSession;
let clockMovedBySpec = false;

test.describe.configure({ mode: 'serial' });

test.describe('Issue #1072 — Dispensed seed prescription RX-202610-0001 shows PAID instead of UNPRICED', () => {
  test.beforeAll(async () => {
    await setDemoClock('2026-12-01T08:30');
    clockMovedBySpec = true;

    const ctx = await playwrightRequest.newContext({ baseURL: API_URL });
    try {
      const loginResp = await ctx.post('/api/v1/auth/login', {
        data: { email: 'pharmacy_staff01@medflow.test', password: DEMO_PASSWORD },
      });
      expect(loginResp.ok()).toBeTruthy();
      pharmacySession = (await loginResp.json()) as AuthSession;
    } finally {
      await ctx.dispose();
    }
  });

  test.afterAll(async () => {
    if (clockMovedBySpec) {
      await resetDemoClock();
    }
  });

  test('RX-202610-0001 context is PAID and workbench does not show Chưa có giá — báo bộ phận bảng giá', async ({
    page,
  }) => {
    const ctx = await playwrightRequest.newContext({
      baseURL: API_URL,
      extraHTTPHeaders: { Authorization: `Bearer ${pharmacySession.accessToken}` },
    });
    try {
      const apiResp = await ctx.get('/api/v1/pharmacy/dispense-context/RX-202610-0001');
      expect(apiResp.ok()).toBeTruthy();
      const body = (await apiResp.json()) as {
        status: string;
        payment: { status: string; total: number; paid: number; unpaid: number; hasUnpricedCharges: boolean };
        steps: Array<{ code: string; state: string; disabledReasonCode: string | null }>;
      };
      expect(body.status).toBe('DISPENSED');
      expect(body.payment.status).toBe('PAID');
      expect(body.payment.hasUnpricedCharges).toBe(false);
      expect(body.payment.total).toBeGreaterThan(0);
      expect(body.payment.unpaid).toBe(0);
      expect(body.steps.some((s) => s.disabledReasonCode === 'UNPRICED_MEDICINE')).toBe(false);
    } finally {
      await ctx.dispose();
    }

    await useSession(page, pharmacySession, '/pharmacy/dispense-workbench?tab=ALL&order=RX-202610-0001');
    const orderRow = page.getByRole('row', { name: /RX-202610-0001/ });
    await expect(orderRow).toBeVisible();
    await expect(orderRow.getByText('Đã thanh toán đủ')).toBeVisible();
    await expect(page.getByText('Chưa có giá — báo bộ phận bảng giá')).toHaveCount(0);
    await expect(page.locator('table').getByText('Chưa có giá')).toHaveCount(0);
  });
});

async function useSession(page: Page, session: AuthSession, route: string): Promise<void> {
  await page.addInitScript((auth) => {
    localStorage.setItem('medflow.access_token', auth.accessToken);
    localStorage.setItem('medflow.refresh_token', auth.refreshToken);
    localStorage.setItem(
      'medflow.auth',
      JSON.stringify({
        state: {
          accessToken: auth.accessToken,
          refreshToken: auth.refreshToken,
          user: auth.user,
          isAuthenticated: true,
          sessionEpoch: 1,
        },
        version: 0,
      }),
    );
  }, session);
  await page.goto(route);
}

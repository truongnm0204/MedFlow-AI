import { expect, test, type Page } from '@playwright/test';
import type { Pool } from 'pg';

import { setDemoClock } from '../fixtures/clock';
import { closeE2EPool, createE2EPool, markFeePaid } from '../fixtures/db';

/**
 * DEMO-01 — patient books an outpatient appointment online (doctor mode).
 *
 * Selector note: the booking flow has NO data-testid. Every locator below is a verified role/label
 * from `medflow-ai-frontend/src/features/appointment` and is already exercised by the legacy
 * `medflow-ai-frontend/e2e/booking.spec.ts`.
 *
 * Run prerequisites: `medflow_e2e` is built, backend is pointed at it, frontend dev server is up.
 * Playwright does NOT start either server.
 */

const API_URL = (process.env.E2E_API_URL ?? 'http://localhost:5168').replace(/\/+$/, '');
const PATIENT_EMAIL = 'patient01@medflow.test';
const DEMO_PASSWORD = 'Demo@12345';

interface LoginResponse {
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

interface CreateAppointmentResponse {
  appointmentId: string;
  appointmentCode: string;
  queueNumber: string;
  status: string;
}

test.describe.configure({ mode: 'serial' });

test.describe('DEMO-01 — online booking', () => {
  let pool: Pool;

  test.beforeAll(async () => {
    pool = createE2EPool();

    // Demo clock is PENDING merge. When the operator provides E2E_DEMO_CLOCK_ISO the suite fixes
    // hospital time before touching any date-sensitive screen; otherwise real time is used.
    const clockIso = process.env.E2E_DEMO_CLOCK_ISO;
    if (clockIso) {
      await setDemoClock(clockIso);
    }
  });

  test.afterAll(async () => {
    await closeE2EPool(pool);
  });

  test('happy path: hospital → doctor → slot → review → confirmation', async ({ page }) => {
    await loginAsPatient(page);

    await page.goto('/booking');

    // Step 1 — hospital (seed has exactly one: HOS-DEMO-01).
    const hospitalRadio = page.getByRole('radio').first();
    await expect(hospitalRadio).toBeVisible();
    await hospitalRadio.click();

    // Step 2 — booking mode.
    await page.getByRole('button', { name: /Khám theo Bác sĩ/ }).click();
    await expect(page).toHaveURL(/\/doctors\?hospitalId=1/);

    // Doctor directory → slot page.
    const bookNowButton = page.getByRole('button', { name: /Đặt khám ngay/ }).first();
    await expect(bookNowButton).toBeVisible();
    const slotsResponse = page.waitForResponse(
      (res) => res.url().includes('/api/v1/appointments/available-slots') && res.status() === 200,
    );
    await bookNowButton.click();
    await expect(page).toHaveURL(/\/appointment\/doctors\/\d+\/booking/);
    await slotsResponse;

    // Date.
    const dateListbox = page.getByRole('listbox', { name: 'Danh sách ngày khám trong tuần' });
    const availableDates = dateListbox.locator('button[role="option"]:not([disabled])');
    await expect(availableDates.first()).toBeVisible();
    await availableDates.first().click();

    // Patient profile (self, patient01 = Nguyễn Văn An).
    const profileGroup = page.getByRole('radiogroup', { name: 'Hồ sơ người thăm khám' });
    const selfProfile = profileGroup.getByRole('radio', { name: /Nguyễn Văn An/ });
    await expect(selfProfile).toBeVisible();
    await selfProfile.click();
    await expect(selfProfile).toHaveAttribute('aria-checked', 'true');

    // Slot.
    const slotSection = page.locator('section[aria-labelledby="section-slot-heading"]');
    const slots = slotSection.locator('button:not([disabled])');
    await expect(slots.first()).toBeVisible();
    await slots.first().click();
    await expect(slots.first()).toHaveAttribute('aria-pressed', 'true');

    // Reason (required, min 3 chars).
    await page
      .getByRole('textbox', { name: 'Lý do khám / Triệu chứng ban đầu' })
      .fill('Đau thượng vị và đầy hơi sau ăn kéo dài 3 ngày');

    const previewResponse = page.waitForResponse(
      (res) => res.url().includes('/api/v1/appointments/review-preview') && res.status() === 200,
    );
    await page.getByRole('button', { name: /Tiếp tục: Soát xét Đặt lịch/ }).click();
    await expect(page).toHaveURL(/\/appointment\/review\?.*mode=doctor.*slotId=\d+/);
    await previewResponse;

    const confirmButton = page.getByRole('button', {
      name: /Xác nhận Đặt khám & Cấp Số Thứ Tự/,
    });
    await expect(confirmButton).toBeEnabled();

    const createResponse = page.waitForResponse(
      (res) =>
        res.url().endsWith('/api/v1/appointments') &&
        res.request().method() === 'POST' &&
        res.status() === 201,
    );
    await confirmButton.click();
    const created = (await (await createResponse).json()) as CreateAppointmentResponse;

    expect(created.appointmentCode).toMatch(/^APT-\d{6}-\d{4}$/);
    expect(Number(created.queueNumber)).toBeGreaterThan(0);

    await expect(page).toHaveURL(
      new RegExp(`/appointment/confirmation/${created.appointmentId}$`),
    );
    const hero = page.getByRole('region', { name: 'Thông báo đặt lịch thành công' });
    await expect(hero).toContainText(created.appointmentCode);
    const queueCard = page.getByRole('region', { name: 'Số thứ tự giữ trước' });
    await expect(queueCard).toContainText(/STT:\s*\d+/);
  });

  /**
   * EDGE — duplicate same-day booking.
   *
   * Backend rule: `AppointmentBookingRules.BookingActiveAppointmentExistsMessage` (409) and the FE
   * pre-check via `activeBookedDates`. Not automated yet because it needs deterministic leftover
   * slot capacity after the happy path and a fixed clock. Selectors for the error banner exist
   * (`#booking-conflict-alert`, `role="alert"`), but the second-booking setup is not stable.
   */
  test.fixme('edge: a second active appointment on the same day is blocked', async ({ page }) => {
    await loginAsPatient(page);
    await page.goto('/booking');
    await page.getByRole('radio').first().click();
    await page.getByRole('button', { name: /Khám theo Bác sĩ/ }).click();
    await page.getByRole('button', { name: /Đặt khám ngay/ }).first().click();

    const dateListbox = page.getByRole('listbox', { name: 'Danh sách ngày khám trong tuần' });
    await dateListbox.locator('button[role="option"]:not([disabled])').first().click();

    await expect(page.locator('#booking-conflict-alert')).toBeVisible();
    await expect(page.locator('#booking-conflict-alert')).toContainText(
      'Bệnh nhân đã có lịch khám đang hoạt động trong ngày này',
    );
  });

  /**
   * SCAFFOLD — how later scenarios skip the payment UI.
   *
   * DEMO-02+ need a visit whose examination/CLS fees are settled. Payments in this suite are DB
   * writes (`markFeePaid`), never SePay/VietQR. This test is intentionally skipped: it documents
   * the helper contract on a real visit row without pretending to test a screen.
   */
  test.skip('scaffold: settle an existing visit via markFeePaid()', async () => {
    const latestVisit = await pool.query<{ visit_code: string }>(
      `SELECT v.visit_code
         FROM visits v
         JOIN patients p ON p.id = v.patient_id
        WHERE p.patient_code = 'PAT-0001'
        ORDER BY v.id DESC
        LIMIT 1`,
    );

    if (latestVisit.rowCount === 0) {
      test.skip(true, 'No visit for PAT-0001 in medflow_e2e.');
    }

    const result = await markFeePaid(pool, { visitCode: latestVisit.rows[0].visit_code });
    expect(result.visitId).toBeGreaterThan(0);
    expect(result.amount).toBeGreaterThanOrEqual(0);
    expect(Array.isArray(result.chargeIds)).toBe(true);
  });
});

/**
 * Logs in through the API and seeds the same localStorage shape Zustand persist expects
 * (`medflow.auth`) plus the raw token keys read by the axios interceptor.
 */
async function loginAsPatient(page: Page): Promise<void> {
  const response = await page.request.post(`${API_URL}/api/v1/auth/login`, {
    data: { email: PATIENT_EMAIL, password: DEMO_PASSWORD },
  });

  if (!response.ok()) {
    throw new Error(`Login failed (${response.status()}): ${await response.text()}`);
  }

  const tokens = (await response.json()) as LoginResponse;

  await page.addInitScript(
    ({ accessToken, refreshToken, user }) => {
      localStorage.setItem('medflow.access_token', accessToken);
      localStorage.setItem('medflow.refresh_token', refreshToken);
      localStorage.setItem(
        'medflow.auth',
        JSON.stringify({
          state: { user, accessToken, refreshToken, sessionEpoch: 0 },
          version: 0,
        }),
      );
    },
    {
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      user: tokens.user,
    },
  );

  await page.goto('/patient/home');
}

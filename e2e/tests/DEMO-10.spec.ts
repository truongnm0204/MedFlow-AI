import {
  expect,
  request as playwrightRequest,
  test,
  type APIRequestContext,
  type Browser,
  type BrowserContext,
  type Page,
} from '@playwright/test';
import type { Pool } from 'pg';

import { setDemoClock } from '../fixtures/clock';
import { closeE2EPool, createE2EPool } from '../fixtures/db';

/**
 * DEMO-10 — QR scan (L9).
 *
 * A USB scanner types the printed link (`https://<host>/s/<CODE>`) plus Enter into the shared
 * "Quét mã" input (`ScanCodeInput`). The FE extracts only the code (never navigates by URL) and
 * resolves it through the product endpoints, so the spec drives the real scan box:
 *
 *   staff  GET /api/v1/scan/resolve?code=...        → ScanResultModal
 *   PATIENT GET /api/v1/patient/scan/{code}         → `/s/:code` mobile slip card
 *
 * Contract: `docs/decisions/0068-scan-codes-qr-resolve.md`. AP codes are issued by the appointment
 * detail read, VS by the journey slip, RS by the return-schedule ticket; DO has no issuer endpoint
 * yet (the diagnostic-order slip issues a VS code), so this spec seeds one DO- row for real,
 * test-created visit data.
 *
 * Webcam scanning is out of scope.
 */

const API_URL = (process.env.E2E_API_URL ?? 'http://localhost:5168').replace(/\/+$/, '');
const DEMO_PASSWORD = 'Demo@12345';
const DEMO_CLOCK = '2026-12-01T08:30';
const BOOKING_REASON = 'E2E DEMO-10 — kiểm định quét QR phiếu';
const PATIENT01 = { email: 'patient01@medflow.test', patientId: '1', patientCode: 'PAT-0001', name: 'Nguyễn Văn An' };
const PATIENT02_EMAIL = 'patient02@medflow.test';
const RECEPTION_EMAIL = 'reception01@medflow.test';
const DIAGNOSTIC_EMAIL = 'diagnostic_staff01@medflow.test';
const SCAN_ALPHABET = '23456789BCFGHJKMNPQRSTVXZ';

interface SessionUser {
  id: number;
  email: string;
  fullName: string | null;
  roles: string[];
  patientCode: string | null;
  staffCode?: string | null;
  permissions?: string[];
}

interface LoginResponse {
  accessToken: string;
  refreshToken: string;
  user: SessionUser;
}

interface AvailableSlotsResponse {
  dates: Array<{ dateIso: string; status: string; remainingSlots: number }>;
  morningSlots: Array<{ id: string; timeRange: string; status: string; remainingSlots: number }>;
  afternoonSlots: Array<{ id: string; timeRange: string; status: string; remainingSlots: number }>;
}

interface CheckInResponse {
  visitId: number;
  visitCode: string;
  patientCode: string;
  ticketNo: string;
  arrivalClass: string;
}

interface JourneySlipResponse {
  visitId: number;
  visitCode: string;
  scanCode: string;
  scanUrl: string;
}

interface ReturnScheduleResponse {
  id: number;
  scheduleCode: string;
  status: string;
  expectedResultAt: string;
  scheduledReturnAt: string;
}

interface ReturnScheduleTicketResponse {
  scheduleCode: string;
  scanCode: string;
  scanUrl: string;
}

interface ScanResolveResponse {
  type: string;
  code: string;
  state: string;
  stateMessage: string | null;
  target: {
    patientCode: string | null;
    patientName: string | null;
    appointmentCode: string | null;
    visitCode: string | null;
    scheduleCode: string | null;
    orderCode: string | null;
    serviceName: string | null;
    presenceState: string | null;
  } | null;
  allowedActions: string[];
}

const sessions = {} as {
  patient01: LoginResponse;
  patient02: LoginResponse;
  reception: LoginResponse;
  diagnostic: LoginResponse;
};

let pool: Pool;
let api: APIRequestContext;
let appointmentId = '';
let appointmentCode = '';
let appointmentApiCode = '';
let visitId = 0;
let visitCode = '';
let visitScanCode = '';
let scheduleCode = '';
let scheduleScanCode = '';
let diagnosticOrderCode = '';
let diagnosticOrderScanCode = '';
let diagnosticServiceName = '';
let demoToday = '';
/** Migration 051 stores only the CCCD tail; capture/restore the seed value around the run. */
let originalPatientLast4: string | null = null;

test.describe.configure({ mode: 'serial' });

test.describe('DEMO-10 — QR scan', () => {
  test.beforeAll(async () => {
    pool = createE2EPool();
    // Manual context: the `request` fixture must not be reused across test boundaries.
    api = await playwrightRequest.newContext();
    await deletePreviousDemo10Rows(pool);

    const clock = await setDemoClock(DEMO_CLOCK, api);
    expect(clock.status).toBe(200);

    sessions.patient01 = await login(api, PATIENT01.email);
    sessions.patient02 = await login(api, PATIENT02_EMAIL);
    sessions.reception = await login(api, RECEPTION_EMAIL);
    sessions.diagnostic = await login(api, DIAGNOSTIC_EMAIL);

    // Migration 051 masks CCCD from patients.identification_last4 only (never inferred from the
    // legacy hash). Seed the tail so the check-in dialog has a masked card to show, mirroring a
    // patient whose CCCD was captured at intake.
    const last4 = await pool.query<{ last4: string | null }>(
      `SELECT btrim(identification_last4) AS last4 FROM patients WHERE patient_code = $1`,
      [PATIENT01.patientCode],
    );
    originalPatientLast4 = last4.rows[0]?.last4 ?? null;
    await pool.query(`UPDATE patients SET identification_last4 = '5678' WHERE patient_code = $1`, [
      PATIENT01.patientCode,
    ]);

    demoToday = DEMO_CLOCK.slice(0, 10);

    const slots = await fetchSlots(api, sessions.patient01, demoToday);
    const bookable = [...slots.morningSlots, ...slots.afternoonSlots].filter(
      (slot) => slot.status !== 'FULL' && slot.remainingSlots > 0,
    );
    const slot = bookable.find((candidate) => candidate.timeRange.startsWith('11:00')) ?? bookable[0];
    if (!slot) throw new Error(`No bookable slot on ${demoToday}.`);

    const booking = await api.post(`${API_URL}/api/v1/appointments`, {
      headers: { Authorization: `Bearer ${sessions.patient01.accessToken}` },
      data: {
        mode: 'DOCTOR',
        patientId: PATIENT01.patientId,
        doctorId: '1',
        serviceId: '1',
        dateIso: demoToday,
        slotOrShiftId: slot.id,
        symptomNote: BOOKING_REASON,
      },
    });
    if (booking.status() !== 201) {
      throw new Error(`DEMO-10 booking failed (${booking.status()}): ${await booking.text()}`);
    }
    const booked = (await booking.json()) as { appointmentId: string; appointmentCode: string };
    appointmentId = booked.appointmentId;
    appointmentCode = booked.appointmentCode;

    const detail = await api.get(`${API_URL}/api/v1/appointments/${appointmentId}`, {
      headers: { Authorization: `Bearer ${sessions.patient01.accessToken}` },
    });
    if (!detail.ok()) {
      throw new Error(`appointment detail failed (${detail.status()}): ${await detail.text()}`);
    }
    const detailBody = (await detail.json()) as { scanCode?: string | null; scanUrl?: string | null };
    if (!detailBody.scanCode) {
      throw new Error('Appointment detail did not issue an AP- scan code.');
    }
    appointmentApiCode = detailBody.scanCode;
    expect(appointmentApiCode).toMatch(/^AP-[23456789BCFGHJKMNPQRSTVXZ]{10}$/);
  });

  test.afterAll(async () => {
    try {
      await deletePreviousDemo10Rows(pool);
      await pool.query(`UPDATE patients SET identification_last4 = $1 WHERE patient_code = $2`, [
        originalPatientLast4,
        PATIENT01.patientCode,
      ]);
    } catch (error) {
      console.warn('[DEMO-10] cleanup skipped:', (error as Error).message);
    }
    await closeE2EPool(pool);
    await api.dispose();
  });

  test('happy: scan AP- link opens the appointment card', async ({ browser }) => {
    const { context, page } = await newSessionPage(browser, sessions.reception);
    try {
      await page.goto('/reception');
      await expect(page.getByText('Tổng quan quầy tiếp đón').first()).toBeVisible();

      const resolve = page.waitForResponse(
        (res) => res.url().includes('/api/v1/scan/resolve') && res.status() === 200,
      );
      await scan(page, `https://localhost:5173/s/${appointmentApiCode}`);
      const resolved = (await (await resolve).json()) as ScanResolveResponse;

      expect(resolved.type).toBe('APPOINTMENT');
      expect(resolved.state).toBe('ACTIVE');
      expect(resolved.target?.patientCode).toBe(PATIENT01.patientCode);
      expect(resolved.target?.appointmentCode).toBe(appointmentCode);
      expect(resolved.allowedActions).toContain('CHECKIN');

      const modal = page.locator('[role="dialog"]').filter({ hasText: 'Kết quả quét mã' });
      await expect(modal).toBeVisible();
      await expect(modal).toContainText(appointmentApiCode);
      await expect(modal.getByText('Phiếu hẹn khám', { exact: true })).toBeVisible();
      await expect(modal.getByText('Còn hiệu lực', { exact: true })).toBeVisible();
      await expect(modal).toContainText(appointmentCode);
      await expect(modal).toContainText(PATIENT01.name);
      await expect(modal.getByRole('button', { name: 'Check-in bệnh nhân' })).toBeVisible();
    } finally {
      await context.close();
    }
  });

  test('regression: reception opens check-in from the scanned AP card (reception detail endpoint)', async ({
    browser,
  }) => {
    // Regression for a fixed backend gap: reception used to 403 here because appointment detail was
    // only served by the PATIENT-only AppointmentsController. The FE now calls the staff endpoint
    // GET /api/v1/reception/appointments/{idOrCode}; the check-in dialog opens with the CCCD already
    // masked by the backend (reception cross-checks the physical card, never plaintext).

    // Migration 052: the dialog's button is disabled until 120 minutes before the slot. The
    // booking targets 11:00 at clock 08:30, so pin the clock 60 minutes before that slot
    // (later tests create a 10:30 return schedule, which must stay in the future).
    const slotClock = await pool.query<{ local_time: string }>(
      `SELECT to_char(s.starts_at - interval '60 minutes', 'HH24:MI') AS local_time
         FROM appointments a
         JOIN examination_slots s ON s.id = a.slot_id
        WHERE a.id = $1`,
      [Number(appointmentId)],
    );
    expect(slotClock.rowCount).toBe(1);
    await setDemoClock(`${demoToday}T${slotClock.rows[0].local_time}`, api);

    const { context, page } = await newSessionPage(browser, sessions.reception);
    try {
      await page.goto('/reception');
      const resolve = page.waitForResponse(
        (res) => res.url().includes('/api/v1/scan/resolve') && res.status() === 200,
      );
      await scan(page, `https://localhost:5173/s/${appointmentApiCode}`);
      await resolve;

      const modal = page.locator('[role="dialog"]').filter({ hasText: 'Kết quả quét mã' });
      await expect(modal).toBeVisible();

      const detail = page.waitForResponse(
        (res) =>
          res.url().includes(`/api/v1/reception/appointments/${appointmentId}`) &&
          res.request().method() === 'GET',
      );
      await modal.getByRole('button', { name: 'Check-in bệnh nhân' }).click();

      // Now 200 + the CheckInModal opens (previously 403 on the patient-only endpoint).
      const detailResponse = await detail;
      expect(detailResponse.status()).toBe(200);
      const dialog = page.getByRole('dialog', { name: 'Xác Nhận Check-in Lịch Hẹn Khám' });
      await expect(dialog).toBeVisible();
      // Post-051 the backend returns only "********"+last4 (never the full plaintext number).
      // Responsive copies duplicate the value, so assert at least one is visible.
      await expect(dialog.getByText('********5678').first()).toBeVisible();
      await expect(dialog).not.toContainText(/CCCD \/ VNeID:\s*\d{9,12}/);
    } finally {
      await context.close();
    }
  });

  test('happy: scan VS- opens the visit and RS- opens the result slip', async ({ browser, request }) => {
    // The scan→check-in UI path is blocked by the BUG above; create the visit through the real
    // reception check-in endpoint so VS/RS/DO cover real visit data.
    const checkIn = await ensureVisit();
    visitId = checkIn.visitId;
    visitCode = checkIn.visitCode;

    // VS is issued by the journey slip of the checked-in visit.
    const slip = await request.get(`${API_URL}/api/v1/visits/${visitCode}/journey-slip`, {
      headers: { Authorization: `Bearer ${sessions.reception.accessToken}` },
    });
    if (!slip.ok()) {
      throw new Error(`journey-slip failed (${slip.status()}): ${await slip.text()}`);
    }
    const slipBody = (await slip.json()) as JourneySlipResponse;
    visitScanCode = slipBody.scanCode;
    expect(visitScanCode).toMatch(/^VS-[23456789BCFGHJKMNPQRSTVXZ]{10}$/);

    const reception = await newSessionPage(browser, sessions.reception);
    try {
      await reception.page.goto('/reception');
      await scan(reception.page, `https://localhost:5173/s/${visitScanCode}`);
      const vsModal = reception.page.locator('[role="dialog"]').filter({ hasText: 'Kết quả quét mã' });
      await expect(vsModal).toBeVisible();
      await expect(vsModal.getByText('Phiếu lượt khám', { exact: true })).toBeVisible();
      await expect(vsModal.getByText('Còn hiệu lực', { exact: true })).toBeVisible();
      await expect(vsModal).toContainText(visitCode);
      await expect(vsModal).toContainText('Đang có mặt tại cơ sở');
      await closeResultModal(reception.page);

      // RS is issued by the return-schedule ticket (diagnostic staff owns ticket creation).
      const scheduleResponse = await request.post(`${API_URL}/api/v1/visit-return-schedules`, {
        headers: { Authorization: `Bearer ${sessions.diagnostic.accessToken}` },
        data: {
          visitId: String(visitId),
          expectedResultAt: `${demoToday}T10:00:00`,
          scheduledReturnAt: `${demoToday}T10:30:00`,
          instructions: 'E2E DEMO-10 — nhịn ăn trước khi lấy máu',
          note: 'E2E DEMO-10',
        },
      });
      if (scheduleResponse.status() !== 201) {
        throw new Error(
          `return schedule create failed (${scheduleResponse.status()}): ${await scheduleResponse.text()}`,
        );
      }
      const schedule = (await scheduleResponse.json()) as ReturnScheduleResponse;
      scheduleCode = schedule.scheduleCode;

      const ticket = await request.get(
        `${API_URL}/api/v1/visit-return-schedules/${scheduleCode}/ticket`,
        { headers: { Authorization: `Bearer ${sessions.diagnostic.accessToken}` } },
      );
      if (!ticket.ok()) {
        throw new Error(`return schedule ticket failed (${ticket.status()}): ${await ticket.text()}`);
      }
      const ticketBody = (await ticket.json()) as ReturnScheduleTicketResponse;
      scheduleScanCode = ticketBody.scanCode;
      expect(scheduleScanCode).toMatch(/^RS-[23456789BCFGHJKMNPQRSTVXZ]{10}$/);

      await scan(reception.page, `https://localhost:5173/s/${scheduleScanCode}`);
      const rsModal = reception.page.locator('[role="dialog"]').filter({ hasText: 'Kết quả quét mã' });
      await expect(rsModal).toBeVisible();
      await expect(
        rsModal.getByText('Phiếu hẹn trả kết quả cận lâm sàng', { exact: true }),
      ).toBeVisible();
      await expect(rsModal.getByText('Còn hiệu lực', { exact: true })).toBeVisible();
      await expect(rsModal).toContainText(scheduleCode);
      await expect(rsModal).toContainText(visitCode);
      await expect(rsModal.getByRole('button', { name: 'Bệnh nhân đã đến' })).toBeVisible();
    } finally {
      await reception.context.close();
    }
  });

  test('happy: DIAGNOSTIC_STAFF scans DO- and opens the correct CLS order', async ({ browser, request }) => {
    // No issuer endpoint exists for DO- yet (the multi-order slip prints VS- by design), so seed a
    // real diagnostic order for the test-created visit plus its scan_codes row.
    diagnosticOrderCode = `DIA-E2E-D10-${Date.now().toString().slice(-6)}`;
    const service = await pool.query<{ id: string; name: string }>(
      `SELECT id, name FROM services WHERE service_code = 'DIA-CBC' ORDER BY id LIMIT 1`,
    );
    if (service.rowCount !== 1) throw new Error('Seeded DIA-CBC service not found.');
    const serviceId = Number(service.rows[0].id);
    diagnosticServiceName = service.rows[0].name;

    const order = await pool.query<{ id: string }>(
      `INSERT INTO diagnostic_orders
         (order_code, visit_id, ordering_doctor_id, service_id, instruction, required_for_conclusion, priority, status, ordered_at)
       VALUES ($1, $2, 1, $3, 'E2E DEMO-10', TRUE, 'NORMAL', 'ORDERED', $4::timestamp)
       RETURNING id`,
      [diagnosticOrderCode, visitId, serviceId, `${demoToday} 08:35:00`],
    );
    const orderId = Number(order.rows[0].id);

    diagnosticOrderScanCode = `DO-${randomScanSuffix()}`;
    await pool.query(
      `INSERT INTO scan_codes (code, target_type, target_id, hospital_id, created_at)
       VALUES ($1, 'DIAGNOSTIC_ORDER', $2, 1, $3::timestamp)`,
      [diagnosticOrderScanCode, orderId, `${demoToday} 08:35:00`],
    );

    const diagnostic = await newSessionPage(browser, sessions.diagnostic);
    try {
      await diagnostic.page.goto('/diagnostic');
      const resolve = diagnostic.page.waitForResponse(
        (res) => res.url().includes('/api/v1/scan/resolve') && res.status() === 200,
      );
      await scan(diagnostic.page, `https://localhost:5173/s/${diagnosticOrderScanCode}`);
      const resolved = (await (await resolve).json()) as ScanResolveResponse;
      expect(resolved.type).toBe('DIAGNOSTIC_ORDER');
      expect(resolved.state).toBe('ACTIVE');
      expect(resolved.target?.orderCode).toBe(diagnosticOrderCode);
      expect(resolved.target?.visitCode).toBe(visitCode);

      const modal = diagnostic.page.locator('[role="dialog"]').filter({ hasText: 'Kết quả quét mã' });
      await expect(modal).toBeVisible();
      await expect(
        modal.getByText('Phiếu chỉ định cận lâm sàng', { exact: true }),
      ).toBeVisible();
      await expect(modal.getByText('Còn hiệu lực', { exact: true })).toBeVisible();
      await expect(modal).toContainText(diagnosticOrderCode);
      await expect(modal).toContainText(diagnosticServiceName);
      await expect(modal).toContainText(visitCode);
    } finally {
      await diagnostic.context.close();
    }
  });

  test('edge: invalid, nonexistent, processed and expired codes show clear messages', async ({ browser }) => {
    const reception = await newSessionPage(browser, sessions.reception);
    try {
      await reception.page.goto('/reception');
      let resolveCalls = 0;
      reception.page.on('request', (request) => {
        if (request.url().includes('/api/v1/scan/resolve')) resolveCalls += 1;
      });

      // Invalid format: FE regex rejects before any API call.
      await scan(reception.page, 'khong-phai-ma-phieu');
      await expect(
        reception.page.getByText('Mã không hợp lệ. Hãy tắt bộ gõ tiếng Việt rồi quét lại'),
      ).toBeVisible();
      await reception.page.waitForTimeout(500);
      expect(resolveCalls).toBe(0);

      // Valid format, no such code → 404 with the shared backend message.
      const notFound = reception.page.waitForResponse(
        (res) => res.url().includes('/api/v1/scan/resolve') && res.status() === 404,
      );
      await scan(reception.page, 'AP-2222222222');
      await notFound;
      await expect(
        reception.page.getByText(
          'Không tìm thấy mã quét hoặc mã không thuộc cơ sở y tế của bạn.',
        ),
      ).toBeVisible();

      // Already-processed appointment: state is still 200 with the check-in message.
      const processed = reception.page.waitForResponse(
        (res) => res.url().includes('/api/v1/scan/resolve') && res.status() === 200,
      );
      await scan(reception.page, appointmentApiCode);
      const processedBody = (await (await processed).json()) as ScanResolveResponse;
      expect(processedBody.state).toBe('PROCESSED');
      expect(processedBody.stateMessage).toBe(
        'Lịch hẹn đã được xử lý (đã check-in, đã hoàn tất hoặc đã hủy).',
      );
      const processedModal = reception.page
        .locator('[role="dialog"]')
        .filter({ hasText: 'Kết quả quét mã' });
      await expect(processedModal).toBeVisible();
      await expect(processedModal.getByText('Đã xử lý', { exact: true })).toBeVisible();
      await expect(processedModal).toContainText(
        'Lịch hẹn đã được xử lý (đã check-in, đã hoàn tất hoặc đã hủy).',
      );
      await expect(processedModal.getByRole('button', { name: 'Check-in bệnh nhân' })).toHaveCount(0);
      await closeResultModal(reception.page);

      // Expired return schedule (rs status INCOMPLETE) → EXPIRED, no target actions.
      await pool.query(
        `UPDATE visit_return_schedules
            SET status = 'INCOMPLETE', incomplete_at = $2::timestamp, last_status_changed_at = $2::timestamp
          WHERE schedule_code = $1`,
        [scheduleCode, `${demoToday} 09:00:00`],
      );
      const expired = reception.page.waitForResponse(
        (res) => res.url().includes('/api/v1/scan/resolve') && res.status() === 200,
      );
      await scan(reception.page, scheduleScanCode);
      const expiredBody = (await (await expired).json()) as ScanResolveResponse;
      expect(expiredBody.state).toBe('EXPIRED');
      expect(expiredBody.stateMessage).toBe(
        'Phiếu hẹn đã hết hiệu lực vì lượt khám quá hạn chưa hoàn tất.',
      );
      const expiredModal = reception.page
        .locator('[role="dialog"]')
        .filter({ hasText: 'Kết quả quét mã' });
      await expect(expiredModal.getByText('Hết hiệu lực', { exact: true })).toBeVisible();
      await expect(expiredModal).toContainText(
        'Phiếu hẹn đã hết hiệu lực vì lượt khám quá hạn chưa hoàn tất.',
      );
    } finally {
      await reception.context.close();
    }
  });

  test('patient /s/:code — login return, owner slip card, other patient 404', async ({ browser }) => {
    // Not logged in → /login?returnUrl, then back to the slip after patient login.
    const anonymous = await browser.newContext();
    const page = await anonymous.newPage();
    try {
      await page.goto(`/s/${visitScanCode}`);
      await expect(page).toHaveURL(/\/login\?returnUrl=/);
      await expect(page.getByRole('heading', { name: 'Đăng nhập' })).toBeVisible();

      await page.getByLabel('Email', { exact: true }).fill(PATIENT01.email);
      // PasswordInput also exposes an aria-label "Hiện mật khẩu" toggle.
      await page.locator('input[type="password"]').fill(DEMO_PASSWORD);
      await page.getByRole('button', { name: /Đăng nhập/ }).click();

      await expect(page).toHaveURL(new RegExp(`/s/${visitScanCode}$`));
      await expect(page.getByText('Phiếu lượt khám', { exact: true })).toBeVisible();
      await expect(page.getByText(PATIENT01.name)).toBeVisible();
      await expect(page.getByText(visitCode)).toBeVisible();
      await expect(page.getByText('Còn hiệu lực', { exact: true })).toBeVisible();
    } finally {
      await anonymous.close();
    }

    // A different patient must not learn that the slip exists.
    const other = await newSessionPage(browser, sessions.patient02);
    try {
      await other.page.goto(`/s/${visitScanCode}`);
      await expect(
        other.page.getByText('Không tìm thấy phiếu hoặc phiếu không thuộc hồ sơ của bạn.'),
      ).toBeVisible();
      await expect(other.page.getByText('Phiếu lượt khám', { exact: true })).toHaveCount(0);
    } finally {
      await other.context.close();
    }
  });

  test('edge: RECEPTION opening /s/:code is redirected to /reception and its scan panel', async ({
    browser,
  }) => {
    const reception = await newSessionPage(browser, sessions.reception);
    try {
      const resolve = reception.page.waitForResponse(
        (res) => res.url().includes('/api/v1/scan/resolve') && res.status() === 200,
      );
      await reception.page.goto(`/s/${visitScanCode}`);
      await expect(reception.page).toHaveURL(/\/reception(\?|$)/);
      await resolve;

      const modal = reception.page.locator('[role="dialog"]').filter({ hasText: 'Kết quả quét mã' });
      await expect(modal).toBeVisible();
      await expect(modal).toContainText(visitScanCode);
      await expect(modal.getByText('Phiếu lượt khám', { exact: true })).toBeVisible();
    } finally {
      await reception.context.close();
    }
  });
});

async function login(api: APIRequestContext, email: string): Promise<LoginResponse> {
  const response = await api.post(`${API_URL}/api/v1/auth/login`, {
    data: { email, password: DEMO_PASSWORD },
  });
  if (!response.ok()) {
    throw new Error(`Login failed for ${email} (${response.status()}): ${await response.text()}`);
  }
  return (await response.json()) as LoginResponse;
}

async function newSessionPage(
  browser: Browser,
  session: LoginResponse,
): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext();
  await context.addInitScript(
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
    session,
  );
  const page = await context.newPage();
  return { context, page };
}

async function scan(page: Page, raw: string): Promise<void> {
  const input = page.getByLabel('Quét mã');
  await expect(input).toBeVisible();
  await input.fill(raw);
  await input.press('Enter');
}

/**
 * Creates the visit through the real reception check-in endpoint (the scan-modal shortcut is
 * broken by the PATIENT-only appointment-detail endpoint — see the BUG test).
 */
async function ensureVisit(): Promise<CheckInResponse> {
  if (visitId) {
    return { visitId, visitCode } as CheckInResponse;
  }

  const response = await api.post(
    `${API_URL}/api/v1/reception/appointments/${appointmentId}/check-in`,
    {
      headers: { Authorization: `Bearer ${sessions.reception.accessToken}` },
      data: {
        reasonForVisit: 'Quét mã QR phiếu hẹn tại quầy tiếp đón',
        isIdentityVerified: true,
        isInsuranceVerified: false,
        priority: 'NORMAL',
      },
    },
  );
  if (response.status() === 200) {
    return (await response.json()) as CheckInResponse;
  }

  const existing = await pool.query<{ id: string; visit_code: string; patient_code: string }>(
    `SELECT v.id, v.visit_code, p.patient_code
       FROM visits v
       JOIN patients p ON p.id = v.patient_id
      WHERE v.appointment_id = $1
      ORDER BY v.id DESC
      LIMIT 1`,
    [Number(appointmentId)],
  );
  if (existing.rowCount !== 1) {
    throw new Error(
      `check-in failed (${response.status()}) and no visit exists: ${await response.text()}`,
    );
  }
  const row = existing.rows[0];
  return {
    visitId: Number(row.id),
    visitCode: row.visit_code,
    patientCode: row.patient_code,
  } as CheckInResponse;
}

async function closeResultModal(page: Page): Promise<void> {
  const modal = page.locator('[role="dialog"]').filter({ hasText: 'Kết quả quét mã' });
  await expect(modal).toBeVisible();
  // Two "Đóng" buttons: header X (aria-label) and the footer action. Both close the modal.
  await modal.getByRole('button', { name: 'Đóng', exact: true }).last().click();
  await expect(modal).toHaveCount(0);
}

async function fetchSlots(
  api: APIRequestContext,
  session: LoginResponse,
  dateIso: string,
): Promise<AvailableSlotsResponse> {
  const response = await api.get(
    `${API_URL}/api/v1/appointments/available-slots?doctorId=1&serviceId=1&dateIso=${dateIso}`,
    { headers: { Authorization: `Bearer ${session.accessToken}` } },
  );
  if (!response.ok()) {
    throw new Error(`available-slots failed (${response.status()}): ${await response.text()}`);
  }
  return (await response.json()) as AvailableSlotsResponse;
}

function randomScanSuffix(): string {
  let suffix = '';
  for (let index = 0; index < 10; index += 1) {
    suffix += SCAN_ALPHABET[Math.floor(Math.random() * SCAN_ALPHABET.length)];
  }
  return suffix;
}

/**
 * Removes only rows created by this spec (`E2E DEMO-10` marker / test order code), in FK order.
 * Seeded demo history is never touched.
 */
async function deletePreviousDemo10Rows(database: Pool): Promise<void> {
  const appointments = await database.query<{ id: string }>(
    `SELECT id FROM appointments WHERE reason_for_visit LIKE 'E2E DEMO-10%'`,
  );
  const appointmentIds = appointments.rows.map((row) => Number(row.id));

  const visits = await database.query<{ id: string }>(
    `SELECT id FROM visits
      WHERE appointment_id = ANY($1::bigint[])
         OR id IN (SELECT visit_id FROM diagnostic_orders WHERE order_code LIKE 'DIA-E2E-D10-%')`,
    [appointmentIds.length > 0 ? appointmentIds : [0]],
  );
  const visitIds = visits.rows.map((row) => Number(row.id));

  const orders = await database.query<{ id: string }>(
    `SELECT id FROM diagnostic_orders
      WHERE visit_id = ANY($1::bigint[]) OR order_code LIKE 'DIA-E2E-D10-%'`,
    [visitIds.length > 0 ? visitIds : [0]],
  );
  const orderIds = orders.rows.map((row) => Number(row.id));

  const schedules = await database.query<{ id: string }>(
    `SELECT id FROM visit_return_schedules WHERE visit_id = ANY($1::bigint[])`,
    [visitIds.length > 0 ? visitIds : [0]],
  );
  const scheduleIds = schedules.rows.map((row) => Number(row.id));

  for (const [targetType, targetIds] of [
    ['APPOINTMENT', appointmentIds],
    ['VISIT', visitIds],
    ['DIAGNOSTIC_ORDER', orderIds],
    ['RETURN_SCHEDULE', scheduleIds],
  ] as const) {
    if (targetIds.length === 0) continue;
    await database.query(
      `DELETE FROM scan_codes WHERE target_type = $1 AND target_id = ANY($2::bigint[])`,
      [targetType, targetIds],
    );
  }

  if (orderIds.length > 0) {
    await database.query(`DELETE FROM diagnostic_orders WHERE id = ANY($1::bigint[])`, [orderIds]);
  }
  if (scheduleIds.length > 0) {
    await database.query(`DELETE FROM visit_return_schedules WHERE id = ANY($1::bigint[])`, [
      scheduleIds,
    ]);
  }
  if (visitIds.length > 0) {
    await database.query(`DELETE FROM payment_allocations WHERE visit_id = ANY($1::bigint[])`, [
      visitIds,
    ]);
    await database.query(`DELETE FROM payments WHERE visit_id = ANY($1::bigint[])`, [visitIds]);
    await database.query(`DELETE FROM queue_entries WHERE visit_id = ANY($1::bigint[])`, [visitIds]);
    await database.query(`DELETE FROM visit_charges WHERE visit_id = ANY($1::bigint[])`, [visitIds]);
    await database.query(`DELETE FROM visits WHERE id = ANY($1::bigint[])`, [visitIds]);
  }
  if (appointmentIds.length > 0) {
    await database.query(
      `UPDATE appointments SET status = 'CANCELLED' WHERE id = ANY($1::bigint[])`,
      [appointmentIds],
    );
  }
}

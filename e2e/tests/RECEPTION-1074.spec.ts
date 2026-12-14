import { expect, request as playwrightRequest, test, type Page } from '@playwright/test';
import type { Pool } from 'pg';

import { resetDemoClock, setDemoClock } from '../fixtures/clock';
import { closeE2EPool, createE2EPool } from '../fixtures/db';

/**
 * E2E verification for GitHub Issue #1074:
 * On /reception/routing?visitId=... in SERVICE mode:
 * - Selecting the same currently assigned doctor (DOC-001) must disable confirmation.
 * - Changing "Thời điểm khám" to a past timestamp must show a validation error and disable confirmation.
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

let pool: Pool;
let receptionSession: AuthSession;
let clockMovedBySpec = false;
const cleanupPatientIds: number[] = [];

test.describe.configure({ mode: 'serial' });

test.describe('Issue #1074 — Reception routing blocks past scheduledAt and same-doctor reassignment', () => {
  test.beforeAll(async () => {
    pool = createE2EPool();
    await setDemoClock('2026-12-15T09:50');
    clockMovedBySpec = true;

    const ctx = await playwrightRequest.newContext({ baseURL: API_URL });
    try {
      const loginResp = await ctx.post('/api/v1/auth/login', {
        data: { email: 'reception01@medflow.test', password: DEMO_PASSWORD },
      });
      expect(loginResp.ok()).toBeTruthy();
      receptionSession = (await loginResp.json()) as AuthSession;
    } finally {
      await ctx.dispose();
    }
  });

  test.afterAll(async () => {
    if (pool && cleanupPatientIds.length > 0) {
      try {
        await pool.query(
          `DELETE FROM audit_logs WHERE entity_type IN ('VISIT', 'Visit') AND entity_id IN (
             SELECT id::text FROM visits WHERE patient_id = ANY($1::bigint[])
           )`,
          [cleanupPatientIds],
        );
        await pool.query(
          `DELETE FROM visit_charges WHERE visit_id IN (SELECT id FROM visits WHERE patient_id = ANY($1::bigint[]))`,
          [cleanupPatientIds],
        );
        await pool.query(
          `DELETE FROM queue_entries WHERE visit_id IN (SELECT id FROM visits WHERE patient_id = ANY($1::bigint[]))`,
          [cleanupPatientIds],
        );
        await pool.query(`DELETE FROM visits WHERE patient_id = ANY($1::bigint[])`, [cleanupPatientIds]);
        await pool.query(`DELETE FROM patients WHERE id = ANY($1::bigint[])`, [cleanupPatientIds]);
      } catch (error) {
        console.warn(`RECEPTION-1074 cleanup warning: ${error instanceof Error ? error.message : String(error)}`);
      }
      await closeE2EPool(pool);
    } else if (pool) {
      await closeE2EPool(pool);
    }
    if (clockMovedBySpec) {
      await resetDemoClock();
    }
  });

  test('disables confirm for same current doctor in service mode and blocks past Thời điểm khám', async ({
    page,
  }) => {
    const suffix = Date.now().toString().slice(-6);
    const pRes = await pool.query<{ id: string }>(
      `INSERT INTO patients (patient_code, full_name, date_of_birth, gender, status)
       VALUES ($1, $2, '1988-03-04', 'MALE', 'ACTIVE') RETURNING id`,
      [`PAT-1074-${suffix}`, `Routing Validation ${suffix}`],
    );
    const patientId = Number(pRes.rows[0].id);
    cleanupPatientIds.push(patientId);

    const visitCode = `VIS-1074-${suffix}`;
    const vRes = await pool.query<{ id: string }>(
      `INSERT INTO visits (visit_code, patient_id, assigned_doctor_id, examination_room_id, checked_in_by_staff_id, status, checked_in_at, confirmed_price_amount, confirmed_price_source, confirmed_price_version, confirmed_price_at)
       VALUES ($1, $2, 1, 1, 3, 'WAITING', '2026-12-15 09:45:00', 200000.00, 'SERVICE_DEFAULT', 'SVC:1', '2026-12-15 09:45:00') RETURNING id`,
      [visitCode, patientId],
    );
    const visitId = Number(vRes.rows[0].id);

    const maxSp1 = await pool.query<{ m: number | null }>(
      `SELECT MAX(queue_number) AS m FROM queue_entries WHERE service_point_id = 1 AND queue_date = '2026-12-15'`,
    );
    const queueNum = (maxSp1.rows[0]?.m ?? 0) + 1;

    await pool.query(
      `INSERT INTO queue_entries (visit_id, service_point_id, current_service_point_id, queue_date, queue_number, queue_type, status, presence_status, arrived_at, manual_priority, state_version)
       VALUES ($1, 1, 1, '2026-12-15', $2, 'EXAMINATION', 'WAITING', 'PRESENT', '2026-12-15 09:45:00', 'NORMAL', 1)`,
      [visitId, queueNum],
    );
    await pool.query(
      `INSERT INTO visit_charges (visit_id, service_id, unit_price, payment_requirement, charge_type, status, created_at, price_source, price_version, price_confirmed_at)
       VALUES ($1, 1, 200000.00, 'WAIVED', 'EXAMINATION', 'ACTIVE', '2026-12-15 09:45:00', 'SERVICE_DEFAULT', 'SVC:1', '2026-12-15 09:45:00')`,
      [visitId],
    );

    await useSession(page, receptionSession, `/reception/routing?visitId=${visitCode}`);

    await page.getByRole('tab', { name: /Theo dịch vụ/ }).click();
    await expect(page.getByText(/Nguyễn Minh Đức/i).first()).toBeVisible();

    // Selecting the same current doctor (DOC-001) must disable confirmation.
    await page.getByRole('radio', { name: /Nguyễn Minh Đức/i }).click();
    const confirmBtn = page.getByRole('button', { name: 'Xác nhận đổi bác sĩ' });
    await expect(confirmBtn).toBeDisabled();
    await expect(page.getByTestId('dispatch-confirm-reason')).toContainText(
      'Bác sĩ được chọn đang là bác sĩ phụ trách hiện tại',
    );

    // Selecting a different doctor enables confirm, unless Thời điểm khám is set in the past.
    await page.getByRole('radio', { name: /Lê Hoàng Nam/i }).click();
    await expect(confirmBtn).toBeEnabled();

    const dateInput = page.getByLabel('Thời điểm khám');
    await dateInput.fill('2026-12-03T09:53');
    await expect(page.getByTestId('dispatch-confirm-reason')).toContainText(
      'Thời điểm khám không được ở trong quá khứ.',
    );
    await expect(confirmBtn).toBeDisabled();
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

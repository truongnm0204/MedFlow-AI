import {
  expect,
  request as playwrightRequest,
  test,
  type Page,
} from '@playwright/test';
import type { Pool } from 'pg';

import { resetDemoClock, setDemoClock } from '../fixtures/clock';
import { closeE2EPool, createE2EPool } from '../fixtures/db';

/**
 * E2E verification for GitHub Issue #1073:
 * 1) Creating an unrouted walk-in visit (service_point_id = NULL) must be visible on
 *    Reception Workbench Queue tab (/reception?tab=queue) with "Chưa phân buồng".
 * 2) Re-visiting /reception/walk-in?patientCode=... must detect the active unrouted visit
 *    immediately in WalkInBlockedNotice and allow direct navigation to /reception/routing.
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

test.describe('Issue #1073 — Unrouted walk-in visibility on reception workbench & walk-in guard', () => {
  test.beforeAll(async () => {
    pool = createE2EPool();
    await setDemoClock('2026-12-03T08:30');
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
        console.warn(`RECEPTION-1073 cleanup warning: ${error instanceof Error ? error.message : String(error)}`);
      }
      await closeE2EPool(pool);
    } else if (pool) {
      await closeE2EPool(pool);
    }
    if (clockMovedBySpec) {
      await resetDemoClock();
    }
  });

  test('shows unrouted walk-in in /reception?tab=queue and blocks duplicate walk-in pre-check on /reception/walk-in', async ({
    page,
  }) => {
    const suffix = Date.now().toString().slice(-6);
    const patientCode = `PAT-1073-${suffix}`;
    const patientName = `WalkIn Visibility ${suffix}`;
    const visitCode = `VIS-1073-${suffix}`;

    const pRes = await pool.query<{ id: string }>(
      `INSERT INTO patients (patient_code, full_name, date_of_birth, gender, status)
       VALUES ($1, $2, '1993-04-12', 'MALE', 'ACTIVE') RETURNING id`,
      [patientCode, patientName],
    );
    const patientId = Number(pRes.rows[0].id);
    cleanupPatientIds.push(patientId);

    const vRes = await pool.query<{ id: string }>(
      `INSERT INTO visits (visit_code, patient_id, assigned_doctor_id, examination_room_id, checked_in_by_staff_id, status, checked_in_at, confirmed_price_amount, confirmed_price_source, confirmed_price_version, confirmed_price_at)
       VALUES ($1, $2, NULL, NULL, 3, 'CHECKED_IN', '2026-12-03 08:30:00', 200000.00, 'SERVICE_DEFAULT', 'SVC:1', '2026-12-03 08:30:00') RETURNING id`,
      [visitCode, patientId],
    );
    const visitId = Number(vRes.rows[0].id);

    await pool.query(
      `INSERT INTO queue_entries (visit_id, service_point_id, current_service_point_id, queue_date, queue_number, queue_type, status, presence_status, arrival_class, arrived_at, manual_priority, state_version)
       VALUES ($1, NULL, NULL, '2026-12-03', 88, 'EXAMINATION', 'WAITING', 'PRESENT', 'WALK_IN', '2026-12-03 08:30:00', 'NORMAL', 1)`,
      [visitId],
    );
    await pool.query(
      `INSERT INTO visit_charges (visit_id, service_id, unit_price, payment_requirement, charge_type, status, created_at, price_source, price_version, price_confirmed_at)
       VALUES ($1, 1, 200000.00, 'REQUIRED', 'EXAMINATION', 'ACTIVE', '2026-12-03 08:30:00', 'SERVICE_DEFAULT', 'SVC:1', '2026-12-03 08:30:00')`,
      [visitId],
    );

    await useSession(page, receptionSession, '/reception?tab=queue');

    await expect(page.getByText(patientName)).toBeVisible();
    await expect(page.getByText('A088')).toBeVisible();
    await expect(page.getByText(/Chưa phân buồng/).first()).toBeVisible();

    await page.goto(`/reception/walk-in?patientCode=${encodeURIComponent(patientCode)}`);
    await expect(page.getByTestId('walk-in-blocked-notice')).toBeVisible();
    await expect(page.getByTestId('walk-in-blocked-notice')).toContainText('A088');
    await page.getByRole('button', { name: /Điều phối bác sĩ \/ phân buồng/i }).click();
    await expect(page).toHaveURL(new RegExp(`/reception/routing\\?visitId=${visitCode}`));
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

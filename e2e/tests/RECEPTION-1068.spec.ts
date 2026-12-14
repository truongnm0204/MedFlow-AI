import {
  expect,
  request as playwrightRequest,
  test,
  type APIRequestContext,
  type Page,
} from '@playwright/test';
import type { Pool } from 'pg';

import { resetDemoClock, setDemoClock } from '../fixtures/clock';
import { closeE2EPool, createE2EPool } from '../fixtures/db';

/**
 * E2E verification for GitHub Issue #1068:
 * Unrouted walk-in visits (service_point_id = NULL, queue_number = N) assigned to DOC-001
 * on /reception/routing when service_point_id = 1 already has queue_number = N for the day
 * must succeed (no HTTP 500 "Đã xảy ra lỗi không mong muốn").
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

test.describe('Issue #1068 — Reception routing assigns DOC-001 to unrouted walk-in without queue collision', () => {
  test.beforeAll(async () => {
    pool = createE2EPool();
    await setDemoClock('2026-12-01T08:30');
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
        console.warn(`RECEPTION-1068 cleanup warning: ${error instanceof Error ? error.message : String(error)}`);
      }
      await closeE2EPool(pool);
    } else if (pool) {
      await closeE2EPool(pool);
    }
    if (clockMovedBySpec) {
      await resetDemoClock();
    }
  });

  test('assigns DOC-001 and room RM-001 to unrouted walk-in when sp-1 already used queue_number = 1', async ({
    page,
  }) => {
    const suffix = Date.now().toString().slice(-6);
    const p1Res = await pool.query<{ id: string }>(
      `INSERT INTO patients (patient_code, full_name, date_of_birth, gender, status)
       VALUES ($1, $2, '1990-01-01', 'MALE', 'ACTIVE') RETURNING id`,
      [`PAT-1068A-${suffix}`, `Test SP1 ${suffix}`],
    );
    const p2Res = await pool.query<{ id: string }>(
      `INSERT INTO patients (patient_code, full_name, date_of_birth, gender, status)
       VALUES ($1, $2, '1992-05-10', 'FEMALE', 'ACTIVE') RETURNING id`,
      [`PAT-1068B-${suffix}`, `WalkIn Unrouted ${suffix}`],
    );
    const p1Id = Number(p1Res.rows[0].id);
    const p2Id = Number(p2Res.rows[0].id);
    cleanupPatientIds.push(p1Id, p2Id);

    const queueDate = '2026-12-01';
    const maxSp1 = await pool.query<{ m: number | null }>(
      `SELECT MAX(queue_number) AS m FROM queue_entries WHERE service_point_id = 1 AND queue_date = $1`,
      [queueDate],
    );
    const sharedNum = (maxSp1.rows[0]?.m ?? 0) + 1;

    const v1Res = await pool.query<{ id: string }>(
      `INSERT INTO visits (visit_code, patient_id, assigned_doctor_id, examination_room_id, checked_in_by_staff_id, status, checked_in_at, completed_at)
       VALUES ($1, $2, 1, 1, 3, 'COMPLETED', '2026-12-01 08:00:00', '2026-12-01 08:20:00') RETURNING id`,
      [`VIS-1068A-${suffix}`, p1Id],
    );
    const v1Id = Number(v1Res.rows[0].id);

    await pool.query(
      `INSERT INTO queue_entries (visit_id, service_point_id, current_service_point_id, queue_date, queue_number, queue_type, status, presence_status, arrived_at, manual_priority, state_version)
       VALUES ($1, 1, 1, $2, $3, 'EXAMINATION', 'COMPLETED', 'PRESENT', '2026-12-01 08:00:00', 'NORMAL', 1)`,
      [v1Id, queueDate, sharedNum],
    );

    const walkInCode = `VIS-1068B-${suffix}`;
    const v2Res = await pool.query<{ id: string }>(
      `INSERT INTO visits (visit_code, patient_id, assigned_doctor_id, examination_room_id, checked_in_by_staff_id, status, checked_in_at, confirmed_price_amount, confirmed_price_source, confirmed_price_version, confirmed_price_at)
       VALUES ($1, $2, NULL, NULL, 3, 'CHECKED_IN', '2026-12-01 08:30:00', 200000.00, 'SERVICE_DEFAULT', 'SVC:1', '2026-12-01 08:30:00') RETURNING id`,
      [walkInCode, p2Id],
    );
    const v2Id = Number(v2Res.rows[0].id);

    await pool.query(
      `INSERT INTO queue_entries (visit_id, service_point_id, current_service_point_id, queue_date, queue_number, queue_type, status, presence_status, arrived_at, manual_priority, state_version)
       VALUES ($1, NULL, NULL, $2, $3, 'EXAMINATION', 'WAITING', 'PRESENT', '2026-12-01 08:30:00', 'NORMAL', 1)`,
      [v2Id, queueDate, sharedNum],
    );
    await pool.query(
      `INSERT INTO visit_charges (visit_id, service_id, unit_price, payment_requirement, charge_type, status, created_at, price_source, price_version, price_confirmed_at)
       VALUES ($1, 1, 200000.00, 'REQUIRED', 'EXAMINATION', 'ACTIVE', '2026-12-01 08:30:00', 'SERVICE_DEFAULT', 'SVC:1', '2026-12-01 08:30:00')`,
      [v2Id],
    );

    await useSession(page, receptionSession, `/reception/routing?visitId=${walkInCode}`);

    await expect(page.getByText(`WalkIn Unrouted ${suffix}`)).toBeVisible();

    await page.getByRole('radio', { name: /Nguyễn Minh Đức/i }).click();
    await page.getByRole('radio', { name: /Khám Tiêu hóa 101/i }).click();

    await page.getByRole('button', { name: 'Xác nhận phân/đổi bác sĩ' }).click();

    await expect(page.getByText('Đã xảy ra lỗi không mong muốn')).toHaveCount(0);
    await expect(page.getByTestId('dispatch-assign-result')).toBeVisible();
    await expect(page.getByTestId('dispatch-assign-result')).toContainText('Nguyễn Minh Đức');

    const dbQueue = await pool.query<{ service_point_id: string | null; status: string; queue_number: number | null }>(
      `SELECT service_point_id, status, queue_number FROM queue_entries WHERE visit_id = $1`,
      [v2Id],
    );
    expect(Number(dbQueue.rows[0].service_point_id)).toBe(1);
    expect(dbQueue.rows[0].status).toBe('RESERVED');
    expect(dbQueue.rows[0].queue_number).toBeNull();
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

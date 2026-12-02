import { expect, request as playwrightRequest, type APIRequestContext, type Page } from '@playwright/test';
import type { Pool } from 'pg';


/**
 * Shared plumbing for the 12-step outpatient-journey specs (LUONG-A-full, LUONG-flows).
 *
 * Everything here is test-owned: API sessions, localStorage seeding for the patient portal,
 * visit-graph teardown in FK order, and thin readers for the canonical journey/timeline payload.
 * Business rules are never re-implemented — assertions read what the API/portal actually return.
 */

export const API_URL = (process.env.E2E_API_URL ?? 'http://localhost:5168').replace(/\/+$/, '');
export const DEMO_PASSWORD = 'Demo@12345';
export const SEPAY_KEY = process.env.E2E_SEPAY_KEY ?? '';

export const ACCOUNTS = {
  patient1: 'patient01@medflow.test',
  patient2: 'patient02@medflow.test',
  reception: 'reception01@medflow.test',
  doctor: 'doctor01@medflow.test',
  diag1: 'diagnostic_staff01@medflow.test',
  diag2: 'diagnostic_staff02@medflow.test',
  pharmacy: 'pharmacy_staff01@medflow.test',
} as const;

export const IDS = {
  examService: 1,
  examDoctor: 1,
  examRoom: 1,
  examServicePoint: 1,
  cbcService: 5,
  usService: 6,
  ecgService: 7,
  cbcPoint: 3,
  usPoint: 4,
  ecgPoint: 5,
  pharmacyServicePoint: 11,
} as const;

export const VIETQR_ACCOUNT = {
  bin: '970418',
  accountNumber: '123456789',
  accountName: 'MEDFLOW TEST',
};

export interface Session {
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

export interface TimelineDiagnostic {
  orderId: number;
  orderCode: string | null;
  serviceCode: string;
  serviceName: string;
  subState: string;
  subStateLabel: string;
  servicePointName: string | null;
  roomName: string | null;
  roomLocation: string | null;
  startedAt: string | null;
  completedAt: string | null;
}

export interface TimelineStage {
  code: string;
  label: string;
  state: 'DONE' | 'CURRENT' | 'UPCOMING' | 'SKIPPED';
  startedAt: string | null;
  completedAt: string | null;
  location: string | null;
  note: string | null;
  diagnostics: TimelineDiagnostic[];
}

export interface VisitTimeline {
  visitId: number;
  visitCode: string;
  visitStatus: string;
  currentStageCode: string | null;
  generatedAt: string;
  stages: TimelineStage[];
}

export interface Journey {
  visitCode: string;
  visitStatus: string;
  currentStep: string;
  nextAction: {
    instruction: string;
    destinationType: string;
    destinationName: string | null;
    roomCode: string | null;
    roomLocation: string | null;
  } | null;
  pendingDiagnostics: Array<{
    orderId: number;
    orderCode: string | null;
    serviceName: string;
    roomName: string | null;
    roomLocation: string | null;
    orderStatus: string;
    paymentStatus: string;
    paymentStatusLabel: string;
    amount: number;
    hasQr: boolean;
  }>;
}

export function authHeader(session: Session): Record<string, string> {
  return { Authorization: `Bearer ${session.accessToken}` };
}

export async function newApiContext(): Promise<APIRequestContext> {
  return playwrightRequest.newContext({
    baseURL: API_URL,
    extraHTTPHeaders: { 'Content-Type': 'application/json' },
  });
}

export async function login(ctx: APIRequestContext, email: string): Promise<Session> {
  const response = await ctx.post('/api/v1/auth/login', {
    data: { email, password: DEMO_PASSWORD },
  });
  if (!response.ok()) {
    throw new Error(`Login failed for ${email} (${response.status()}): ${await response.text()}`);
  }
  return (await response.json()) as Session;
}

export async function apiOk<T = unknown>(
  ctx: APIRequestContext,
  method: 'GET' | 'POST' | 'PUT' | 'PATCH',
  path: string,
  session: Session,
  data?: unknown,
): Promise<T> {
  const response = await ctx.fetch(path, {
    method,
    headers: authHeader(session),
    ...(data !== undefined ? { data } : {}),
  });
  const body = await response.text();
  if (!response.ok()) {
    throw new Error(`${method} ${path} failed (${response.status()}): ${body}`);
  }
  return (body ? JSON.parse(body) : null) as T;
}

/** Seeds the Zustand persist shape plus the raw token keys read by the axios interceptor. */
export async function useSession(page: Page, session: Session, homePath: string): Promise<void> {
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
    session,
  );
  await page.goto(homePath);
}

/** Canonical patient-facing timeline; same payload the portal page renders. */
export function getPortalTimeline(
  ctx: APIRequestContext,
  patient: Session,
  visitCode: string,
): Promise<VisitTimeline> {
  return apiOk<VisitTimeline>(
    ctx,
    'GET',
    `/api/v1/patients/me/visits/${encodeURIComponent(visitCode)}/timeline`,
    patient,
  );
}

/** Journey attached to the appointment detail (the patient portal's step banner/pending list). */
export async function getAppointmentJourney(
  ctx: APIRequestContext,
  session: Session,
  appointmentId: string | number,
): Promise<Journey | null> {
  const detail = await apiOk<{ journey: Journey | null }>(
    ctx,
    'GET',
    `/api/v1/appointments/${appointmentId}`,
    session,
  );
  return detail.journey ?? null;
}

export async function openPortalTimeline(page: Page, visitCode: string): Promise<void> {
  const loaded = page.waitForResponse(
    (res) =>
      res.url().includes(`/patients/me/visits/${encodeURIComponent(visitCode)}/timeline`) &&
      res.request().method() === 'GET' &&
      res.status() === 200,
  );
  await page.goto(`/patient/visits/${encodeURIComponent(visitCode)}/timeline`);
  await loaded;
  await expect(page.getByTestId('visit-journey-detail-page')).toBeVisible();
}

/** The journey rule: exactly one stage is CURRENT while the visit is still moving. */
export function expectSingleCurrentStage(timeline: VisitTimeline): void {
  const current = timeline.stages.filter((stage) => stage.state === 'CURRENT');
  expect(
    current.length,
    `expected exactly one CURRENT stage, got ${current.map((stage) => stage.code).join(',') || 'none'}`,
  ).toBe(1);
}

export function stage(timeline: VisitTimeline, code: string): TimelineStage {
  const found = timeline.stages.find((item) => item.code === code);
  expect(found, `timeline stage ${code} must exist`).toBeTruthy();
  return found!;
}

export function vnd(amount: number): string {
  return new Intl.NumberFormat('vi-VN').format(amount);
}

/** Assign both E2E CLS accounts to every active DIAGNOSTIC point (room-scoped workbench needs it). */
export async function assignDiagnosticStaffToAllPoints(pool: Pool): Promise<void> {
  await pool.query(
    `INSERT INTO diagnostic_staff_assignments
       (staff_id, service_point_id, hospital_id, effective_from, effective_to, is_active, reason, created_at)
     SELECT s.id, sp.id, sp.hospital_id, DATE '2026-01-01', NULL, TRUE,
            'E2E 12-step: full CLS room scope', now()
       FROM users u
       JOIN staff s ON s.user_id = u.id AND s.hospital_id IS NOT NULL
       JOIN queue_service_points sp
         ON sp.hospital_id = s.hospital_id
        AND sp.is_active IS TRUE
        AND upper(btrim(coalesce(sp.point_type, ''))) = 'DIAGNOSTIC'
      WHERE lower(btrim(u.email)) IN ('diagnostic_staff01@medflow.test', 'diagnostic_staff02@medflow.test')
        AND NOT EXISTS (
          SELECT 1 FROM diagnostic_staff_assignments a
           WHERE a.staff_id = s.id
             AND a.service_point_id = sp.id
             AND a.is_active)`,
  );
}

export async function seedVietQrAccountIfMissing(pool: Pool): Promise<void> {
  await pool.query(
    `INSERT INTO hospital_policies (
       hospital_id, queue_service_point_id, policy_type, policy_key, policy_value,
       policy_version, effective_from, effective_to)
     SELECT 1, NULL, 'PAYMENT', 'vietqr_account', $1::jsonb, 1, '2026-01-01 00:00:00', NULL
      WHERE NOT EXISTS (
        SELECT 1 FROM hospital_policies
         WHERE hospital_id = 1
           AND policy_type = 'PAYMENT'
           AND policy_key = 'vietqr_account'
           AND queue_service_point_id IS NULL)`,
    [JSON.stringify(VIETQR_ACCOUNT)],
  );
}

/** Removes an appointment plus notifications that reference it (no FK cascade on notifications). */
export async function deleteAppointmentRows(pool: Pool, appointmentId: number): Promise<void> {
  await pool.query(`DELETE FROM notifications WHERE appointment_id = $1`, [appointmentId]);
  await pool.query(`DELETE FROM appointments WHERE id = $1`, [appointmentId]);
}

/**
 * Deletes only the visit graph created by a spec, in FK order, restoring medicine stock that the
 * spec's own dispense consumed. Payments/results/queue/medical record are all test-owned.
 */
export async function deleteVisitGraph(pool: Pool, visitId: number): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    await client.query(
      `UPDATE medicine_batches mb
          SET quantity_on_hand = mb.quantity_on_hand + x.qty
         FROM (
           SELECT di.medicine_batch_id AS batch_id, sum(di.dispensed_quantity) AS qty
             FROM dispense_items di
             JOIN medication_dispenses md ON md.id = di.dispense_id
             JOIN prescriptions p ON p.id = md.prescription_id
            WHERE p.visit_id = $1
              AND di.medicine_batch_id IS NOT NULL
            GROUP BY 1
         ) x
        WHERE mb.id = x.batch_id`,
      [visitId],
    );

    const statements: Array<[string, unknown[]]> = [
      [
        `DELETE FROM stock_transactions
          WHERE dispense_item_id IN (
            SELECT di.id FROM dispense_items di
             JOIN medication_dispenses md ON md.id = di.dispense_id
             JOIN prescriptions p ON p.id = md.prescription_id
            WHERE p.visit_id = $1)`,
        [visitId],
      ],
      [
        `DELETE FROM dispense_items
          WHERE dispense_id IN (
            SELECT md.id FROM medication_dispenses md
             JOIN prescriptions p ON p.id = md.prescription_id
            WHERE p.visit_id = $1)`,
        [visitId],
      ],
      [
        `DELETE FROM medication_dispenses
          WHERE prescription_id IN (SELECT id FROM prescriptions WHERE visit_id = $1)`,
        [visitId],
      ],
      [
        `DELETE FROM diagnostic_result_versions
          WHERE diagnostic_result_id IN (
            SELECT dr.id FROM diagnostic_results dr
             WHERE dr.diagnostic_order_id IN (
               SELECT o.id FROM diagnostic_orders o WHERE o.visit_id = $1))`,
        [visitId],
      ],
      [
        `DELETE FROM diagnostic_results
          WHERE diagnostic_order_id IN (
            SELECT id FROM diagnostic_orders WHERE visit_id = $1)`,
        [visitId],
      ],
      ['DELETE FROM diagnostic_order_declines WHERE visit_id = $1', [visitId]],
      ['DELETE FROM diagnostic_order_routing_history WHERE visit_id = $1', [visitId]],
      [
        `DELETE FROM payment_gateway_events
          WHERE payment_id IN (SELECT p.id FROM payments p WHERE p.visit_id = $1)`,
        [visitId],
      ],
      ['DELETE FROM payment_exceptions WHERE visit_id = $1', [visitId]],
      ['DELETE FROM payment_enrollment_intents WHERE visit_id = $1', [visitId]],
      ['DELETE FROM payment_allocations WHERE visit_id = $1', [visitId]],
      ['DELETE FROM payments WHERE visit_id = $1', [visitId]],
      ['DELETE FROM visit_charges WHERE visit_id = $1', [visitId]],
      [
        `DELETE FROM prescription_items
          WHERE prescription_id IN (SELECT rx.id FROM prescriptions rx WHERE rx.visit_id = $1)`,
        [visitId],
      ],
      ['DELETE FROM prescriptions WHERE visit_id = $1', [visitId]],
      [
        `UPDATE queue_entries
            SET diagnostic_order_id = NULL, prescription_id = NULL
          WHERE visit_id = $1`,
        [visitId],
      ],
      ['UPDATE diagnostic_orders SET queue_entry_id = NULL WHERE visit_id = $1', [visitId]],
      ['DELETE FROM visit_return_schedules WHERE visit_id = $1', [visitId]],
      ['DELETE FROM diagnostic_orders WHERE visit_id = $1', [visitId]],
      [
        `DELETE FROM medical_record_revisions
          WHERE medical_record_id IN (SELECT m.id FROM medical_records m WHERE m.visit_id = $1)`,
        [visitId],
      ],
      ['DELETE FROM visit_diagnoses WHERE visit_id = $1', [visitId]],
      ['DELETE FROM medical_records WHERE visit_id = $1', [visitId]],
      ['DELETE FROM notifications WHERE visit_id = $1', [visitId]],
      ['DELETE FROM clinical_addenda WHERE visit_id = $1', [visitId]],
      ['DELETE FROM clinical_session_recovery_requests WHERE visit_id = $1', [visitId]],
      [
        `UPDATE queue_fairness_states
            SET last_started_queue_entry_id = NULL
          WHERE last_started_queue_entry_id IN (
            SELECT q.id FROM queue_entries q WHERE q.visit_id = $1)`,
        [visitId],
      ],
      ['DELETE FROM queue_entries WHERE visit_id = $1', [visitId]],
      ['DELETE FROM visits WHERE id = $1', [visitId]],
    ];

    for (const [sql, params] of statements) {
      await client.query(sql, params);
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

/** Removes leftovers from an earlier run of a spec, matched by its reason-for-visit marker. */
export async function removeStaleByMarker(pool: Pool, marker: string): Promise<void> {
  const appointments = await pool.query<{ appointment_id: string; visit_id: string | null }>(
    `SELECT a.id AS appointment_id, v.id AS visit_id
       FROM appointments a
       LEFT JOIN visits v ON v.appointment_id = a.id
      WHERE a.reason_for_visit LIKE $1`,
    [`${marker}%`],
  );
  for (const row of appointments.rows) {
    if (row.visit_id) {
      await deleteVisitGraph(pool, Number(row.visit_id));
    }
    await deleteAppointmentRows(pool, Number(row.appointment_id));
  }
}

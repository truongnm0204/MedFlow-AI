import { expect, request as playwrightRequest, test, type APIRequestContext, type Page } from '@playwright/test';
import type { Pool } from 'pg';

import { getSystemClock, resetDemoClock, setDemoClock } from '../fixtures/clock';
import { closeE2EPool, createE2EPool } from '../fixtures/db';

/**
 * A-batch — cross-cutting contracts landed by the A series:
 *
 *  A2  Priority eligibility (ClinicalQueueRules): an elevated priority needs
 *      `priorityVerificationConfirmed=true`, and CHILD_UNDER_6 requires DOB age < 6.
 *  A4  Doctor queue separates a scheduled-not-arrived patient as RESERVED_NOT_ARRIVED
 *      ("Đã hẹn – chưa đến quầy"), and opening the consultation workspace for a BOOKED
 *      appointment without a Visit returns 409 `PATIENT_NOT_CHECKED_IN`.
 *  A5  The reception examination queue and dashboard summary are scoped to the server's
 *      current day and must agree with the actual in-day data.
 *
 * Setup is API/DB driven; the only UI assertion is the A4 queue-row label, which is a UI
 * mapping (`doctor-assigned-queue-entry.ts`). Booking itself does not mint a queue entry in
 * this codebase, so the RESERVED/NOT_ARRIVED row is seeded exactly like the backend A4
 * integration test does (`A4DoctorQueueAndWorkspacePostgresTests`).
 *
 * Runs on the freshly reset seeded stack (demo clock enabled). All rows it creates carry
 * REASON_MARKER and are removed in afterAll; PAT-0003's DOB is restored.
 */

const API_URL = (process.env.E2E_API_URL ?? 'http://localhost:5168').replace(/\/+$/, '');
const DEMO_PASSWORD = 'Demo@12345';
const REASON_MARKER = 'E2E A-BATCH priority queue';

const CHILD_PATIENT = { patientId: '3', patientCode: 'PAT-0003' };
const ADULT_PATIENT = { patientId: '1', patientCode: 'PAT-0001' };
const SCHEDULED_PATIENT = { patientId: '2', patientCode: 'PAT-0002', email: 'patient02@medflow.test' };

const RECEPTION_EMAIL = 'reception01@medflow.test';
const DOCTOR_EMAIL = 'doctor01@medflow.test';
const PATIENT01_EMAIL = 'patient01@medflow.test';

const PRIORITY_CHILD = 'CHILD_UNDER_6';
const CHILD_VERIFICATION_MESSAGE = 'Chính sách bệnh viện yêu cầu xác minh giấy tờ trước khi áp dụng ưu tiên';
const CHILD_ELIGIBILITY_MESSAGE = 'Người bệnh từ đủ 6 tuổi theo ngày sinh, không đủ điều kiện ưu tiên trẻ em dưới 6 tuổi.';
const PATIENT_NOT_CHECKED_IN = 'PATIENT_NOT_CHECKED_IN';
const NOT_ARRIVED_LABEL = 'Đã hẹn – chưa đến quầy';

interface SessionUser {
  id: number;
  email: string;
  fullName: string | null;
  roles: string[];
  patientCode: string | null;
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

interface CreateAppointmentResponse {
  appointmentId: string;
  appointmentCode: string;
}

interface CheckInResponse {
  visitId: number;
  visitCode: string;
  queueStatus: string;
  presenceStatus: string;
  priority: string;
  manualPriority: string;
  appointmentCode: string;
  patientCode: string;
}

interface DashboardQueueEntry {
  id: string;
  patientCode: string;
  patientName: string;
  status: string;
  date: string;
  priority: string;
}

interface DoctorDashboardResponse {
  assignedQueue: DashboardQueueEntry[];
}

interface DashboardSummaryResponse {
  waitingCheckIn: number;
  inQueue: number;
  inConsultation: number;
  completedToday: number;
}

interface ExaminationQueueEntry {
  id: string;
  date: string;
  patientCode: string;
  status: string;
  presenceStatus: string;
}

interface ExaminationQueueResponse {
  queueDate: string;
  stats: { totalEntries: number; waitingCount: number };
  total: number;
  page: number;
  pageSize: number;
  servicePoints: Array<{ servicePointId: string; entries: ExaminationQueueEntry[] }>;
}

interface ProblemDetailsBody {
  status?: number;
  detail?: string;
  code?: string;
}

interface AppointmentDetailResponse {
  appointmentId: number;
  appointmentCode: string;
  patientCode: string;
  identityCard: string | null;
}

let pool: Pool;
let api: APIRequestContext;
let reception: LoginResponse;
let doctor: LoginResponse;
let patient01: LoginResponse;
let patient02: LoginResponse;

let demoDate: string;
let slotStart: string;
let slotId: string;
let originalChildDob: string | null;
let childDob: string;
let originalChildLast4: string | null;
let originalScheduledLast4: string | null;

const createdAppointmentIds: number[] = [];
let childAppointment: CreateAppointmentResponse;
let adultTargetAppointment: CreateAppointmentResponse;
let scheduledAppointment: CreateAppointmentResponse;

test.describe.configure({ mode: 'serial' });

test.describe('A-batch — priority eligibility, doctor queue/workspace, reception dashboard', () => {
  test.beforeAll(async () => {
    pool = createE2EPool();
    api = await playwrightRequest.newContext({ baseURL: API_URL });

    await resetDemoClock(api);
    const clock = await getSystemClock(api);
    const realToday = vnIsoDate(clock.nowUtc);

    await removeStaleRows(pool);

    [reception, doctor, patient01, patient02] = await Promise.all([
      login(api, RECEPTION_EMAIL),
      login(api, DOCTOR_EMAIL),
      login(api, PATIENT01_EMAIL),
      login(api, SCHEDULED_PATIENT.email),
    ]);

    const slot = await findBookableSlot(realToday);
    demoDate = await slotDateFromDb(pool, slot.slotId);
    slotStart = await slotStartFromDb(pool, slot.slotId);
    slotId = slot.slotId;

    // A child patient for the DOB-based eligibility branch (3 years old at the demo date).
    const dobRow = await pool.query<{ date_of_birth: string | null }>(
      `SELECT to_char(date_of_birth, 'YYYY-MM-DD') AS date_of_birth
         FROM patients WHERE patient_code = $1`,
      [CHILD_PATIENT.patientCode],
    );
    originalChildDob = dobRow.rows[0]?.date_of_birth ?? null;
    const [year, month, day] = demoDate.split('-');
    childDob = `${Number(year) - 3}-${month}-${day}`;
    await pool.query(`UPDATE patients SET date_of_birth = $1::date WHERE patient_code = $2`, [
      childDob,
      CHILD_PATIENT.patientCode,
    ]);

    // Migration 051: only the 4-digit tail is stored (never the full CCCD). Seed it directly for
    // the mask test; the scheduled patient stays without a card.
    const last4Rows = await pool.query<{ patient_code: string; last4: string | null }>(
      `SELECT patient_code, btrim(identification_last4) AS last4
         FROM patients WHERE patient_code = ANY($1::text[])`,
      [[CHILD_PATIENT.patientCode, SCHEDULED_PATIENT.patientCode]],
    );
    const last4ByCode = new Map(last4Rows.rows.map((row) => [row.patient_code, row.last4]));
    originalChildLast4 = last4ByCode.get(CHILD_PATIENT.patientCode) ?? null;
    originalScheduledLast4 = last4ByCode.get(SCHEDULED_PATIENT.patientCode) ?? null;
    await pool.query(`UPDATE patients SET identification_last4 = '1234' WHERE patient_code = $1`, [
      CHILD_PATIENT.patientCode,
    ]);
    await pool.query(`UPDATE patients SET identification_last4 = NULL WHERE patient_code = $1`, [
      SCHEDULED_PATIENT.patientCode,
    ]);

    childAppointment = await bookAppointment(patient01, CHILD_PATIENT.patientId);
    adultTargetAppointment = await bookAppointment(patient01, ADULT_PATIENT.patientId);
    scheduledAppointment = await bookAppointment(patient02, SCHEDULED_PATIENT.patientId);
    createdAppointmentIds.push(
      Number(childAppointment.appointmentId),
      Number(adultTargetAppointment.appointmentId),
      Number(scheduledAppointment.appointmentId),
    );

    // A4: a scheduled appointment that is not yet checked in carries a RESERVED/NOT_ARRIVED
    // queue row for the doctor's examination service point (seed parity with the backend test).
    // PAT-0002's row drives the reserved-state assertions; PAT-0001's stays reserved so the
    // no-crash regression test can show it next to a checked-in CHILD_UNDER_6 patient.
    await pool.query(
      `INSERT INTO queue_entries
         (appointment_id, service_point_id, current_service_point_id, queue_date, queue_number,
          queue_type, status, scheduled_at, presence_status, arrival_class, manual_priority,
          state_version)
       SELECT a.id, 1, 1, $2::date, NULL, 'EXAMINATION', 'RESERVED', s.starts_at, 'NOT_ARRIVED',
              'ON_TIME_OR_GRACE', 'NORMAL', 1
         FROM appointments a
         JOIN examination_slots s ON s.id = a.slot_id
        WHERE a.id = ANY($1::bigint[])`,
      [
        [
          Number(scheduledAppointment.appointmentId),
          Number(adultTargetAppointment.appointmentId),
        ],
        demoDate,
      ],
    );

    // Patient is on time for the seeded slot: inside the Queue Policy grace window.
    const clockResponse = await setDemoClock(`${demoDate}T${slotStart}`, api);
    expect(clockResponse.status).toBe(200);
  });

  test.afterAll(async () => {
    try {
      await resetDemoClock(api);
      const realClock = await getSystemClock(api);
      const demoBase = `${demoDate}T08:30`;
      if (new Date(`${demoBase}:00+07:00`).getTime() >= new Date(realClock.nowUtc).getTime()) {
        await setDemoClock(demoBase, api);
      }
    } catch (error) {
      console.warn(`A-BATCH: demo clock restore failed: ${String(error)}`);
    }

    try {
      if (originalChildDob) {
        await pool.query(`UPDATE patients SET date_of_birth = $1::date WHERE patient_code = $2`, [
          originalChildDob,
          CHILD_PATIENT.patientCode,
        ]);
      }
    } catch (error) {
      console.warn(`A-BATCH: DOB restore failed: ${String(error)}`);
    }

    try {
      await pool.query(`UPDATE patients SET identification_last4 = $1 WHERE patient_code = $2`, [
        originalChildLast4,
        CHILD_PATIENT.patientCode,
      ]);
      await pool.query(`UPDATE patients SET identification_last4 = $1 WHERE patient_code = $2`, [
        originalScheduledLast4,
        SCHEDULED_PATIENT.patientCode,
      ]);
    } catch (error) {
      console.warn(`A-BATCH: identification_last4 restore failed: ${String(error)}`);
    }

    try {
      await removeRowsByIds(pool, createdAppointmentIds);
    } finally {
      await closeE2EPool(pool);
      await api.dispose();
    }
  });

  test('1. appointment detail exposes only "********" + the CCCD last 4 digits', async () => {
    const withCard = await getAppointmentDetail(childAppointment.appointmentId);
    expect(withCard.appointmentCode).toBe(childAppointment.appointmentCode);
    expect(withCard.identityCard).toBe('********1234');
    expect(withCard.identityCard).toMatch(/^\*{8}\d{4}$/);

    const withoutCard = await getAppointmentDetail(scheduledAppointment.appointmentId);
    expect(withoutCard.identityCard).toBeNull();
  });

  // Runs before any elevated-priority check-in: the assigned-queue page's PRIORITY_META still only
  // maps NORMAL/ELDERLY/PREGNANT, so a CHILD_UNDER_6 row crashes that page (seen in this batch,
  // reported as a product bug, not fixed here).
  test('2. doctor queue marks the booked patient RESERVED_NOT_ARRIVED and the workspace 409s', async ({
    page,
  }) => {
    const dashboard = await getDoctorDashboard();
    const notArrived = dashboard.assignedQueue.filter(
      (entry) => entry.patientCode === SCHEDULED_PATIENT.patientCode,
    );
    expect(notArrived).toHaveLength(1);
    expect(notArrived[0].status).toBe('RESERVED_NOT_ARRIVED');
    expect(notArrived[0].date).toBe(demoDate);

    // A4 label is a FE mapping: the reserved row must render as "Đã hẹn – chưa đến quầy".
    await seedSession(page, doctor);
    const queueResponse = page.waitForResponse(
      (res) => res.url().includes('/api/v1/doctor/assigned-queue') && res.status() === 200,
    );
    await page.goto('/doctor/assigned-queue');
    await queueResponse;
    const notArrivedRow = page.getByRole('row').filter({ hasText: SCHEDULED_PATIENT.patientCode });
    await expect(notArrivedRow).toBeVisible();
    await expect(notArrivedRow).toContainText(NOT_ARRIVED_LABEL);

    // Workspace for a BOOKED appointment without a Visit → 409 PATIENT_NOT_CHECKED_IN.
    const workspace = await api.get(
      `${API_URL}/api/v1/doctor/consultation/${encodeURIComponent(scheduledAppointment.appointmentCode)}`,
      { headers: authHeaders(doctor) },
    );
    expect(workspace.status(), await workspace.text()).toBe(409);
    const workspaceProblem = (await workspace.json()) as ProblemDetailsBody;
    expect(workspaceProblem.code).toBe(PATIENT_NOT_CHECKED_IN);
    expect(workspaceProblem.detail).toContain(PATIENT_NOT_CHECKED_IN);

    // Reception checks the patient in; the same workspace now opens and the row leaves the
    // RESERVED_NOT_ARRIVED state.
    const checkIn = await postCheckIn(scheduledAppointment.appointmentId, {
      priority: 'NORMAL',
      priorityVerificationConfirmed: false,
    });
    expect(checkIn.status(), await checkIn.text()).toBe(200);
    const checkInBody = (await checkIn.json()) as CheckInResponse;

    const opened = await api.get(
      `${API_URL}/api/v1/doctor/consultation/${encodeURIComponent(checkInBody.visitCode)}`,
      { headers: authHeaders(doctor) },
    );
    expect(opened.status(), await opened.text()).toBe(200);

    const afterDashboard = await getDoctorDashboard();
    const stillReserved = afterDashboard.assignedQueue.filter(
      (entry) =>
        entry.patientCode === SCHEDULED_PATIENT.patientCode && entry.status === 'RESERVED_NOT_ARRIVED',
    );
    expect(stillReserved).toHaveLength(0);
  });

  test('3. CHILD_UNDER_6 requires document verification and a DOB under 6', async () => {
    // (a) elevated priority without the mandatory verification flag.
    const unverified = await postCheckIn(childAppointment.appointmentId, {
      priority: PRIORITY_CHILD,
      priorityVerificationConfirmed: false,
    });
    expect(unverified.status(), await unverified.text()).toBe(400);
    const unverifiedProblem = (await unverified.json()) as ProblemDetailsBody;
    expect(unverifiedProblem.detail).toContain(CHILD_VERIFICATION_MESSAGE);
    expect(unverifiedProblem.detail).toContain('ưu tiên');

    // (b) verified + DOB age 3 → accepted, queue entry keeps the elevated priority.
    const verified = await postCheckIn(childAppointment.appointmentId, {
      priority: PRIORITY_CHILD,
      priorityVerificationConfirmed: true,
    });
    expect(verified.status(), await verified.text()).toBe(200);
    const childCheckIn = (await verified.json()) as CheckInResponse;
    expect(childCheckIn.priority).toBe(PRIORITY_CHILD);
    expect(childCheckIn.manualPriority).toBe(PRIORITY_CHILD);
    expect(childCheckIn.queueStatus).toBe('WAITING');
    expect(childCheckIn.presenceStatus).toBe('PRESENT');

    // (c) CHILD_UNDER_6 forced onto an adult (DOB 1980) → eligibility rejection.
    const ineligible = await postCheckIn(adultTargetAppointment.appointmentId, {
      priority: PRIORITY_CHILD,
      priorityVerificationConfirmed: true,
    });
    expect(ineligible.status(), await ineligible.text()).toBe(400);
    const ineligibleProblem = (await ineligible.json()) as ProblemDetailsBody;
    expect(ineligibleProblem.detail).toBe(CHILD_ELIGIBILITY_MESSAGE);
  });

  test('4. doctor pages render new priority and reserved states without crashing', async ({
    page,
  }) => {
    // Guards the FE crash fixes: PRIORITY_META maps all 7 priorities and the dashboard
    // STATUS_META maps RESERVED_NOT_ARRIVED. Before the fix both pages hit the error boundary
    // (TypeError: reading 'tone') when these rows appeared.
    await seedSession(page, doctor);
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(String(error)));
    const errorBoundary = page.locator('[data-testid="app-error-boundary-fallback"]');

    const queueResponse = page.waitForResponse(
      (res) => res.url().includes('/api/v1/doctor/assigned-queue') && res.status() === 200,
    );
    await page.goto('/doctor/assigned-queue');
    await queueResponse;
    await expect(errorBoundary).toHaveCount(0);
    const priorityRow = page.getByRole('row').filter({ hasText: CHILD_PATIENT.patientCode });
    await expect(priorityRow).toBeVisible();
    await expect(priorityRow).toContainText('Trẻ em dưới 6 tuổi');
    const reservedRow = page.getByRole('row').filter({ hasText: ADULT_PATIENT.patientCode });
    await expect(reservedRow).toBeVisible();
    await expect(reservedRow).toContainText(NOT_ARRIVED_LABEL);

    const dashboardResponse = page.waitForResponse(
      (res) => res.url().includes('/api/v1/doctor/dashboard/summary') && res.status() === 200,
    );
    await page.goto('/doctor');
    await dashboardResponse;
    await expect(errorBoundary).toHaveCount(0);
    const dashboardPriorityRow = page
      .getByRole('row')
      .filter({ hasText: CHILD_PATIENT.patientCode });
    await expect(dashboardPriorityRow).toBeVisible();
    await expect(dashboardPriorityRow).toContainText('Trẻ em dưới 6 tuổi');
    const dashboardReservedRow = page
      .getByRole('row')
      .filter({ hasText: ADULT_PATIENT.patientCode });
    await expect(dashboardReservedRow).toBeVisible();
    await expect(dashboardReservedRow).toContainText(NOT_ARRIVED_LABEL);

    expect(pageErrors).toEqual([]);
  });

  test('5. reception dashboard-summary agrees with the in-day examination queue', async () => {
    const queue = await getExaminationQueue();
    expect(queue.queueDate).toBe(demoDate);
    expect(queue.total).toBeLessThanOrEqual(queue.pageSize);

    const entries = queue.servicePoints.flatMap((sp) => sp.entries);
    expect(queue.total).toBe(entries.length);
    for (const entry of entries) {
      expect(entry.date).toBe(demoDate);
    }

    const waitingEntries = entries.filter((entry) => entry.status === 'WAITING');
    expect(queue.stats.totalEntries).toBe(queue.total);
    expect(queue.stats.waitingCount).toBe(waitingEntries.length);

    // Both checked-in patients of this run are waiting on the board.
    const ourWaiting = waitingEntries.filter((entry) =>
      [CHILD_PATIENT.patientCode, SCHEDULED_PATIENT.patientCode].includes(entry.patientCode),
    );
    expect(ourWaiting).toHaveLength(2);
    for (const entry of ourWaiting) {
      expect(entry.presenceStatus).toBe('PRESENT');
    }

    const summary = await getDashboardSummary();
    const dbWaitingCheckIn = await countWaitingCheckIn(pool, demoDate);
    const dbInQueue = await countInQueue(pool, demoDate);
    const dbInConsultation = await countInConsultation(pool, demoDate);
    const dbCompletedToday = await countCompletedToday(pool, demoDate);

    expect(summary.waitingCheckIn).toBe(dbWaitingCheckIn);
    expect(summary.inQueue).toBe(dbInQueue);
    expect(summary.inConsultation).toBe(dbInConsultation);
    expect(summary.completedToday).toBe(dbCompletedToday);

    // Dashboard "in queue" counts checked-in visits; the board also lists a RESERVED/NOT_ARRIVED
    // appointment under WAITING, so compare against the present waiting entries only.
    const waitingPresent = waitingEntries.filter((entry) => entry.presenceStatus === 'PRESENT');
    expect(summary.inQueue).toBe(waitingPresent.length);
    expect(summary.inQueue).toBeGreaterThanOrEqual(2);
    expect(summary.inConsultation).toBe(0);
  });

  // --- helpers -------------------------------------------------------------

  async function findBookableSlot(fromDate: string): Promise<{ slotId: string }> {
    const probe = await fetchSlots(fromDate);
    const dates = [fromDate, ...probe.dates.map((date) => date.dateIso)];

    for (const dateIso of [...new Set(dates)]) {
      if (dateIso < fromDate) continue;
      const slots = await fetchSlots(dateIso);
      const candidate = [...slots.morningSlots, ...slots.afternoonSlots].find(
        (item) => item.status === 'AVAILABLE' && item.remainingSlots >= 3,
      );
      if (candidate) return { slotId: candidate.id };
    }

    throw new Error(`A-BATCH: no bookable slot with capacity >= 3 at/after ${fromDate}.`);
  }

  async function fetchSlots(dateIso: string): Promise<AvailableSlotsResponse> {
    const response = await api.get(
      `/api/v1/appointments/available-slots?doctorId=1&serviceId=1&dateIso=${dateIso}`,
      { headers: authHeaders(patient01) },
    );
    const body = await response.text();
    if (!response.ok()) {
      throw new Error(`available-slots ${dateIso} failed (${response.status()}): ${body}`);
    }
    return JSON.parse(body) as AvailableSlotsResponse;
  }

  async function bookAppointment(
    session: LoginResponse,
    patientId: string,
  ): Promise<CreateAppointmentResponse> {
    const response = await api.post('/api/v1/appointments', {
      headers: authHeaders(session),
      data: {
        mode: 'DOCTOR',
        patientId,
        doctorId: '1',
        serviceId: '1',
        dateIso: demoDate,
        slotOrShiftId: slotId,
        symptomNote: REASON_MARKER,
      },
    });
    const body = await response.text();
    if (response.status() !== 201) {
      throw new Error(`booking patient ${patientId} failed (${response.status()}): ${body}`);
    }
    return JSON.parse(body) as CreateAppointmentResponse;
  }

  async function postCheckIn(
    appointmentId: string,
    input: { priority: string; priorityVerificationConfirmed: boolean },
  ) {
    return api.post(`${API_URL}/api/v1/reception/appointments/${appointmentId}/check-in`, {
      headers: authHeaders(reception),
      data: {
        reasonForVisit: `${REASON_MARKER}: đau thượng vị tái phát`,
        isIdentityVerified: true,
        isInsuranceVerified: false,
        priority: input.priority,
        priorityVerificationConfirmed: input.priorityVerificationConfirmed,
      },
    });
  }

  async function getDoctorDashboard(): Promise<DoctorDashboardResponse> {
    const response = await api.get('/api/v1/doctor/dashboard?queueLimit=50&diagnosticLimit=10', {
      headers: authHeaders(doctor),
    });
    const body = await response.text();
    if (!response.ok()) {
      throw new Error(`doctor dashboard failed (${response.status()}): ${body}`);
    }
    return JSON.parse(body) as DoctorDashboardResponse;
  }

  async function getExaminationQueue(): Promise<ExaminationQueueResponse> {
    const response = await api.get('/api/v1/reception/examination-queue?page=1&pageSize=100', {
      headers: authHeaders(reception),
    });
    const body = await response.text();
    if (!response.ok()) {
      throw new Error(`examination-queue failed (${response.status()}): ${body}`);
    }
    return JSON.parse(body) as ExaminationQueueResponse;
  }

  async function getDashboardSummary(): Promise<DashboardSummaryResponse> {
    const response = await api.get('/api/v1/reception/dashboard-summary', {
      headers: authHeaders(reception),
    });
    const body = await response.text();
    if (!response.ok()) {
      throw new Error(`dashboard-summary failed (${response.status()}): ${body}`);
    }
    return JSON.parse(body) as DashboardSummaryResponse;
  }

  async function getAppointmentDetail(appointmentId: string): Promise<AppointmentDetailResponse> {
    const response = await api.get(
      `/api/v1/reception/appointments/${encodeURIComponent(appointmentId)}`,
      { headers: authHeaders(reception) },
    );
    const body = await response.text();
    if (!response.ok()) {
      throw new Error(`appointment detail failed (${response.status()}): ${body}`);
    }
    return JSON.parse(body) as AppointmentDetailResponse;
  }
});

// --- module-level helpers --------------------------------------------------

async function login(api: APIRequestContext, email: string): Promise<LoginResponse> {
  const response = await api.post('/api/v1/auth/login', {
    data: { email, password: DEMO_PASSWORD },
  });
  const body = await response.text();
  if (!response.ok()) {
    throw new Error(`Login ${email} failed (${response.status()}): ${body}`);
  }
  return JSON.parse(body) as LoginResponse;
}

function authHeaders(session: LoginResponse): Record<string, string> {
  return { Authorization: `Bearer ${session.accessToken}` };
}

/** Seeds the Zustand persist shape plus the raw token keys read by the axios interceptor. */
async function seedSession(page: Page, session: LoginResponse): Promise<void> {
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
}

function vnIsoDate(instant: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(instant));
}

async function slotDateFromDb(pool: Pool, slotId: string): Promise<string> {
  const result = await pool.query<{ date_iso: string }>(
    `SELECT to_char(starts_at, 'YYYY-MM-DD') AS date_iso FROM examination_slots WHERE id = $1`,
    [Number(slotId)],
  );
  if (result.rowCount !== 1) throw new Error(`A-BATCH: slot ${slotId} not found.`);
  return result.rows[0].date_iso;
}

async function slotStartFromDb(pool: Pool, slotId: string): Promise<string> {
  const result = await pool.query<{ start_time: string }>(
    `SELECT to_char(starts_at, 'HH24:MI') AS start_time FROM examination_slots WHERE id = $1`,
    [Number(slotId)],
  );
  if (result.rowCount !== 1) throw new Error(`A-BATCH: slot ${slotId} not found.`);
  return result.rows[0].start_time;
}

/**
 * Mirrors ReceptionPatientSearchService.ComputeDashboardSummaryCoreAsync (today-scoped):
 * BOOKED/CONFIRMED appointments without an active Visit are "waiting check-in"; checked-in
 * visits in an active status are "in queue"; IN_PROGRESS is "in consultation".
 */
async function countWaitingCheckIn(pool: Pool, dateIso: string): Promise<number> {
  const result = await pool.query<{ count: string }>(
    `SELECT count(*)::text AS count
       FROM appointments a
       JOIN examination_slots s ON s.id = a.slot_id
      WHERE a.patient_id IS NOT NULL
        AND s.starts_at::date = $1::date
        AND upper(coalesce(a.status, 'BOOKED')) IN ('BOOKED', 'CONFIRMED')
        AND NOT EXISTS (
              SELECT 1 FROM visits v
               WHERE v.appointment_id = a.id
                 AND upper(coalesce(v.status, '')) NOT IN ('CANCELLED', 'NO_SHOW'))`,
    [dateIso],
  );
  return Number(result.rows[0].count);
}

async function countInQueue(pool: Pool, dateIso: string): Promise<number> {
  const result = await pool.query<{ count: string }>(
    `SELECT count(*)::text AS count
       FROM visits
      WHERE checked_in_at::date = $1::date
        AND upper(coalesce(status, '')) IN ('CHECKED_IN', 'WAITING', 'CALLED', 'RETURN_CONSULTATION')`,
    [dateIso],
  );
  return Number(result.rows[0].count);
}

async function countInConsultation(pool: Pool, dateIso: string): Promise<number> {
  const result = await pool.query<{ count: string }>(
    `SELECT count(*)::text AS count
       FROM visits
      WHERE checked_in_at::date = $1::date
        AND upper(coalesce(status, '')) = 'IN_PROGRESS'`,
    [dateIso],
  );
  return Number(result.rows[0].count);
}

async function countCompletedToday(pool: Pool, dateIso: string): Promise<number> {
  const result = await pool.query<{ count: string }>(
    `SELECT count(*)::text AS count
       FROM visits
      WHERE upper(coalesce(status, '')) = 'COMPLETED'
        AND completed_at::date = $1::date`,
    [dateIso],
  );
  return Number(result.rows[0].count);
}

async function removeStaleRows(pool: Pool): Promise<void> {
  const stale = await pool.query<{ id: string }>(
    `SELECT id FROM appointments WHERE reason_for_visit LIKE $1`,
    [`${REASON_MARKER}%`],
  );
  await removeRowsByIds(pool, stale.rows.map((row) => Number(row.id)));
}

async function removeRowsByIds(pool: Pool, appointmentIds: number[]): Promise<void> {
  if (appointmentIds.length === 0) return;
  await pool.query(
    `DELETE FROM notifications
      WHERE appointment_id = ANY($1::bigint[])
         OR visit_id IN (SELECT id FROM visits WHERE appointment_id = ANY($1::bigint[]))`,
    [appointmentIds],
  );
  await pool.query(
    `DELETE FROM payment_allocations
      WHERE visit_id IN (SELECT id FROM visits WHERE appointment_id = ANY($1::bigint[]))`,
    [appointmentIds],
  );
  await pool.query(
    `DELETE FROM payments
      WHERE visit_id IN (SELECT id FROM visits WHERE appointment_id = ANY($1::bigint[]))`,
    [appointmentIds],
  );
  await pool.query(
    `DELETE FROM visit_charges
      WHERE visit_id IN (SELECT id FROM visits WHERE appointment_id = ANY($1::bigint[]))`,
    [appointmentIds],
  );
  await pool.query(
    `DELETE FROM queue_entries
      WHERE appointment_id = ANY($1::bigint[])
         OR visit_id IN (SELECT id FROM visits WHERE appointment_id = ANY($1::bigint[]))`,
    [appointmentIds],
  );
  await pool.query(
    `DELETE FROM visits WHERE appointment_id = ANY($1::bigint[])`,
    [appointmentIds],
  );
  await pool.query(`DELETE FROM appointments WHERE id = ANY($1::bigint[])`, [appointmentIds]);
}

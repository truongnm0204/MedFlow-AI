import {
  expect,
  request as playwrightRequest,
  test,
  type APIRequestContext,
  type APIResponse,
  type Page,
} from '@playwright/test';
import type { Pool, PoolClient } from 'pg';

import { getSystemClock, resetDemoClock, setDemoClock } from '../fixtures/clock';
import { closeE2EPool, createE2EPool, markFeePaid } from '../fixtures/db';

/**
 * DEMO-03 — patient arrives LATE → reception check-in recovers the late arrival per Queue Policy.
 *
 * Documented backend behaviour this spec mirrors (do not invent a "recovery endpoint"; there is none):
 *
 *  - `CheckInScheduledPatientService.ActivateOrCreateExaminationQueueEntryAsync` calls
 *    `QueueArrivalClassifier.Classify(isScheduled, ScheduledAt, ArrivedAt, graceMinutes, ...)`.
 *    Inside the Queue Policy grace window (default 15 min) the class is `ON_TIME_OR_GRACE`; past it
 *    the class is `LATE`.
 *  - A LATE check-in is NOT rejected and NOT written off as NO_SHOW: the service still creates the
 *    visit + examination charge and enrolls a queue entry with `queueStatus = WAITING`,
 *    `presenceStatus = PRESENT` and a fresh, immutable public number.
 *  - `ExaminationQueueOrderingEngine.Evaluate` only sets `IsAppointmentProtected` when
 *    `effectiveArrivalClass != "LATE"`. A LATE scheduled entry therefore loses the old slot
 *    protection and is ordered in the normal tier behind due/on-time protected appointments — i.e.
 *    it is re-slotted into the next available gap instead of silently disappearing.
 *  - Arrival past the same-day recovery window is rejected: check-in only accepts the slot's own
 *    day (`Lịch hẹn đã quá ngày khám...`). The background no-show sweep
 *    (`AppointmentLifecycleProcessor`, every 10 min real time) may instead have recorded
 *    `NO_SHOW` ("Lịch hẹn đã được ghi nhận vắng mặt..."); both are accepted in the edge assertion.
 *
 * Selector note: the booking/reception flows have no data-testid for these screens. Every locator
 * below is a verified role/label/placeholder from `medflow-ai-frontend/src/features/reception` and
 * `.../appointment`; `#reasonForVisit` is the only id-scoped locator and it is a real form id.
 *
 * Run prerequisites: `medflow_e2e` is freshly built, the backend runs Development with
 * `DemoClock__Enabled=true`, and both servers are up. Playwright starts nothing.
 */

const API_URL = (process.env.E2E_API_URL ?? 'http://localhost:5168').replace(/\/+$/, '');
const DEMO_PASSWORD = 'Demo@12345';

const PATIENT1 = { email: 'patient01@medflow.test', code: 'PAT-0001', name: 'Nguyễn Văn An' };
const PATIENT2 = { email: 'patient02@medflow.test', code: 'PAT-0002', name: 'Trần Thị Bình' };
const RECEPTION = { email: 'reception01@medflow.test' };

/** Marker stored as `appointments.reason_for_visit`; lets beforeAll/afterAll clean only our rows. */
const REASON_MARKER = 'E2E DEMO-03 late arrival';

const CHECK_IN_DATA = {
  reasonForVisit: 'Đến muộn do kẹt xe trên đường tới viện',
  isIdentityVerified: true,
  isInsuranceVerified: false,
  priority: 'NORMAL',
};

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

interface BookingSlotDto {
  id: string;
  timeRange: string;
  shift: string;
  shiftLabel: string;
  status: string;
  remainingSlots: number;
  badgeText: string;
}

interface BookingDateDto {
  dateIso: string;
  status: string;
  remainingSlots: number;
  isToday: boolean;
}

interface AvailableSlotsResponse {
  dates: BookingDateDto[];
  morningSlots: BookingSlotDto[];
  afternoonSlots: BookingSlotDto[];
}

interface CreateAppointmentResponse {
  appointmentId: string;
  appointmentCode: string;
  queueNumber: string;
  status: string;
}

interface CheckInResponse {
  visitId: number;
  visitCode: string;
  ticketNo: string;
  queueNumber: number;
  queueNumberFormatted: string;
  queueStatus: string;
  presenceStatus: string;
  arrivalClass: string;
  appointmentId: number;
  appointmentCode: string;
  patientCode: string;
  patientName: string;
}

interface QueueEntryResponse {
  patientCode: string;
  patientName: string;
  queueNumber: number;
  ticketNo: string;
  servingOrder: number;
  status: string;
  presenceStatus: string;
  arrivalClass: string;
  isEligible?: boolean;
  isAppointmentProtected?: boolean;
}

interface QueueResponse {
  servicePoints: Array<{ entries: QueueEntryResponse[] }>;
}

test.describe.configure({ mode: 'serial' });

test.describe('DEMO-03 — late arrival → late recovery (Queue Policy)', () => {
  let pool: Pool;
  let api: APIRequestContext;
  let patient1: AuthSession;
  let patient2: AuthSession;
  let reception: AuthSession;

  let today: string;
  /** The shared, bookable slot both patients are booked into (same scheduled time). */
  let slotId: string;
  let slotStart: string;

  let appointment1Id: string;
  let appointment2Id: string;
  let checkIn1: CheckInResponse;
  let checkIn2: CheckInResponse;

  /** Every appointment this run created; cleaned up (with its visits/queue/payments) in afterAll. */
  const createdAppointmentIds: number[] = [];

  test.beforeAll(async () => {
    pool = createE2EPool();
    api = await playwrightRequest.newContext({ baseURL: API_URL });

    // The demo clock is forward-only and persists across runs. Reset to real time first so the
    // suite starts from the operator's fresh "today" even after an interrupted previous run.
    await resetDemoClock(api);
    const clock = await getSystemClock(api);
    today = vnDateFromUtc(clock.nowUtc);

    // A crashed earlier run may have left appointments/visits occupying today's slot capacity.
    // Only rows created by this spec (reason marker) are removed.
    await removeStaleDemo03Rows(pool);

    [patient1, patient2, reception] = await Promise.all([
      login(api, PATIENT1.email),
      login(api, PATIENT2.email),
      login(api, RECEPTION.email),
    ]);

    // `/available-slots` silently falls back to the next bookable date when the requested day is
    // exhausted (today's slots are all past once the real clock is late in the day). Its slots
    // then belong to that fallback date while `dateIso` still says today, and booking today 400s
    // ("khung giờ không khớp"). The effective date is not exposed, so resolve the chosen slot's
    // real date from the DB and book that.
    const probe = await fetchSlots(patient1, today);
    const candidate = [...probe.morningSlots, ...probe.afternoonSlots].find(
      (item) => item.status === 'AVAILABLE' && item.remainingSlots >= 2,
    );
    if (!candidate) {
      throw new Error(
        `DEMO-03: no bookable slot with capacity >= 2 for doctor 1 / service 1 on or after ${today}. ` +
          'The stack must be freshly seeded with future OPEN slots (see e2e/SURVEY.md §1.3).',
      );
    }
    slotId = candidate.id;
    slotStart = candidate.timeRange.split(' - ')[0].trim();
    // All later clock moves and bookings use the date that slot really belongs to.
    today = await getSlotDate(slotId);

    const created1 = await bookAppointment(patient1, '1', today, slotId);
    const created2 = await bookAppointment(patient2, '2', today, slotId);
    appointment1Id = created1.appointmentId;
    appointment2Id = created2.appointmentId;
    createdAppointmentIds.push(Number(appointment1Id), Number(appointment2Id));

    // Control entry: the on-time patient checks in exactly at slot start (inside grace), so the
    // queue board has a protected ON_TIME_OR_GRACE appointment to compare the late one against.
    await setDemoClock(`${today}T${slotStart}`, api);
    const onTimeCheckIn = await checkInViaApi(reception, appointment2Id, 200);
    checkIn2 = JSON.parse(await onTimeCheckIn.text()) as CheckInResponse;
  });

  test.afterAll(async () => {
    // Always restore the shared stack for the next scenario: real clock first, then our rows.
    // Then try to return to the documented demo base (08:30 VN); only possible while real time
    // is still before it, because the demo clock is forward-only outside `reset`.
    try {
      await resetDemoClock(api);
      const realClock = await getSystemClock(api);
      const demoBase = `${today}T08:30`;
      if (new Date(`${demoBase}:00+07:00`).getTime() >= new Date(realClock.nowUtc).getTime()) {
        await setDemoClock(demoBase, api);
      }
    } catch (error) {
      console.warn(`DEMO-03: demo clock restore failed: ${String(error)}`);
    }

    try {
      await removeDemo03Appointments(pool, createdAppointmentIds);
    } finally {
      await closeE2EPool(pool);
      await api.dispose();
    }
  });

  test('happy path: reception checks in a late appointment and the queue policy recovers it', async ({
    page,
  }) => {
    // 20 min after the shared slot start: beyond the default 15-minute Queue Policy grace.
    const lateClock = `${today}T${addMinutes(slotStart, 20)}`;
    await setDemoClock(lateClock, api);

    await openAs(page, reception);
    await page.goto('/reception/patients');
    await searchPatient(page, PATIENT1.code);

    const patientRow = page.getByRole('row').filter({ hasText: PATIENT1.code });
    await expect(patientRow).toBeVisible();
    await patientRow.getByRole('button', { name: 'Tiếp nhận' }).click();

    const dialog = page.getByRole('dialog', { name: 'Xác Nhận Check-in Lịch Hẹn Khám' });
    await expect(dialog).toBeVisible();
    // Real form id, no stable role/label wrapper beyond this.
    await dialog.locator('#reasonForVisit').fill(CHECK_IN_DATA.reasonForVisit);
    await dialog
      .getByRole('checkbox', { name: /Đã đối chiếu thông tin CCCD \/ VNeID trùng khớp/ })
      .check();
    // A3b: late arrival requires an explicit confirmation checkbox before submit.
    await dialog
      .getByRole('checkbox', { name: /Tôi xác nhận bệnh nhân đến muộn/ })
      .check();

    const checkInResponsePromise = page.waitForResponse(
      (response) =>
        response.url().includes('/api/v1/reception/appointments/') &&
        response.url().endsWith('/check-in') &&
        response.request().method() === 'POST',
    );
    await dialog.getByRole('button', { name: 'Xác nhận Check-in & Cấp STT' }).click();

    const checkInResponse = await checkInResponsePromise;
    const rawBody = await checkInResponse.text();
    expect(checkInResponse.status(), `check-in failed: ${rawBody}`).toBe(200);
    checkIn1 = JSON.parse(rawBody) as CheckInResponse;

    // Late arrival is recovered, not rejected or written off:
    expect(checkIn1.patientCode).toBe(PATIENT1.code);
    expect(checkIn1.arrivalClass).toBe('LATE');
    expect(checkIn1.queueStatus).toBe('WAITING');
    expect(checkIn1.presenceStatus).toBe('PRESENT');
    expect(checkIn1.queueNumber).toBeGreaterThan(checkIn2.queueNumber);

    // The reception shell hands a successfully checked-in visit to routing.
    await expect(page).toHaveURL(/\/reception\/routing\?visitId=/);

    // Queue Policy orders eligible entries; settle both examination fees so the late entry is a
    // real, callable candidate rather than a payment-blocked row (DB setup only, no SePay).
    const paid2 = await markFeePaid(pool, { visitCode: checkIn2.visitCode });
    const paid1 = await markFeePaid(pool, { visitCode: checkIn1.visitCode });
    expect(paid2.amount + paid1.amount).toBeGreaterThan(0);

    const queueResponsePromise = page.waitForResponse(
      (response) =>
        response.url().includes('/api/v1/reception/examination-queue') &&
        response.request().method() === 'GET',
    );
    await page.goto('/reception/queue');
    const queueResponse = await queueResponsePromise;
    expect(queueResponse.status()).toBe(200);
    const queue = (await queueResponse.json()) as QueueResponse;

    const allEntries = queue.servicePoints.flatMap((servicePoint) => servicePoint.entries);
    const lateEntry = allEntries.find((entry) => entry.patientCode === PATIENT1.code);
    const onTimeEntry = allEntries.find((entry) => entry.patientCode === PATIENT2.code);
    expect(lateEntry, 'late patient must still be on the queue board').toBeTruthy();
    expect(onTimeEntry, 'on-time control patient must be on the queue board').toBeTruthy();

    // POLICY: LATE loses old-slot protection but stays present/waiting and keeps its number.
    expect(lateEntry!.arrivalClass).toBe('LATE');
    expect(lateEntry!.status).toBe('WAITING');
    expect(lateEntry!.presenceStatus).toBe('PRESENT');
    expect(lateEntry!.isAppointmentProtected).toBe(false);
    expect(lateEntry!.isEligible).toBe(true);
    expect(lateEntry!.queueNumber).toBe(checkIn1.queueNumber);
    expect(lateEntry!.ticketNo).toBe(checkIn1.ticketNo);

    // The on-time control keeps protection and is re-slotted ahead of the late arrival.
    expect(onTimeEntry!.arrivalClass).toBe('ON_TIME_OR_GRACE');
    expect(onTimeEntry!.isAppointmentProtected).toBe(true);
    expect(lateEntry!.servingOrder).toBeGreaterThan(onTimeEntry!.servingOrder);

    // Same facts on the rendered queue board.
    const lateRow = page.getByRole('row').filter({ hasText: PATIENT1.code });
    await expect(lateRow).toBeVisible();
    await expect(lateRow.getByText('Đến muộn', { exact: true })).toBeVisible();
    await expect(lateRow.getByText('Mất bảo vệ giờ hẹn', { exact: true })).toBeVisible();
    await expect(lateRow.getByText('Đang chờ', { exact: true })).toBeVisible();
    await expect(lateRow.getByText('Có mặt', { exact: true })).toBeVisible();
    await expect(lateRow.getByText(checkIn1.ticketNo, { exact: true })).toBeVisible();
    await expect(lateRow.getByText(`#${lateEntry!.servingOrder}`, { exact: true })).toBeVisible();

    const onTimeRow = page.getByRole('row').filter({ hasText: PATIENT2.code });
    await expect(onTimeRow.getByText('Đúng giờ', { exact: true })).toBeVisible();
    await expect(onTimeRow.getByText(`#${onTimeEntry!.servingOrder}`, { exact: true })).toBeVisible();

    // The queue screen documents the exact policy the assertions above verify.
    await expect(
      page.getByRole('listitem').filter({
        hasText:
          /Bệnh nhân đến muộn ngoài thời gian ân hạn mất quyền bảo vệ khung giờ hẹn cũ/,
      }),
    ).toBeVisible();
  });

  test('edge: double check-in is blocked and the checked-in state is shown', async ({ page }) => {
    await openAs(page, reception);
    await page.goto('/reception/patients');
    await searchPatient(page, PATIENT1.code);

    const patientRow = page.getByRole('row').filter({ hasText: PATIENT1.code });
    await expect(patientRow.getByText('Đã check-in', { exact: true })).toBeVisible();
    await expect(patientRow.getByRole('button', { name: 'Tiếp nhận' })).toHaveCount(0);

    const response = await checkInViaApi(reception, appointment1Id, 409);
    expect(await problemDetail(response)).toContain('đã được check-in trước đó');
  });

  test('edge: an appointment scheduled for another day cannot be checked in today', async ({
    page,
  }) => {
    const future = await pickFutureDate(patient1, today);
    const futureAppointment = await bookAppointment(patient1, '1', future.dateIso, future.slotId);
    createdAppointmentIds.push(Number(futureAppointment.appointmentId));

    const response = await checkInViaApi(reception, futureAppointment.appointmentId, 409);
    expect(await problemDetail(response)).toContain('Chưa đến ngày hẹn khám');

    // The reception today-view only surfaces today's appointment; the future booking is not
    // offered for check-in there (same guard the API enforced above).
    await openAs(page, reception);
    await page.goto('/reception/patients');
    await searchPatient(page, PATIENT1.code);
    const patientRow = page.getByRole('row').filter({ hasText: PATIENT1.code });
    await expect(patientRow.getByText('Đã check-in', { exact: true })).toBeVisible();
    await expect(patientRow.getByRole('button', { name: 'Tiếp nhận' })).toHaveCount(0);
  });

  test('edge: arriving past the same-day recovery window is rejected', async () => {
    // The future appointment is now yesterday's appointment: beyond the same-day check-in window.
    const future = createdAppointmentIds[createdAppointmentIds.length - 1];
    const appointmentDate = await getAppointmentDate(future);
    await setDemoClock(`${addDays(appointmentDate, 1)}T09:00`, api);

    const response = await checkInViaApi(reception, String(future), 409);
    const detail = await problemDetail(response);
    // Documented policy outcomes: the same-day guard, or the background lifecycle sweep having
    // already marked the appointment NO_SHOW (runs every 10 real minutes).
    expect(detail).toMatch(/đã quá ngày khám|đã được ghi nhận vắng mặt/);
  });

  // --- helpers -------------------------------------------------------------

  async function fetchSlots(session: AuthSession, dateIso: string): Promise<AvailableSlotsResponse> {
    const response = await api.get(
      `/api/v1/appointments/available-slots?doctorId=1&serviceId=1&dateIso=${dateIso}`,
      { headers: authHeaders(session) },
    );
    const body = await response.text();
    if (!response.ok()) {
      throw new Error(`available-slots ${dateIso} failed (${response.status()}): ${body}`);
    }
    return JSON.parse(body) as AvailableSlotsResponse;
  }

  async function bookAppointment(
    session: AuthSession,
    patientId: string,
    dateIso: string,
    slot: string,
  ): Promise<CreateAppointmentResponse> {
    const response = await api.post('/api/v1/appointments', {
      headers: authHeaders(session),
      data: {
        mode: 'doctor',
        patientId,
        doctorId: '1',
        serviceId: '1',
        dateIso,
        slotOrShiftId: slot,
        symptomNote: REASON_MARKER,
      },
    });
    const body = await response.text();
    if (!response.ok()) {
      throw new Error(`booking ${dateIso}/${slot} failed (${response.status()}): ${body}`);
    }
    return JSON.parse(body) as CreateAppointmentResponse;
  }

  async function pickFutureDate(
    session: AuthSession,
    fromDate: string,
  ): Promise<{ dateIso: string; slotId: string }> {
    const todaySlots = await fetchSlots(session, fromDate);
    const futureDates = todaySlots.dates
      .filter((date) => date.dateIso > fromDate && date.status === 'AVAILABLE')
      .sort((left, right) => left.dateIso.localeCompare(right.dateIso));

    for (const date of futureDates) {
      const slots = await fetchSlots(session, date.dateIso);
      const candidate = [...slots.morningSlots, ...slots.afternoonSlots].find(
        (item) => item.status === 'AVAILABLE' && item.remainingSlots >= 1,
      );
      if (candidate) return { dateIso: date.dateIso, slotId: candidate.id };
    }

    throw new Error(`DEMO-03: no future bookable slot for doctor 1 / service 1 after ${fromDate}.`);
  }

  async function checkInViaApi(
    session: AuthSession,
    appointmentId: string,
    expectedStatus: number,
    data: Record<string, unknown> = {},
  ): Promise<APIResponse> {
    const response = await api.post(
      `/api/v1/reception/appointments/${appointmentId}/check-in`,
      { headers: authHeaders(session), data: { ...CHECK_IN_DATA, ...data } },
    );
    expect(response.status(), await response.text()).toBe(expectedStatus);
    return response;
  }

  async function getSlotDate(slotId: string): Promise<string> {
    const result = await pool.query<{ date_iso: string }>(
      `SELECT to_char(starts_at, 'YYYY-MM-DD') AS date_iso FROM examination_slots WHERE id = $1`,
      [Number(slotId)],
    );
    if (result.rowCount !== 1) {
      throw new Error(`DEMO-03: slot ${slotId} not found when resolving its date.`);
    }
    return result.rows[0].date_iso;
  }

  async function getAppointmentDate(appointmentId: number): Promise<string> {
    const result = await pool.query<{ date_iso: string }>(
      `SELECT to_char(s.starts_at, 'YYYY-MM-DD') AS date_iso
         FROM appointments a
         JOIN examination_slots s ON s.id = a.slot_id
        WHERE a.id = $1`,
      [appointmentId],
    );
    if (result.rowCount !== 1) {
      throw new Error(`DEMO-03: appointment ${appointmentId} not found.`);
    }
    return result.rows[0].date_iso;
  }
});

// --- module-level helpers --------------------------------------------------

async function login(api: APIRequestContext, email: string): Promise<AuthSession> {
  const response = await api.post('/api/v1/auth/login', {
    data: { email, password: DEMO_PASSWORD },
  });
  const body = await response.text();
  if (!response.ok()) {
    throw new Error(`Login ${email} failed (${response.status()}): ${body}`);
  }
  return JSON.parse(body) as AuthSession;
}

function authHeaders(session: AuthSession): Record<string, string> {
  return { Authorization: `Bearer ${session.accessToken}` };
}

/** ProblemDetails serialises Vietnamese as \uXXXX escapes; decode before asserting messages. */
async function problemDetail(response: APIResponse): Promise<string> {
  const text = await response.text();
  try {
    const parsed = JSON.parse(text) as { detail?: string; title?: string };
    return parsed.detail ?? parsed.title ?? text;
  } catch {
    return text;
  }
}

/** Seeds the Zustand persist shape plus the raw token keys read by the axios interceptor. */
async function openAs(page: Page, session: AuthSession): Promise<void> {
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

async function searchPatient(page: Page, query: string): Promise<void> {
  const responsePromise = page.waitForResponse(
    (response) =>
      response.url().includes('/api/v1/reception/patients/search') &&
      response.url().includes(`query=${encodeURIComponent(query)}`) &&
      response.status() === 200,
  );
  await page
    .getByPlaceholder(/Tra cứu theo Mã BN \(BN-\.\.\.\), Số CCCD, Số điện thoại hoặc Họ tên bệnh nhân/)
    .fill(query);
  await responsePromise;
}

function vnDateFromUtc(iso: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(iso));
}

function addDays(dateIso: string, days: number): string {
  const date = new Date(`${dateIso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function addMinutes(hhmm: string, minutes: number): string {
  const [hours, mins] = hhmm.split(':').map(Number);
  const total = hours * 60 + mins + minutes;
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

/**
 * Deletes only rows created by this spec (appointments whose reason is REASON_MARKER) together
 * with their visits, queue entries, charges and DB-inserted payments, freeing today's slot
 * capacity for the next run.
 */
async function removeStaleDemo03Rows(pool: Pool): Promise<void> {
  const stale = await pool.query<{ id: string }>(
    `SELECT id FROM appointments WHERE reason_for_visit = $1`,
    [REASON_MARKER],
  );
  const ids = stale.rows.map((row) => Number(row.id));
  await removeDemo03Appointments(pool, ids);
}

async function removeDemo03Appointments(pool: Pool, appointmentIds: number[]): Promise<void> {
  if (appointmentIds.length === 0) return;
  const client: PoolClient = await pool.connect();
  try {
    await client.query('BEGIN');
    const visits = await client.query<{ id: string }>(
      `SELECT id FROM visits WHERE appointment_id = ANY($1::bigint[])`,
      [appointmentIds],
    );
    const visitIds = visits.rows.map((row) => Number(row.id));

    await client.query(
      `DELETE FROM notifications
        WHERE appointment_id = ANY($1::bigint[]) OR visit_id = ANY($2::bigint[])`,
      [appointmentIds, visitIds],
    );
    await client.query(`DELETE FROM payment_allocations WHERE visit_id = ANY($1::bigint[])`, [
      visitIds,
    ]);
    await client.query(`DELETE FROM payments WHERE visit_id = ANY($1::bigint[])`, [visitIds]);
    await client.query(`DELETE FROM visit_charges WHERE visit_id = ANY($1::bigint[])`, [visitIds]);
    await client.query(
      `DELETE FROM queue_entries
        WHERE appointment_id = ANY($1::bigint[]) OR visit_id = ANY($2::bigint[])`,
      [appointmentIds, visitIds],
    );
    await client.query(`DELETE FROM visits WHERE id = ANY($1::bigint[])`, [visitIds]);
    await client.query(`DELETE FROM appointments WHERE id = ANY($1::bigint[])`, [appointmentIds]);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

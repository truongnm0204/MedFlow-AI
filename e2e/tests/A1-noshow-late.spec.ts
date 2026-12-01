import {
  expect,
  request as playwrightRequest,
  test,
  type APIRequestContext,
  type APIResponse,
} from '@playwright/test';
import type { Pool, PoolClient } from 'pg';

import { getSystemClock, resetDemoClock, setDemoClock } from '../fixtures/clock';
import { closeE2EPool, createE2EPool } from '../fixtures/db';

/**
 * A1 — automated NO_SHOW finalization + APPOINTMENT_LATE notification.
 *
 * Verified product contracts (develop 9d87db4, "Merge A1 queue no-show + late notification"):
 *  - `AppointmentLifecycleProcessor` is a `BackgroundService` with `PeriodicTimer`, interval
 *    `ScheduleJobs:LifecycleIntervalMinutes` (default 10, clamped to a 1-minute minimum) read
 *    ONCE at startup. There is no HTTP trigger.
 *  - Its `TimeProvider` is the unkeyed business clock, which `Program.cs` replaces with
 *    `DemoTimeProvider` in Development + DemoClock:Enabled. Advancing the demo clock changes
 *    the sweep's `nowLocal`, but the tick itself stays on real time (one per configured minute).
 *  - Late: while BOOKED/CONFIRMED, `nowLocal > slot.starts_at + queue grace (15m)` and
 *    `nowLocal < slot.ends_at`, and no visit/active queue entry exists, it inserts ONE
 *    `APPOINTMENT_LATE` row (idempotency `appt-late:<appointment>:<slot>`; ON CONFLICT DO NOTHING).
 *  - NO_SHOW: once `nowLocal > slot.ends_at` (no extra grace in A1), BOOKED/CONFIRMED without a
 *    visit/active queue entry flips to `NO_SHOW`, writes `APPOINTMENT_AUTO_NO_SHOW` audit + one
 *    `APPOINTMENT_NO_SHOW` notification. Check-in does NOT re-check ends_at; it only reads the
 *    stored status, so the sweep must have run first: `[APPOINTMENT_NO_SHOW] ...`.
 *
 * Timing strategy: both runners set `ScheduleJobs__LifecycleIntervalMinutes=1` for this lane, so
 * each sweep tick is at most ~60s of real time. Every wait is `expect.poll` against a DB fact
 * that only a completed cycle can produce; the dedup assertion is anchored to a *second* cycle
 * proven by the no-show flip of a helper appointment (its slot ends 2 minutes before the
 * dedup clock move), so no fixed sleep is used.
 *
 * Self-seeding: books two appointments on the earliest doctor-1 slot > 3h ahead (capacity 3) and
 * inserts one helper slot whose ends_at sits between the two clock moves. Only *_e2e DB access
 * (fixtures refuse medflow_db). Serial; restores clock, room capacity and its rows in afterAll.
 */

const API_URL = (process.env.E2E_API_URL ?? 'http://localhost:5168').replace(/\/+$/, '');
const DEMO_PASSWORD = 'Demo@12345';

const PATIENT1 = { email: 'patient01@medflow.test', code: 'PAT-0001' };
const PATIENT2 = { email: 'patient02@medflow.test', code: 'PAT-0002' };
const RECEPTION = { email: 'reception01@medflow.test' };

/** Stored as `appointments.reason_for_visit` / `visits.reason_for_visit` for targeted cleanup. */
const REASON_MARKER = 'E2E A1 no-show late';
/** One sweep interval is 1 real minute here; allow the cycle plus its DB work. */
const SWEEP_TIMEOUT_MS = 90_000;

const CHECK_IN_DATA = {
  reasonForVisit: 'E2E A1 đến muộn trong khung giờ',
  isIdentityVerified: true,
  isInsuranceVerified: false,
  priority: 'NORMAL',
};

const WALK_IN_DEPARTMENT_ID = '2'; // GI department seeded for service 1 (same ids BF-05 uses)
const WALK_IN_SERVICE_ID = '1';
const WALK_IN_DOCTOR_ID = '1';
const WALK_IN_ROOM_ID = '1';

interface AuthSession {
  accessToken: string;
  refreshToken: string;
  user: { id: number; email: string; roles: string[]; patientCode: string | null };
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
  appointmentStatus: string;
  patientCode: string;
}

interface CreateWalkInResponse {
  visitId: number;
  visitCode: string;
  ticketNo: string;
  queueNumber: number;
  queueStatus: string;
  presenceStatus: string;
  visitType: string;
  patientId: number;
  patientCode: string;
}

interface SlotRow {
  id: string;
  dateIso: string;
  startTime: string;
  endTime: string;
}

interface LateNotificationRow {
  id: string;
  notification_type: string;
  idempotency_key: string | null;
  subject: string | null;
  body: string | null;
  created_at: Date | string;
}

interface ProblemDetails {
  status?: number;
  title?: string;
  detail?: string;
  code?: string;
}

test.describe.configure({ mode: 'serial', timeout: 300_000 });

test.describe('A1 — NO_SHOW sweep and APPOINTMENT_LATE notification', () => {
  let pool: Pool;
  let api: APIRequestContext;
  let patient1: AuthSession;
  let patient2: AuthSession;
  let reception: AuthSession;

  /** Main examination slot (30 min): late sweep, dedup and successful check-in happen inside it. */
  let mainSlot: SlotRow;
  let lateAppointmentId: number;
  let lateAppointmentCode: string;
  /** Helper slot whose ends_at lands between the two clock moves; its flip proves a 2nd cycle. */
  let helperSlotId: string;
  let noShowAppointmentId: number;

  let originalRoomCapacity: number;

  test.beforeAll(async () => {
    pool = createE2EPool();
    api = await playwrightRequest.newContext({ baseURL: API_URL });

    // Fresh stack per lane; reset is safe after any interrupted run.
    await resetDemoClock(api);
    const clock = await getSystemClock(api);
    const nowLocal = vnLocalFromUtc(clock.nowUtc);

    await removeStaleRows(pool);

    [patient1, patient2, reception] = await Promise.all([
      login(api, PATIENT1.email),
      login(api, PATIENT2.email),
      login(api, RECEPTION.email),
    ]);

    // Earliest OPEN doctor-1 slot that still respects the default 2h booking lead (3h margin).
    const slot = await pool.query<SlotRow>(
      `SELECT es.id::text AS id,
              to_char(es.starts_at, 'YYYY-MM-DD') AS "dateIso",
              to_char(es.starts_at, 'HH24:MI') AS "startTime",
              to_char(es.ends_at, 'HH24:MI') AS "endTime"
         FROM examination_slots es
        WHERE es.doctor_id = 1
          AND es.service_id = 1
          AND es.status = 'OPEN'
          AND es.starts_at > ($1::timestamp + interval '3 hours')
          AND (SELECT count(*) FROM appointments a
                WHERE a.slot_id = es.id
                  AND upper(coalesce(a.status, '')) <> 'CANCELLED') < es.capacity
        ORDER BY es.starts_at
        LIMIT 1`,
      [nowLocal],
    );
    if (slot.rowCount !== 1) {
      throw new Error(`A1: no bookable doctor-1 slot > 3h after ${nowLocal}. Fresh seed required.`);
    }
    mainSlot = slot.rows[0];

    // Helper slot overlaps the same 30 minutes but ends 12 minutes after main starts:
    //   +16m (first clock move) -> helper is still inside its slot (late, not yet NO_SHOW)
    //   +20m (second clock move) -> helper ends_at is already past -> the sweep NO_SHOWs it,
    // proving a second cycle ran while the main appointment was re-evaluated for dedup.
    const helper = await pool.query<{ id: string }>(
      `INSERT INTO examination_slots
         (service_id, doctor_id, room_id, starts_at, ends_at, capacity, status)
       VALUES (1, 1, 1,
               timestamp '${mainSlot.dateIso} ${mainSlot.startTime}' - interval '12 minutes',
               timestamp '${mainSlot.dateIso} ${mainSlot.startTime}' + interval '18 minutes',
               1, 'OPEN')
       RETURNING id::text AS id`,
    );
    helperSlotId = helper.rows[0].id;

    // One checked-in visit + one walk-in share room 1 during this run; lift the demo cap and
    // restore it in afterAll (same fixture approach as BF-05).
    const room = await pool.query<{ capacity: number }>(
      `SELECT capacity FROM hospital_rooms WHERE id = ${WALK_IN_ROOM_ID}`,
    );
    originalRoomCapacity = room.rows[0]?.capacity ?? 2;
    await pool.query(`UPDATE hospital_rooms SET capacity = 10 WHERE id = $1`, [
      Number(WALK_IN_ROOM_ID),
    ]);

    // No-show appointment: patient 1 into the helper slot (never checked in).
    const noShowBooking = await bookAppointment(
      patient1,
      '1',
      mainSlot.dateIso,
      helperSlotId,
    );
    noShowAppointmentId = Number(noShowBooking.appointmentId);

    // Late appointment: patient 2 into the main slot (checked in after the late sweep).
    const lateBooking = await bookAppointment(patient2, '2', mainSlot.dateIso, mainSlot.id);
    lateAppointmentId = Number(lateBooking.appointmentId);
    lateAppointmentCode = lateBooking.appointmentCode;
  });

  test.afterAll(async () => {
    try {
      await resetDemoClock(api);
      const realClock = await getSystemClock(api);
      const demoBase = `${mainSlot.dateIso}T08:30`;
      if (new Date(`${demoBase}:00+07:00`).getTime() >= new Date(realClock.nowUtc).getTime()) {
        await setDemoClock(demoBase, api);
      }
    } catch (error) {
      console.warn(`A1: demo clock restore failed: ${String(error)}`);
    }

    try {
      await pool.query(`UPDATE hospital_rooms SET capacity = $1 WHERE id = $2`, [
        originalRoomCapacity,
        Number(WALK_IN_ROOM_ID),
      ]);
      await removeSpecRows(pool, [noShowAppointmentId, lateAppointmentId], helperSlotId);
    } finally {
      await closeE2EPool(pool);
      await api.dispose();
    }
  });

  test('APPOINTMENT_LATE fires exactly once, survives a second sweep, and late check-in keeps its STT', async () => {
    test.info().annotations.push({
      type: 'mechanism',
      description:
        'ScheduleJobs:LifecycleIntervalMinutes=1 for this lane; two proved sweep ticks via DB facts.',
    });

    // --- cycle 1: starts_at + 16m is past the 15m queue grace, still 14m before ends_at. -------
    await setDemoClock(`${mainSlot.dateIso}T${addMinutes(mainSlot.startTime, 16)}`, api);

    let lateRow: LateNotificationRow | null = null;
    await expect
      .poll(
        async () => {
          const rows = await lateNotifications(pool, lateAppointmentId);
          lateRow = rows[0] ?? null;
          return rows.length;
        },
        { timeout: SWEEP_TIMEOUT_MS, intervals: [1_000, 2_000, 3_000] },
      )
      .toBe(1);
    expect(lateRow).not.toBeNull();

    expect(lateRow!.notification_type).toBe('APPOINTMENT_LATE');
    expect(lateRow!.idempotency_key).toBe(`appt-late:${lateAppointmentId}:${Number(mainSlot.id)}`);
    expect(lateRow!.subject).toContain(lateAppointmentCode);
    // The composer's deadline reference is the slot's ends_at wall clock.
    expect(lateRow!.body).toContain(`trước ${mainSlot.endTime}`);
    expect(await lateNotifications(pool, lateAppointmentId)).toHaveLength(1);

    // --- cycle 2: still inside the main slot; helper slot has now ended. ----------------------
    // The main late row must not be duplicated, and the helper's NO_SHOW is the observable
    // proof that the late phase of a *second* cycle already ran.
    await setDemoClock(`${mainSlot.dateIso}T${addMinutes(mainSlot.startTime, 20)}`, api);
    await expect
      .poll(async () => appointmentStatus(pool, noShowAppointmentId), {
        timeout: SWEEP_TIMEOUT_MS,
        intervals: [1_000, 2_000, 3_000],
      })
      .toBe('NO_SHOW');

    const afterSecondSweep = await lateNotifications(pool, lateAppointmentId);
    expect(afterSecondSweep).toHaveLength(1);
    expect(new Date(afterSecondSweep[0].created_at).toISOString()).toBe(
      new Date(lateRow!.created_at).toISOString(),
    );

    // --- late check-in is accepted and keeps the number allocated for its queue entry. --------
    const response = await checkInViaApi(reception, lateAppointmentId, 200);
    const checkIn = (await response.json()) as CheckInResponse;
    expect(checkIn.appointmentId).toBe(lateAppointmentId);
    expect(checkIn.patientCode).toBe(PATIENT2.code);
    expect(checkIn.arrivalClass).toBe('LATE');
    expect(checkIn.queueStatus).toBe('WAITING');
    expect(checkIn.presenceStatus).toBe('PRESENT');
    expect(checkIn.appointmentStatus).toBe('CHECKED_IN');
    expect(checkIn.ticketNo).toBe(`A${String(checkIn.queueNumber).padStart(3, '0')}`);

    const entries = await pool.query<{
      id: string;
      queue_number: number;
      arrival_class: string;
      presence_status: string;
      status: string;
      scheduled_at: string;
    }>(
      `SELECT id::text, queue_number, arrival_class, presence_status, status,
              to_char(scheduled_at, 'HH24:MI') AS scheduled_at
         FROM queue_entries
        WHERE appointment_id = $1
          AND upper(coalesce(status, '')) <> 'CANCELLED'`,
      [lateAppointmentId],
    );
    expect(entries.rowCount, 'exactly one examination queue entry for the appointment').toBe(1);
    expect(entries.rows[0].queue_number).toBe(checkIn.queueNumber);
    expect(entries.rows[0].arrival_class).toBe('LATE');
    expect(entries.rows[0].presence_status).toBe('PRESENT');
    expect(entries.rows[0].status).toBe('WAITING');
    expect(entries.rows[0].scheduled_at).toBe(mainSlot.startTime);
    // The next sweep ignores a checked-in appointment: the allocation is not renumbered.
    expect(await appointmentStatus(pool, lateAppointmentId)).toBe('CHECKED_IN');
  });

  test('check-in after ends_at is blocked with APPOINTMENT_NO_SHOW and creates no visit', async () => {
    // The second cycle of the previous test already flipped the helper appointment.
    expect(await appointmentStatus(pool, noShowAppointmentId)).toBe('NO_SHOW');

    const noShowNotifications = await pool.query<{ count: number }>(
      `SELECT count(*)::int AS count
         FROM notifications
        WHERE appointment_id = $1
          AND notification_type = 'APPOINTMENT_NO_SHOW'`,
      [noShowAppointmentId],
    );
    expect(noShowNotifications.rows[0].count).toBe(1);

    const response = await checkInViaApi(reception, noShowAppointmentId, 409);
    const body = (await response.json()) as ProblemDetails;
    expect(body.code).toBe('APPOINTMENT_NO_SHOW');
    expect(body.detail).toContain('[APPOINTMENT_NO_SHOW]');
    expect(body.detail).toContain('đã được ghi nhận vắng mặt');
    // Server-side guidance for the reception flow (the FE renders this text).
    expect(body.detail).toContain('lượt khám vãng lai');
    expect(body.detail).toContain('đặt lịch mới');

    const visits = await pool.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM visits WHERE appointment_id = $1`,
      [noShowAppointmentId],
    );
    expect(visits.rows[0].count).toBe(0);
    const queues = await pool.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM queue_entries WHERE appointment_id = $1`,
      [noShowAppointmentId],
    );
    expect(queues.rows[0].count).toBe(0);
    expect(await appointmentStatus(pool, noShowAppointmentId)).toBe('NO_SHOW');
  });

  test('walk-in for the same patient succeeds after the NO_SHOW appointment', async () => {
    const response = await api.post('/api/v1/reception/visits/walk-in', {
      headers: authHeaders(reception),
      data: {
        PatientCode: PATIENT1.code,
        DepartmentId: WALK_IN_DEPARTMENT_ID,
        ServiceId: WALK_IN_SERVICE_ID,
        ReasonForVisit: REASON_MARKER,
        Priority: 'NORMAL',
        PaymentMethod: 'CASHIER',
        IsIdentityVerified: true,
        DoctorId: WALK_IN_DOCTOR_ID,
        ExaminationRoomId: WALK_IN_ROOM_ID,
      },
    });
    const raw = await response.text();
    expect(response.status(), raw).toBe(201);
    const walkIn = JSON.parse(raw) as CreateWalkInResponse;
    expect(walkIn.visitId).toBeGreaterThan(0);
    expect(walkIn.visitCode).toMatch(/^VIS-\d{6}-\d{4}$/);
    expect(walkIn.patientCode).toBe(PATIENT1.code);
    expect(walkIn.visitType).toBe('WALK_IN');
    expect(walkIn.queueStatus).toBe('WAITING');
    expect(walkIn.presenceStatus).toBe('PRESENT');

    const visit = await pool.query<{ patient_id: string; appointment_id: string | null; status: string }>(
      `SELECT patient_id::text, appointment_id::text, status FROM visits WHERE id = $1`,
      [walkIn.visitId],
    );
    expect(visit.rowCount).toBe(1);
    expect(Number(visit.rows[0].patient_id)).toBe(Number(patient1.user.id));
    expect(visit.rows[0].appointment_id).toBeNull();
    expect(visit.rows[0].status).toBe('WAITING');

    const entry = await pool.query<{ queue_number: number; status: string; visit_id: string }>(
      `SELECT queue_number, status, visit_id::text
         FROM queue_entries
        WHERE visit_id = $1
          AND upper(coalesce(status, '')) <> 'CANCELLED'`,
      [walkIn.visitId],
    );
    expect(entry.rowCount).toBe(1);
    expect(entry.rows[0].queue_number).toBe(walkIn.queueNumber);
    expect(entry.rows[0].status).toBe('WAITING');
    expect(Number(entry.rows[0].visit_id)).toBe(walkIn.visitId);

    // The original appointment stays NO_SHOW; the walk-in is a separate visit, not a revival.
    expect(await appointmentStatus(pool, noShowAppointmentId)).toBe('NO_SHOW');
  });

  // --- helpers -------------------------------------------------------------

  async function bookAppointment(
    session: AuthSession,
    patientId: string,
    dateIso: string,
    slotId: string,
  ): Promise<CreateAppointmentResponse> {
    const response = await api.post('/api/v1/appointments', {
      headers: authHeaders(session),
      data: {
        mode: 'doctor',
        patientId,
        doctorId: WALK_IN_DOCTOR_ID,
        serviceId: WALK_IN_SERVICE_ID,
        dateIso,
        slotOrShiftId: slotId,
        symptomNote: REASON_MARKER,
      },
    });
    const body = await response.text();
    if (!response.ok()) {
      throw new Error(`A1 booking slot ${slotId} (${dateIso}) failed (${response.status()}): ${body}`);
    }
    return JSON.parse(body) as CreateAppointmentResponse;
  }

  async function checkInViaApi(
    session: AuthSession,
    appointmentId: number,
    expectedStatus: number,
  ): Promise<APIResponse> {
    const response = await api.post(
      `/api/v1/reception/appointments/${appointmentId}/check-in`,
      { headers: authHeaders(session), data: CHECK_IN_DATA },
    );
    if (response.status() !== expectedStatus) {
      throw new Error(
        `A1 check-in ${appointmentId} expected ${expectedStatus}: ${response.status()} ${await response.text()}`,
      );
    }
    return response;
  }

  async function lateNotifications(
    db: Pool,
    appointmentId: number,
  ): Promise<LateNotificationRow[]> {
    const result = await db.query<LateNotificationRow>(
      `SELECT id::text, notification_type, idempotency_key, subject, body, created_at
         FROM notifications
        WHERE appointment_id = $1
          AND notification_type = 'APPOINTMENT_LATE'
          AND (status IS NULL OR status <> 'CANCELLED')
        ORDER BY id`,
      [appointmentId],
    );
    return result.rows;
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

async function appointmentStatus(pool: Pool, appointmentId: number): Promise<string> {
  const result = await pool.query<{ status: string }>(
    `SELECT status FROM appointments WHERE id = $1`,
    [appointmentId],
  );
  return result.rows[0]?.status ?? '';
}

/** VN wall clock "yyyy-MM-ddTHH:mm" from an ISO UTC timestamp. */
function vnLocalFromUtc(iso: string): string {
  const parts = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(iso));
  return parts.replace(' ', 'T');
}

function addMinutes(hhmm: string, minutes: number): string {
  const [hours, mins] = hhmm.split(':').map(Number);
  const total = hours * 60 + mins + minutes;
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

async function removeStaleRows(pool: Pool): Promise<void> {
  const stale = await pool.query<{ id: string }>(
    `SELECT id FROM appointments WHERE reason_for_visit = $1`,
    [REASON_MARKER],
  );
  const appointmentIds = stale.rows.map((row) => Number(row.id));
  await removeSpecRows(pool, appointmentIds, null);
  // A crashed run may also have left the helper slot behind (booked or not).
  await pool.query(
    `DELETE FROM examination_slots
      WHERE doctor_id = 1 AND service_id = 1 AND room_id = 1
        AND capacity = 1 AND status = 'OPEN'
        AND NOT EXISTS (SELECT 1 FROM appointments a WHERE a.slot_id = examination_slots.id)`,
  );
}

/**
 * Deletes only this spec's rows: its appointments (and their visits/queue entries/charges),
 * the walk-in visit, and the helper slot. The helper slot is matched by id when known.
 */
async function removeSpecRows(
  pool: Pool,
  appointmentIds: number[],
  helperSlotId: string | null,
): Promise<void> {
  const client: PoolClient = await pool.connect();
  try {
    await client.query('BEGIN');
    const visits = appointmentIds.length
      ? await client.query<{ id: string }>(
          `SELECT id FROM visits WHERE appointment_id = ANY($1::bigint[])`,
          [appointmentIds],
        )
      : { rows: [] as Array<{ id: string }> };
    const visitIds = visits.rows.map((row) => Number(row.id));

    const walkIn = await client.query<{ id: string }>(
      `SELECT id FROM visits
        WHERE reason_for_visit = $1
          AND appointment_id IS NULL`,
      [REASON_MARKER],
    );
    const walkInVisitIds = walkIn.rows.map((row) => Number(row.id));
    const allVisitIds = [...new Set([...visitIds, ...walkInVisitIds])];

    await client.query(
      `DELETE FROM notifications
        WHERE appointment_id = ANY($1::bigint[]) OR visit_id = ANY($2::bigint[])`,
      [appointmentIds, allVisitIds],
    );
    await client.query(`DELETE FROM payment_allocations WHERE visit_id = ANY($1::bigint[])`, [
      allVisitIds,
    ]);
    await client.query(`DELETE FROM payments WHERE visit_id = ANY($1::bigint[])`, [allVisitIds]);
    await client.query(`DELETE FROM visit_charges WHERE visit_id = ANY($1::bigint[])`, [
      allVisitIds,
    ]);
    await client.query(
      `DELETE FROM queue_entries
        WHERE appointment_id = ANY($1::bigint[]) OR visit_id = ANY($2::bigint[])`,
      [appointmentIds, allVisitIds],
    );
    await client.query(`DELETE FROM visits WHERE id = ANY($1::bigint[])`, [allVisitIds]);
    await client.query(`DELETE FROM appointments WHERE id = ANY($1::bigint[])`, [appointmentIds]);

    if (helperSlotId) {
      await client.query(`DELETE FROM examination_slots WHERE id = $1`, [Number(helperSlotId)]);
    } else {
      await client.query(
        `DELETE FROM examination_slots
          WHERE doctor_id = 1 AND service_id = 1 AND room_id = 1
            AND capacity = 1 AND status = 'OPEN'
            AND NOT EXISTS (SELECT 1 FROM appointments a WHERE a.slot_id = examination_slots.id)`,
      );
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

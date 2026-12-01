import {
  expect,
  request as playwrightRequest,
  test,
  type APIRequestContext,
  type APIResponse,
} from '@playwright/test';
import type { Pool } from 'pg';

import { getSystemClock, setDemoClock } from '../fixtures/clock';
import { closeE2EPool, createE2EPool, markFamilyMemberVerified } from '../fixtures/db';

/**
 * BF-01 — Appointment acceptance criteria (Business Baseline V1, mục XIII #1-#5).
 *
 * API + DB level only: patient self-service booking is an API flow and every criterion below is a
 * backend invariant (slot capacity, failed-reschedule atomicity, slot release, no deposit ledger
 * row, reminder window + no-show guard). No UI drive is needed or claimed here.
 *
 * Contracts verified against (do not re-derive in tests):
 *  - `AppointmentBookingRules.EnsureSlotHasCapacityAsync` counts every appointment whose status is
 *    not CANCELLED; `available-slots` reports `remainingSlots = capacity - booked(non-cancelled)`.
 *  - `AppointmentRescheduleService` cancels the old row and inserts a replacement only after the
 *    target slot is validated; any 4xx leaves the original row untouched.
 *  - `AppointmentCancelService` sets `appointments.status = CANCELLED`, which the capacity count
 *    and `available-slots` ignore, so the slot frees up by exactly one.
 *  - `AppointmentBookingService.CreateAsync` writes only the appointment + booked notification —
 *    no visit, no `visit_charges`, no `payments` row (V1 has no deposit concept at all).
 *  - `AppointmentLifecycleProcessor` (background, every `ScheduleJobs:LifecycleIntervalMinutes` =
 *    10 real minutes) is the only creator of APPOINTMENT_REMINDER / APPOINTMENT_NO_SHOW rows. It
 *    is not triggerable over HTTP — see test 5 for what is asserted instead, and why.
 *
 * Patients: only patient01/patient02 exist as user accounts, but a slot holds 3. Distinct
 * bookable patients are produced the product-supported way: patient01 adds verified family
 * members (`POST /api/v1/patients/me/family-members` + `markFamilyMemberVerified`), so the
 * capacity test books three *different* patients into one slot instead of weakening the guard.
 *
 * Self-seeding; serial; independent of other specs (uses a dedicated reason marker and member
 * name prefix for cleanup, restores the demo clock in afterAll).
 */

const API_URL = (process.env.E2E_API_URL ?? 'http://localhost:5168').replace(/\/+$/, '');
const DEMO_PASSWORD = 'Demo@12345';

/** Demo baseline date; must match run-all.ps1 / run-e2e-isolated.ps1 `-StartAt`. */
const BASE_CLOCK = '2026-12-01T08:30';

const PATIENT1 = { email: 'patient01@medflow.test', code: 'PAT-0001' };
const PATIENT2 = { email: 'patient02@medflow.test', code: 'PAT-0002' };
const RECEPTION = { email: 'reception01@medflow.test' };

/** Stored as `appointments.reason_for_visit`; cleanup deletes only rows carrying this marker. */
const REASON_MARKER = 'E2E BF01 appointments';
/** Family members created by this spec are named with this prefix (letters only — name rule). */
const MEMBER_NAME_PREFIX = 'Nguyen Van Bf';
const MEMBER_CCCD_PREFIX = '0990000';

const CHECK_IN_DATA = {
  reasonForVisit: 'E2E BF01 kiểm tra chặng chặn check-in sau ngày hẹn',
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
  };
}

interface BookingSlotDto {
  id: string;
  timeRange: string;
  shift: string;
  status: string;
  remainingSlots: number;
}

interface BookingDateDto {
  dateIso: string;
  status: string;
  remainingSlots: number;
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

interface AppointmentDetail {
  id: string;
  appointmentCode: string;
  patientId: string;
  scheduledDate: string;
  scheduledTimeRange: string;
  status: string;
}

interface FamilyMemberRow {
  memberPatientId: number;
  isPrimaryAccount: boolean;
}

interface AppointmentReminder {
  appointmentId: string;
  appointmentCode: string;
  hoursRemaining: number;
  urgency: string;
}

interface NotificationFeed {
  activeReminder: AppointmentReminder | null;
}

interface SlotInfo {
  dateIso: string;
  startLocal: string;
  capacity: number;
}

interface ChosenSlot extends SlotInfo {
  slotId: string;
  timeRange: string;
  remainingSlots: number;
}

test.describe.configure({ mode: 'serial' });

test.describe('BF-01 — appointment capacity, reschedule, cancel, deposit, reminder/no-show', () => {
  let pool: Pool;
  let api: APIRequestContext;

  let patient01: AuthSession;
  let patient02: AuthSession;
  let reception: AuthSession;
  let patient01SelfId: number;
  let patient02SelfId: number;

  let today: string;
  /** memberPatientId per verified family member created by this spec (A..H). */
  const members: Record<string, number> = {};

  test.beforeAll(async () => {
    pool = createE2EPool();
    api = await playwrightRequest.newContext({ baseURL: API_URL });

    // Deterministic business date regardless of what an earlier (interrupted) run left behind.
    await setDemoClock(BASE_CLOCK, api);
    const clock = await getSystemClock(api);
    expect(clock.isDemo, 'demo clock must be enabled for BF-01 date determinism').toBe(true);
    today = vnLocalFromUtc(clock.nowUtc).slice(0, 10);

    await removeSpecRows();

    [patient01, patient02, reception] = await Promise.all([
      login(api, PATIENT1.email),
      login(api, PATIENT2.email),
      login(api, RECEPTION.email),
    ]);

    patient01SelfId = await loadSelfPatientId(patient01);
    patient02SelfId = await loadSelfPatientId(patient02);

    // Verified family members give us as many distinct bookable patients as a slot's capacity.
    for (const label of ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H']) {
      members[label] = await createVerifiedMember(label);
    }
  });

  test.afterAll(async () => {
    try {
      // Keep the shared stack at the documented demo base for whichever spec runs next.
      await setDemoClock(BASE_CLOCK, api);
    } catch (error) {
      console.warn(`BF-01: demo clock restore failed: ${String(error)}`);
    }

    try {
      await removeSpecRows();
    } catch (error) {
      console.warn(`BF-01: cleanup failed: ${String(error)}`);
    } finally {
      await closeE2EPool(pool);
      try {
        await api.dispose();
      } catch (error) {
        // Playwright can fail to flush a shared request context's discarded trace recording on
        // Windows (ENOENT under test-results/.playwright-artifacts-*); it must not mask a real
        // assertion failure from the tests above.
        console.warn(`BF-01: api context dispose failed: ${String(error)}`);
      }
    }
  });

  test('capacity: booking beyond slot capacity is rejected', async () => {
    // Requirement #1 — đặt lịch không vượt sức chứa.
    const slot = await pickSlot(patient01, {
      minRemaining: 3,
      minHoursAhead: 24,
      label: 'capacity',
    });

    // The chosen slot reports its full capacity as remaining, and the DB row agrees.
    expect(slot.remainingSlots).toBe(slot.capacity);
    expect(slot.capacity).toBeGreaterThan(0);

    const bookedFor = [
      await book(patient01, String(members.A), slot),
      await book(patient01, String(members.B), slot),
      await book(patient02, String(patient02SelfId), slot),
    ];
    expect(new Set(bookedFor.map((row) => row.appointmentId)).size).toBe(3);

    // Slot is now full from the patient-visible availability contract...
    const slotsAfter = await fetchSlots(patient01, slot.dateIso);
    const filled = findSlot(slotsAfter, slot.slotId);
    expect(filled.remainingSlots).toBe(0);
    expect(filled.status).toBe('FULL');

    const bookedInDb = await countOccupyingAppointments(Number(slot.slotId));
    expect(bookedInDb).toBe(slot.capacity);
    expect(bookedInDb).toBeLessThanOrEqual(slot.capacity);

    // ...and the N+1 booking for a *different* patient is refused by the capacity guard.
    const overflow = await createAppointmentRaw(patient01, String(members.C), slot);
    const overflowBody = await overflow.text();
    expect(overflow.status(), overflowBody).toBe(409);
    expect(await problemDetail(overflow)).toContain('hết chỗ');

    // The rejected attempt wrote nothing: occupancy never exceeds capacity.
    expect(await countOccupyingAppointments(Number(slot.slotId))).toBe(slot.capacity);
    const allRows = await pool.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM appointments WHERE slot_id = $1`,
      [Number(slot.slotId)],
    );
    expect(allRows.rows[0].count).toBe(slot.capacity);
  });

  test('reschedule failure keeps the original appointment', async () => {
    // Requirement #2 — đổi lịch thất bại giữ nguyên lịch cũ.
    const originalSlot = await pickSlot(patient01, {
      minRemaining: 1,
      minHoursAhead: 14, // > policy reschedule_hours (12) so the window check cannot interfere
      label: 'reschedule-original',
    });
    const appointment = await book(patient01, String(patient01SelfId), originalSlot);
    const detailBefore = await getDetail(patient01, appointment.appointmentId);

    // A full target slot: 3 distinct patients occupy it.
    const fullTarget = await pickSlot(patient01, {
      minRemaining: 3,
      minHoursAhead: 14,
      excludeSlotIds: new Set([originalSlot.slotId]),
      label: 'reschedule-full-target',
    });
    await book(patient01, String(members.C), fullTarget);
    await book(patient01, String(members.D), fullTarget);
    await book(patient01, String(members.E), fullTarget);

    const otherDoctorSlot = await pickOtherDoctorSlot();
    const closedSlot = await pickClosedSlot();

    // (a) full slot -> capacity conflict, original untouched.
    await attemptReschedule(
      patient01,
      appointment.appointmentId,
      fullTarget.slotId,
      409,
      /hết chỗ/,
    );
    // (b) slot of another doctor/service -> policy validation error.
    await attemptReschedule(
      patient01,
      appointment.appointmentId,
      otherDoctorSlot,
      400,
      /cùng dịch vụ và bác sĩ/,
    );
    // (c) slot whose status is no longer OPEN -> not bookable.
    await attemptReschedule(
      patient01,
      appointment.appointmentId,
      closedSlot,
      409,
      /không còn mở/,
    );

    const detailAfter = await getDetail(patient01, appointment.appointmentId);
    expect(detailAfter.id).toBe(detailBefore.id);
    expect(detailAfter.appointmentCode).toBe(detailBefore.appointmentCode);
    expect(detailAfter.status).toBe('BOOKED');
    expect(detailAfter.scheduledDate).toBe(detailBefore.scheduledDate);
    expect(detailAfter.scheduledTimeRange).toBe(detailBefore.scheduledTimeRange);

    // DB truth: same slot id, still BOOKED, and no replacement row was ever created.
    const row = await pool.query<{ slot_id: string; status: string }>(
      `SELECT slot_id, status FROM appointments WHERE id = $1`,
      [Number(appointment.appointmentId)],
    );
    expect(row.rowCount).toBe(1);
    expect(Number(row.rows[0].slot_id)).toBe(Number(originalSlot.slotId));
    expect(row.rows[0].status).toBe('BOOKED');

    const replacements = await pool.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM appointments WHERE rescheduled_from_appointment_id = $1`,
      [Number(appointment.appointmentId)],
    );
    expect(replacements.rows[0].count).toBe(0);
  });

  test('valid cancel frees slot capacity', async () => {
    // Requirement #3 — hủy lịch hợp lệ giải phóng sức chứa.
    const slot = await pickSlot(patient01, {
      minRemaining: 1,
      minHoursAhead: 8, // > policy cancel_hours (6)
      label: 'cancel',
    });

    const remainingBefore = findSlot(await fetchSlots(patient01, slot.dateIso), slot.slotId)
      .remainingSlots;
    const appointment = await book(patient01, String(members.F), slot);

    const remainingAfterBooking = findSlot(
      await fetchSlots(patient01, slot.dateIso),
      slot.slotId,
    ).remainingSlots;
    expect(remainingAfterBooking).toBe(remainingBefore - 1);

    const cancel = await api.post(
      `/api/v1/appointments/${appointment.appointmentId}/cancel`,
      {
        headers: authHeaders(patient01),
        data: { cancellationReason: 'E2E BF01 kiểm tra hủy lịch giải phóng chỗ trống' },
      },
    );
    const cancelBody = await cancel.text();
    expect(cancel.status(), cancelBody).toBe(200);
    expect((JSON.parse(cancelBody) as AppointmentDetail).status).toBe('CANCELLED');

    // Capacity is released on the patient-visible availability contract...
    const remainingAfterCancel = findSlot(
      await fetchSlots(patient01, slot.dateIso),
      slot.slotId,
    ).remainingSlots;
    expect(remainingAfterCancel).toBe(remainingBefore);
    expect(remainingAfterCancel).toBe(remainingAfterBooking + 1);

    // ...and in the DB the cancelled row no longer occupies the slot.
    expect(await countOccupyingAppointments(Number(slot.slotId))).toBe(
      slot.capacity - remainingBefore,
    );
    const status = await pool.query<{ status: string }>(
      `SELECT status FROM appointments WHERE id = $1`,
      [Number(appointment.appointmentId)],
    );
    expect(status.rows[0].status).toBe('CANCELLED');
  });

  test('no deposit is required in V1', async () => {
    // Requirement #4 — không đặt cọc trong V1. Booking is free: the schema has no deposit column
    // and CreateAsync must not create a visit / visit_charges / payments ledger row.
    const slot = await pickSlot(patient01, {
      minRemaining: 1,
      minHoursAhead: 24,
      label: 'no-deposit',
    });
    const appointment = await book(patient01, String(members.G), slot);

    const detail = await getDetail(patient01, appointment.appointmentId);
    expect(detail.status).toBe('BOOKED');

    const counts = await pool.query<{ visits: number; charges: number; payments: number }>(
      `SELECT
         (SELECT count(*)::int FROM visits WHERE appointment_id = $1) AS visits,
         (SELECT count(*)::int
            FROM visit_charges vc
            JOIN visits v ON v.id = vc.visit_id
           WHERE v.appointment_id = $1) AS charges,
         (SELECT count(*)::int
            FROM payments p
            JOIN visits v ON v.id = p.visit_id
           WHERE v.appointment_id = $1) AS payments`,
      [Number(appointment.appointmentId)],
    );

    expect(counts.rows[0]).toEqual({ visits: 0, charges: 0, payments: 0 });
  });

  test('reminder and no-show policy', async () => {
    // Requirement #5 — reminder + no-show policy.
    //
    // Reminder (a): the 24h reminder window is enforced by the product, and the patient-facing
    // surface derives it from the live appointment. The *notification row* itself is produced only
    // by AppointmentLifecycleProcessor, a hosted timer that first ticks 10 real minutes after
    // backend start and has no HTTP trigger (`ProcessCycleAsync` is exercised directly by the
    // integration test suite). Waiting 10 minutes inside an E2E run is not acceptable, so the row
    // creation is not asserted here; the visible contract (ActiveReminder for an appointment
    // starting within the policy window) is.
    //
    // No-show (b): same timer. After moving the demo clock past the slot day, check-in is the
    // synchronous product guard that must reject the stale appointment; the sweep, when it does
    // run, records NO_SHOW. We assert the guard now and accept that the appointment may still be
    // BOOKED at this instant (the sweep is time-based), documenting it instead of faking a sweep.
    test.info().annotations.push({
      type: 'limitation',
      description:
        'AppointmentLifecycleProcessor (reminder + NO_SHOW sweep) runs every 10 real minutes and ' +
        'has no HTTP trigger; its row creation is covered by integration tests, not this E2E run.',
    });

    const slot = await pickSlot(patient01, {
      minRemaining: 1,
      minHoursAhead: 0,
      label: 'reminder-noshow',
    });
    const nowLocal = vnLocalFromUtc((await getSystemClock(api)).nowUtc);
    expect(
      (Date.parse(`${slot.startLocal}:00Z`) - Date.parse(`${nowLocal}:00Z`)) / 3_600_000,
    ).toBeLessThanOrEqual(24);

    const appointment = await book(patient01, String(members.H), slot);

    const feedResponse = await api.get('/api/v1/notifications?limit=30', {
      headers: authHeaders(patient01),
    });
    const feedBody = await feedResponse.text();
    expect(feedResponse.status(), feedBody).toBe(200);
    const feed = JSON.parse(feedBody) as NotificationFeed;

    expect(feed.activeReminder, 'reminder must be active inside the 24h policy window').not.toBeNull();
    expect(feed.activeReminder!.appointmentId).toBe(appointment.appointmentId);
    expect(feed.activeReminder!.hoursRemaining).toBeGreaterThanOrEqual(1);
    expect(feed.activeReminder!.hoursRemaining).toBeLessThanOrEqual(24);

    // Advance the demo clock past the appointment day, then check-in must be refused.
    await setDemoClock(`${addDays(slot.dateIso, 1)}T09:00`, api);
    const checkIn = await checkInViaApi(reception, appointment.appointmentId, 409);
    expect(await problemDetail(checkIn)).toMatch(/đã quá ngày khám|đã được ghi nhận vắng mặt/);

    // No visit was opened by the rejected check-in.
    const visits = await pool.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM visits WHERE appointment_id = $1`,
      [Number(appointment.appointmentId)],
    );
    expect(visits.rows[0].count).toBe(0);

    const status = await pool.query<{ status: string }>(
      `SELECT status FROM appointments WHERE id = $1`,
      [Number(appointment.appointmentId)],
    );
    // BOOKED = the 10-minute sweep has not ticked yet in this run; NO_SHOW = it has. The policy
    // itself is only weakly observable until the timer fires (see annotation above).
    expect(['BOOKED', 'NO_SHOW']).toContain(status.rows[0].status);

    if (status.rows[0].status === 'NO_SHOW') {
      const noShow = await pool.query<{ count: number }>(
        `SELECT count(*)::int AS count
           FROM notifications
          WHERE appointment_id = $1 AND notification_type = 'APPOINTMENT_NO_SHOW'`,
        [Number(appointment.appointmentId)],
      );
      expect(noShow.rows[0].count).toBe(1);
    }
  });

  // --- fixtures / API helpers ----------------------------------------------

  async function fetchSlots(
    session: AuthSession,
    dateIso: string,
  ): Promise<AvailableSlotsResponse> {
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

  function findSlot(response: AvailableSlotsResponse, slotId: string): BookingSlotDto {
    const item = [...response.morningSlots, ...response.afternoonSlots].find(
      (candidate) => candidate.id === slotId,
    );
    if (!item) {
      throw new Error(
        `BF-01: slot ${slotId} is not on the returned available-slots page ` +
          `(effective date fallback means the requested date may differ).`,
      );
    }
    return item;
  }

  /**
   * Picks the earliest OPEN doctor-1/service-1 slot that is bookable through `/available-slots`
   * (so lead time and resource activation are already enforced), has enough remaining capacity,
   * and starts at least `minHoursAhead` business hours from the demo clock. The slot's real date
   * is resolved from the DB because `available-slots` silently falls back to the next bookable
   * date while still returning `dateIso` for the requested day.
   */
  async function pickSlot(
    session: AuthSession,
    options: {
      minRemaining: number;
      minHoursAhead: number;
      label: string;
      excludeSlotIds?: Set<string>;
    },
  ): Promise<ChosenSlot> {
    const nowLocal = vnLocalFromUtc((await getSystemClock(api)).nowUtc);
    const threshold = addHoursLocal(nowLocal, options.minHoursAhead);
    const excluded = options.excludeSlotIds ?? new Set<string>();

    for (let offset = 0; offset <= 20; offset += 1) {
      const dateIso = addDays(today, offset);
      const page = await fetchSlots(session, dateIso);
      for (const item of [...page.morningSlots, ...page.afternoonSlots]) {
        if (excluded.has(item.id)) continue;
        if (item.remainingSlots < options.minRemaining) continue;

        const info = await getSlotInfo(item.id);
        if (info.dateIso !== dateIso) continue; // ignore slots from an availability fallback day
        if (info.startLocal < threshold) continue;

        return {
          ...info,
          slotId: item.id,
          timeRange: item.timeRange,
          remainingSlots: item.remainingSlots,
        };
      }
    }

    throw new Error(
      `BF-01 (${options.label}): no slot with remaining >= ${options.minRemaining} and start >= ` +
        `${threshold} for doctor 1 / service 1 within 20 days of ${today}. ` +
        'The stack must be freshly seeded with future OPEN slots (e2e/SURVEY.md §1.3).',
    );
  }

  async function getSlotInfo(slotId: string): Promise<SlotInfo> {
    const result = await pool.query<{
      date_iso: string;
      start_local: string;
      capacity: number;
    }>(
      `SELECT to_char(starts_at, 'YYYY-MM-DD') AS date_iso,
              to_char(starts_at, 'YYYY-MM-DD"T"HH24:MI') AS start_local,
              capacity
         FROM examination_slots
        WHERE id = $1`,
      [Number(slotId)],
    );
    if (result.rowCount !== 1) {
      throw new Error(`BF-01: slot ${slotId} not found in examination_slots.`);
    }
    return {
      dateIso: result.rows[0].date_iso,
      startLocal: result.rows[0].start_local,
      capacity: result.rows[0].capacity,
    };
  }

  function appointmentPayload(patientId: string, slot: ChosenSlot) {
    return {
      mode: 'doctor',
      patientId,
      doctorId: '1',
      serviceId: '1',
      dateIso: slot.dateIso,
      slotOrShiftId: slot.slotId,
      symptomNote: REASON_MARKER,
    };
  }

  async function createAppointmentRaw(
    session: AuthSession,
    patientId: string,
    slot: ChosenSlot,
  ): Promise<APIResponse> {
    return api.post('/api/v1/appointments', {
      headers: authHeaders(session),
      data: appointmentPayload(patientId, slot),
    });
  }

  async function book(
    session: AuthSession,
    patientId: string,
    slot: ChosenSlot,
  ): Promise<CreateAppointmentResponse> {
    const response = await createAppointmentRaw(session, patientId, slot);
    const body = await response.text();
    expect(response.status(), body).toBe(201);
    return JSON.parse(body) as CreateAppointmentResponse;
  }

  async function getDetail(session: AuthSession, appointmentId: string): Promise<AppointmentDetail> {
    const response = await api.get(`/api/v1/appointments/${appointmentId}`, {
      headers: authHeaders(session),
    });
    const body = await response.text();
    expect(response.status(), body).toBe(200);
    return JSON.parse(body) as AppointmentDetail;
  }

  async function attemptReschedule(
    session: AuthSession,
    appointmentId: string,
    targetSlotId: string,
    expectedStatus: number,
    messagePattern: RegExp,
  ): Promise<void> {
    const response = await api.post(`/api/v1/appointments/${appointmentId}/reschedule`, {
      headers: authHeaders(session),
      data: {
        targetSlotId,
        rescheduleNote: 'E2E BF01 kiểm tra đổi lịch thất bại',
      },
    });
    const body = await response.text();
    expect(response.status(), body).toBe(expectedStatus);
    expect(await problemDetail(response)).toMatch(messagePattern);
  }

  async function checkInViaApi(
    session: AuthSession,
    appointmentId: string,
    expectedStatus: number,
  ): Promise<APIResponse> {
    const response = await api.post(
      `/api/v1/reception/appointments/${appointmentId}/check-in`,
      { headers: authHeaders(session), data: CHECK_IN_DATA },
    );
    expect(response.status(), await response.text()).toBe(expectedStatus);
    return response;
  }

  async function countOccupyingAppointments(slotId: number): Promise<number> {
    const result = await pool.query<{ count: number }>(
      `SELECT count(*)::int AS count
         FROM appointments
        WHERE slot_id = $1
          AND (status IS NULL OR upper(status) <> 'CANCELLED')`,
      [slotId],
    );
    return result.rows[0].count;
  }

  async function pickOtherDoctorSlot(): Promise<string> {
    const nowLocal = vnLocalFromUtc((await getSystemClock(api)).nowUtc);
    const result = await pool.query<{ id: string }>(
      `SELECT id
         FROM examination_slots
        WHERE status = 'OPEN' AND doctor_id = 2 AND service_id = 2
          AND starts_at > $1::timestamp
        ORDER BY starts_at
        LIMIT 1`,
      [nowLocal.replace('T', ' ')],
    );
    if (result.rowCount !== 1) {
      throw new Error('BF-01: no future OPEN slot for doctor 2 / service 2 to use as an invalid target.');
    }
    return result.rows[0].id;
  }

  async function pickClosedSlot(): Promise<string> {
    const result = await pool.query<{ id: string }>(
      `SELECT id
         FROM examination_slots
        WHERE status = 'CLOSED' AND doctor_id = 1 AND service_id = 1
        ORDER BY starts_at DESC
        LIMIT 1`,
    );
    if (result.rowCount !== 1) {
      throw new Error('BF-01: no CLOSED doctor-1/service-1 slot to use as an invalid target.');
    }
    return result.rows[0].id;
  }

  async function loadSelfPatientId(session: AuthSession): Promise<number> {
    const response = await api.get('/api/v1/patients/me/family-members', {
      headers: authHeaders(session),
    });
    const body = await response.text();
    expect(response.status(), body).toBe(200);
    const list = JSON.parse(body) as FamilyMemberRow[];
    const self = list.find((row) => row.isPrimaryAccount);
    if (!self) {
      throw new Error(`BF-01: no primary-account patient row for ${session.user.email}.`);
    }
    return self.memberPatientId;
  }

  /**
   * Adds a family member (product API) and marks the link VERIFIED through the E2E DB fixture.
   * SIMULATED verification only: the eKYC/staff workflow is out of BF-01 scope. The member is a
   * real `patients` row, so it is a genuinely distinct bookable patient for the capacity guard.
   */
  async function createVerifiedMember(label: string): Promise<number> {
    const index = label.charCodeAt(0) - 64; // A -> 1 ... H -> 8
    const response = await api.post('/api/v1/patients/me/family-members', {
      headers: authHeaders(patient01),
      data: {
        fullName: `${MEMBER_NAME_PREFIX} ${label}`,
        relationship: 'CHILD',
        gender: 'MALE',
        dateOfBirth: '2015-08-15',
        identificationNo: `${MEMBER_CCCD_PREFIX}${String(index).padStart(5, '0')}`,
        nationality: 'Việt Nam',
        address: '123 Đường E2E, Hà Nội',
      },
    });
    const body = await response.text();
    expect(response.status(), body).toBe(201);
    const created = JSON.parse(body) as { memberPatientId: number };
    expect(created.memberPatientId).toBeGreaterThan(0);

    await markFamilyMemberVerified(pool, {
      ownerPatientId: patient01SelfId,
      memberPatientId: created.memberPatientId,
    });
    return created.memberPatientId;
  }

  /**
   * Removes only this spec's rows: appointments tagged with REASON_MARKER and the family members
   * it created. Keeps capacity free for a rerun and keeps the shared seed untouched.
   */
  async function removeSpecRows(): Promise<void> {
    await pool.query(
      `DELETE FROM notifications
        WHERE appointment_id IN (SELECT id FROM appointments WHERE reason_for_visit = $1)`,
      [REASON_MARKER],
    );
    await pool.query(
      `DELETE FROM queue_entries
        WHERE appointment_id IN (SELECT id FROM appointments WHERE reason_for_visit = $1)`,
      [REASON_MARKER],
    );
    await pool.query(`DELETE FROM appointments WHERE reason_for_visit = $1`, [REASON_MARKER]);

    const stale = await pool.query<{ id: string }>(
      `SELECT id FROM patients WHERE full_name LIKE $1`,
      [`${MEMBER_NAME_PREFIX}%`],
    );
    const ids = stale.rows.map((row) => Number(row.id));
    if (ids.length === 0) return;

    await pool.query(
      `DELETE FROM queue_entries
        WHERE appointment_id IN (SELECT id FROM appointments WHERE patient_id = ANY($1::bigint[]))`,
      [ids],
    );
    await pool.query(
      `DELETE FROM notifications
        WHERE patient_id = ANY($1::bigint[])
           OR appointment_id IN (SELECT id FROM appointments WHERE patient_id = ANY($1::bigint[]))`,
      [ids],
    );
    await pool.query(`DELETE FROM appointments WHERE patient_id = ANY($1::bigint[])`, [ids]);
    await pool.query(
      `DELETE FROM patient_family_links
        WHERE owner_patient_id = ANY($1::bigint[]) OR member_patient_id = ANY($1::bigint[])`,
      [ids],
    );
    await pool.query(`DELETE FROM patients WHERE id = ANY($1::bigint[])`, [ids]);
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

/** "2026-12-01T01:30:00Z" -> "2026-12-01T08:30" in Asia/Ho_Chi_Minh (business wall clock). */
function vnLocalFromUtc(iso: string): string {
  const pipe = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(iso));
  return pipe.replace(' ', 'T');
}

/** Adds whole days to a yyyy-MM-dd business date. */
function addDays(dateIso: string, days: number): string {
  const base = Date.parse(`${dateIso}T00:00:00Z`);
  return new Date(base + days * 86_400_000).toISOString().slice(0, 10);
}

/** Adds whole hours to a yyyy-MM-ddTHH:mm business wall-clock value. */
function addHoursLocal(localIso: string, hours: number): string {
  const base = Date.parse(`${localIso}:00Z`);
  return new Date(base + hours * 3_600_000).toISOString().slice(0, 16);
}

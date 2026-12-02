import { expect, request as playwrightRequest, test, type APIRequestContext } from '@playwright/test';
import type { Pool } from 'pg';

import { getSystemClock, resetDemoClock, setDemoClock } from '../fixtures/clock';
import { closeE2EPool, createE2EPool, markFeePaid } from '../fixtures/db';

/**
 * MULTIDAY — Multi-day Visit (criteria 39, 41, 43, 46, 48).
 *
 * Backend contracts only (API status + DB rows); the ticket rendering itself is a UI concern and
 * criterion 41's invariant is "creating the return schedule creates no Appointment and leaves the
 * Visit open".
 *
 *   39 no overnight queue retention (BR-BF02-15 / BR-BF05-11) — the end-of-day job closes day-1
 *      WAITING/READY entries (status DEFERRED, presence LEFT, completed_at set) and they are absent
 *      from day-2's callable set.
 *   41 print result-return ticket — POST /visit-return-schedules creates a SCHEDULED schedule with
 *      a printable RS- ticket, no new Appointment, and the Visit keeps its status.
 *   43 late result + reschedule — PUT /visit-return-schedules/{code}/reschedule moves both
 *      expected_result_at and scheduled_return_at, status SCHEDULED -> RESCHEDULED, and audits it.
 *   46 no re-charge of exam fee on return (BR-BF02-17) — a same-visit RETURN_CONSULTATION resume
 *      creates no new EXAMINATION charge.
 *   48 original doctor unavailable — the original doctor inactive on the return day is reported
 *      ineligible; reception reassigns a suitable doctor and the change is persisted + audited.
 *
 * Each criterion owns its own patient/visit graph (serial, self-seeding). The demo clock is pinned
 * to 2026-12-01 and advanced across midnight once, in criterion 39.
 *
 * Environment: backend + frontend already running (see e2e/README.md). API-only spec.
 */

const API_URL = (process.env.E2E_API_URL ?? 'http://localhost:5168').replace(/\/+$/, '');
const DEMO_PASSWORD = 'Demo@12345';

const DAY_ONE = '2026-12-01T08:30';
const DAY_TWO = '2026-12-02T08:30';
const DAY_ONE_DATE = '2026-12-01';
const DAY_TWO_DATE = '2026-12-02';
const DAY_THREE_DATE = '2026-12-03';
const DAY_FOUR_DATE = '2026-12-04';
const DAY_THREE_AT = '08:30:00';

const DIAGNOSTIC_SERVICE_POINT_ID = 3; // DIA-CBC queue point / RM-005
const DIAGNOSTIC_ROOM_ID = 5;
const DIAGNOSTIC_SERVICE_ID = 5; // DIA-CBC (two-person verification)
const ORIGINAL_DOCTOR_ID = 1;

const RECEPTION_EMAIL = 'reception01@medflow.test';
const DOCTOR_EMAIL = 'doctor01@medflow.test';
const DIAGNOSTIC_ONE_EMAIL = 'diagnostic_staff01@medflow.test';
const DIAGNOSTIC_TWO_EMAIL = 'diagnostic_staff02@medflow.test';

interface LoginResponse {
  accessToken: string;
  refreshToken: string;
  user: { id: number; email: string; roles: string[]; patientCode: string | null };
}

interface WalkInResponse {
  visitId: number;
  visitCode: string;
  servicePointId: number;
  queueEntryId: number;
  doctorId: number | null;
  roomId: number | null;
}

interface SeededVisit {
  visitId: number;
  visitCode: string;
  patientId: number;
  examQueueEntryId: number;
  examServicePointId: number;
  orderId: number;
  orderCode: string;
}

test.describe.configure({ mode: 'serial', timeout: 120_000 });

test.describe('MULTIDAY — multi-day visit', () => {
  let pool: Pool;
  let api: APIRequestContext;
  const sessions = new Map<string, LoginResponse>();

  let visit39: SeededVisit;
  let visit41: SeededVisit;
  let visit43: SeededVisit;
  let visit46: SeededVisit;
  let visit48: SeededVisit;

  let day1ReturnQueueId39 = 0;
  let roomCapacityBackup: Array<{ id: number; capacity: number | null }> = [];
  let replacementDoctorId = 0;
  let replacementDoctorStaffId = 0;
  let replacementServicePointId = 0;
  let replacementSlotId = 0;

  test.beforeAll(async () => {
    pool = createE2EPool();
    api = await playwrightRequest.newContext({ baseURL: API_URL });

    // Room-scoped CLS (migration 055/056): the seeded demo staff are assigned to selected
    // service points, while this spec drives one staff account through orders at several
    // points. Assign both E2E CLS accounts to every active DIAGNOSTIC point for this lane.
    await pool.query(
      `INSERT INTO diagnostic_staff_assignments
         (staff_id, service_point_id, hospital_id, effective_from, effective_to, is_active, reason, created_at)
       SELECT s.id, sp.id, sp.hospital_id, DATE '2026-01-01', NULL, TRUE,
              'E2E fixture: full CLS room scope', now()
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

    await setDemoClock(DAY_ONE, api);

    // Six same-day visits share doctor01's two GI rooms. Room occupancy is a walk-in guard, not
    // part of these criteria: lift the seeded capacity for the lane and restore it in afterAll.
    roomCapacityBackup = (
      await pool.query<{ id: number; capacity: number | null }>(
        `SELECT id, capacity FROM hospital_rooms WHERE id IN (1, 2) ORDER BY id`,
      )
    ).rows;
    await pool.query(`UPDATE hospital_rooms SET capacity = 50 WHERE id IN (1, 2)`);

    // Seed the four CLS-order visits first; each seed completes its day-1 examination queue, so
    // doctor01's call-next only ever sees the visit being seeded. Criterion 39's visit is seeded
    // last and deliberately left WAITING (that is the overnight-retention fixture).
    visit41 = await seedVisitWithDiagnosticOrder('PAT-0002');
    visit43 = await seedVisitWithDiagnosticOrder('PAT-0003');
    visit46 = await seedVisitWithDiagnosticOrder('PAT-0004');
    visit48 = await seedVisitWithDiagnosticOrder('PAT-0005');

    visit39 = await seedVisitWithoutOrder('PAT-0001');
    day1ReturnQueueId39 = await insertDayOneReturnQueue(visit39);
  });

  test.afterAll(async () => {
    try {
      await resetDemoClock(api);
    } finally {
      // Visits first: visit48's return queue references the replacement service point.
      for (const visit of [visit39, visit41, visit43, visit46, visit48]) {
        if (visit) await cleanupVisit(visit.visitId);
      }
      await restoreReplacementDoctorFixture();
      for (const room of roomCapacityBackup) {
        await pool.query(`UPDATE hospital_rooms SET capacity = $2 WHERE id = $1`, [room.id, room.capacity]);
      }
      await closeE2EPool(pool);
      await api.dispose();
    }
  });

  // ── 39 ────────────────────────────────────────────────────────────────────────────────────────

  test('39 no-overnight-queue: day-1 queue entries are closed overnight and not callable on day 2', async () => {
    // The end-of-day job ticks on ScheduleJobs:QueueDayCloseIntervalMinutes (5 min default; the
    // isolated lane may lower it). Poll instead of assuming an exact tick.
    test.setTimeout(480_000);

    await setDemoClock(DAY_TWO, api);
    const clock = await getSystemClock(api);
    const vnNow = new Intl.DateTimeFormat('sv-SE', {
      timeZone: 'Asia/Ho_Chi_Minh',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(new Date(clock.nowUtc));
    expect(vnNow.slice(0, 10), `demo clock should be on ${DAY_TWO_DATE}: ${vnNow}`).toBe(DAY_TWO_DATE);

    type QueueRow = { id: number; status: string; presence_status: string | null; completed_at: string | null };
    const readQueue = async (id: number): Promise<QueueRow> =>
      row<QueueRow>(
        `SELECT id, status, presence_status, to_char(completed_at, 'YYYY-MM-DD HH24:MI:SS') AS completed_at
           FROM queue_entries WHERE id = $1`,
        [id],
      );

    const deadline = Date.now() + 360_000;
    let examQueue = await readQueue(visit39.examQueueEntryId);
    let returnQueue = await readQueue(day1ReturnQueueId39);
    while (Date.now() < deadline && (examQueue.status !== 'DEFERRED' || returnQueue.status !== 'DEFERRED')) {
      await new Promise((resolve) => setTimeout(resolve, 2_000));
      examQueue = await readQueue(visit39.examQueueEntryId);
      returnQueue = await readQueue(day1ReturnQueueId39);
    }

    // BR-BF02-15 / BR-BF05-11: closed end-of-day, not carried into day 2.
    for (const [label, entry] of [
      ['EXAMINATION', examQueue],
      ['RETURN_CONSULTATION', returnQueue],
    ] as const) {
      expect(entry.status, `${label} day-1 entry must be DEFERRED, not ${entry.status}`).toBe('DEFERRED');
      expect(entry.presence_status, `${label} presence must be LEFT`).toBe('LEFT');
      expect(entry.completed_at, `${label} completed_at must be set`).not.toBeNull();
    }

    const audits = await pool.query<{ entity_id: string; change_data: { previousStatus?: string } }>(
      `SELECT entity_id, change_data
         FROM audit_logs
        WHERE action = 'QUEUE_ENTRY_CLOSED_END_OF_DAY'
          AND entity_id = ANY($1::text[])`,
      [[String(visit39.examQueueEntryId), String(day1ReturnQueueId39)]],
    );
    expect(audits.rowCount, 'end-of-day close must audit each closed entry').toBe(2);
    for (const audit of audits.rows) {
      expect(audit.change_data.previousStatus).toBe('WAITING');
    }

    // Nothing from day 1 remains in an active/callable state for the visit.
    const openCount = await scalar<string>(
      `SELECT count(*) FROM queue_entries
        WHERE visit_id = $1
          AND (status IN ('WAITING', 'READY', 'CALLED') OR completed_at IS NULL)`,
      [visit39.visitId],
    );
    expect(Number(openCount)).toBe(0);

    // Day-2 resume-context exposes no active queue (the day-1 entries are not carried forward).
    const contextResponse = await api.get(`/api/v1/reception/visits/${visit39.visitCode}/resume-context`, {
      headers: bearer(await login(RECEPTION_EMAIL)),
    });
    expect(contextResponse.status(), await contextResponse.text()).toBe(200);
    const context = (await contextResponse.json()) as {
      isPresentToday: boolean;
      activeTodayQueues: Array<{ queueEntryId: number; queueDate: string; status: string }>;
    };
    expect(context.isPresentToday).toBe(false);
    expect(context.activeTodayQueues).toEqual([]);
    expect(context.activeTodayQueues.some((q) => q.queueDate === DAY_ONE_DATE)).toBe(false);
  });

  // ── 41 ────────────────────────────────────────────────────────────────────────────────────────

  test('41 print-return-ticket: return schedule creates no Appointment and leaves the Visit open', async () => {
    const reception = await login(RECEPTION_EMAIL);
    const diagnostic = await login(DIAGNOSTIC_ONE_EMAIL);

    const appointmentsBefore = await scalar<string>(
      `SELECT count(*) FROM appointments WHERE patient_id = $1`,
      [visit41.patientId],
    );
    const visitBefore = await row<{ status: string; completed_at: string | null }>(
      `SELECT status, to_char(completed_at, 'YYYY-MM-DD HH24:MI:SS') AS completed_at FROM visits WHERE id = $1`,
      [visit41.visitId],
    );
    expect(visitBefore.completed_at).toBeNull();

    const createResponse = await api.post('/api/v1/visit-return-schedules', {
      headers: bearer(diagnostic),
      data: {
        VisitId: String(visit41.visitId),
        DiagnosticOrderId: String(visit41.orderId),
        ExpectedResultAt: `${DAY_THREE_DATE}T08:00:00`,
        ScheduledReturnAt: `${DAY_THREE_DATE}T${DAY_THREE_AT}`,
        Instructions: 'Mang theo phiếu hẹn khi quay lại đọc kết quả.',
        Note: 'MULTIDAY 41: in phiếu hẹn trả kết quả',
      },
    });
    expect(createResponse.status(), await createResponse.text()).toBe(201);
    const schedule = (await createResponse.json()) as {
      scheduleCode: string;
      status: string;
      visitId: number;
    };
    expect(schedule.visitId).toBe(visit41.visitId);
    expect(schedule.status).toBe('SCHEDULED');

    // The API-level invariant: a return-schedule ticket is not an appointment.
    const appointmentsAfterCreate = await scalar<string>(
      `SELECT count(*) FROM appointments WHERE patient_id = $1`,
      [visit41.patientId],
    );
    expect(appointmentsAfterCreate).toBe(appointmentsBefore);

    const printResponse = await api.post(
      `/api/v1/visit-return-schedules/${encodeURIComponent(schedule.scheduleCode)}/print`,
      { headers: bearer(diagnostic), data: { Copies: 1, Reason: 'MULTIDAY 41: in phiếu hẹn' } },
    );
    expect(printResponse.status(), await printResponse.text()).toBe(200);
    const ticket = (await printResponse.json()) as {
      scheduleCode: string;
      visitCode: string | null;
      scanCode: string;
      scanUrl: string;
      expectedResultAt: string;
      scheduledReturnAt: string;
    };
    expect(ticket.scheduleCode).toBe(schedule.scheduleCode);
    expect(ticket.visitCode).toBe(visit41.visitCode);
    expect(ticket.scanCode).toMatch(/^RS-[23456789BCFGHJKMNPQRSTVXZ]{10}$/);
    expect(ticket.scanUrl).toContain(`/s/${ticket.scanCode}`);
    expect(ticket.expectedResultAt.slice(0, 10)).toBe(DAY_THREE_DATE);
    expect(ticket.scheduledReturnAt.slice(0, 10)).toBe(DAY_THREE_DATE);

    const appointmentsAfterPrint = await scalar<string>(
      `SELECT count(*) FROM appointments WHERE patient_id = $1`,
      [visit41.patientId],
    );
    expect(appointmentsAfterPrint).toBe(appointmentsBefore);

    const visitAfter = await row<{ status: string; completed_at: string | null }>(
      `SELECT status, to_char(completed_at, 'YYYY-MM-DD HH24:MI:SS') AS completed_at FROM visits WHERE id = $1`,
      [visit41.visitId],
    );
    expect(visitAfter.status, 'creating/printing a return ticket must not close the Visit').toBe(visitBefore.status);
    expect(visitAfter.completed_at).toBeNull();

    const persisted = await row<{ status: string; reschedule_count: number; visit_id: number }>(
      `SELECT status, reschedule_count, visit_id::int AS visit_id
         FROM visit_return_schedules WHERE schedule_code = $1`,
      [schedule.scheduleCode],
    );
    expect(persisted).toEqual({ status: 'SCHEDULED', reschedule_count: 0, visit_id: visit41.visitId });

    // Reception may also read the ticket (print is not gated to diagnostic staff).
    const receptionTicket = await api.get(
      `/api/v1/visit-return-schedules/${encodeURIComponent(schedule.scheduleCode)}/ticket`,
      { headers: bearer(reception) },
    );
    expect(receptionTicket.status(), await receptionTicket.text()).toBe(200);
  });

  // ── 43 ────────────────────────────────────────────────────────────────────────────────────────

  test('43 reschedule-return: a delayed result moves expected_result_at and scheduled_return_at', async () => {
    const diagnostic = await login(DIAGNOSTIC_ONE_EMAIL);

    const createResponse = await api.post('/api/v1/visit-return-schedules', {
      headers: bearer(diagnostic),
      data: {
        VisitId: String(visit43.visitId),
        DiagnosticOrderId: String(visit43.orderId),
        ExpectedResultAt: `${DAY_THREE_DATE}T08:00:00`,
        ScheduledReturnAt: `${DAY_THREE_DATE}T${DAY_THREE_AT}`,
        Instructions: 'Kết quả dự kiến buổi sáng; nếu chậm sẽ được hẹn lại.',
        Note: 'MULTIDAY 43: hẹn lại khi kết quả chậm',
      },
    });
    expect(createResponse.status(), await createResponse.text()).toBe(201);
    const created = (await createResponse.json()) as { scheduleCode: string; status: string };
    expect(created.status).toBe('SCHEDULED');

    const before = await row<{
      expected_day: string;
      scheduled_day: string;
      reschedule_count: number;
    }>(
      `SELECT to_char(expected_result_at, 'YYYY-MM-DD') AS expected_day,
              to_char(scheduled_return_at, 'YYYY-MM-DD') AS scheduled_day,
              reschedule_count
         FROM visit_return_schedules WHERE schedule_code = $1`,
      [created.scheduleCode],
    );
    expect(before).toEqual({ expected_day: DAY_THREE_DATE, scheduled_day: DAY_THREE_DATE, reschedule_count: 0 });

    const rescheduleResponse = await api.patch(
      `/api/v1/visit-return-schedules/${encodeURIComponent(created.scheduleCode)}/reschedule`,
      {
        headers: bearer(diagnostic),
        data: {
          ExpectedResultAt: `${DAY_FOUR_DATE}T08:00:00`,
          ScheduledReturnAt: `${DAY_FOUR_DATE}T${DAY_THREE_AT}`,
          Reason: 'Kết quả xét nghiệm chậm, hẹn lại sang ngày hôm sau.',
        },
      },
    );
    expect(rescheduleResponse.status(), await rescheduleResponse.text()).toBe(200);
    const rescheduled = (await rescheduleResponse.json()) as {
      status: string;
      statusLabel: string;
      rescheduleCount: number;
      expectedResultAt: string;
      scheduledReturnAt: string;
    };
    expect(rescheduled.status).toBe('RESCHEDULED');
    expect(rescheduled.rescheduleCount).toBe(1);
    expect(rescheduled.expectedResultAt.slice(0, 10)).toBe(DAY_FOUR_DATE);
    expect(rescheduled.scheduledReturnAt.slice(0, 10)).toBe(DAY_FOUR_DATE);

    const after = await row<{
      status: string;
      expected_day: string;
      scheduled_day: string;
      reschedule_count: number;
      last_status_changed_day: string | null;
    }>(
      `SELECT status,
              to_char(expected_result_at, 'YYYY-MM-DD') AS expected_day,
              to_char(scheduled_return_at, 'YYYY-MM-DD') AS scheduled_day,
              reschedule_count,
              to_char(last_status_changed_at, 'YYYY-MM-DD') AS last_status_changed_day
         FROM visit_return_schedules WHERE schedule_code = $1`,
      [created.scheduleCode],
    );
    expect(after.status).toBe('RESCHEDULED');
    expect(after.expected_day).toBe(DAY_FOUR_DATE);
    expect(after.scheduled_day).toBe(DAY_FOUR_DATE);
    expect(after.reschedule_count).toBe(1);
    expect(after.last_status_changed_day).toBe(DAY_TWO_DATE);

    const audit = await row<{ change_data: { rescheduleCount?: number; previousScheduledReturnAt?: string } }>(
      `SELECT change_data FROM audit_logs
        WHERE action = 'VISIT_RETURN_SCHEDULE_RESCHEDULED'
        ORDER BY id DESC LIMIT 1`,
    );
    expect(audit.change_data.rescheduleCount).toBe(1);
    expect(audit.change_data.previousScheduledReturnAt).toBeTruthy();

    // The new return time must be in the future; a past time is rejected and changes nothing.
    const pastResponse = await api.patch(
      `/api/v1/visit-return-schedules/${encodeURIComponent(created.scheduleCode)}/reschedule`,
      {
        headers: bearer(diagnostic),
        data: { ScheduledReturnAt: `${DAY_TWO_DATE}T07:00:00`, Reason: 'Thử đặt giờ đã qua' },
      },
    );
    expect(pastResponse.status(), await pastResponse.text()).toBe(400);
    const unchanged = await scalar<string>(
      `SELECT to_char(scheduled_return_at, 'YYYY-MM-DD') FROM visit_return_schedules WHERE schedule_code = $1`,
      [created.scheduleCode],
    );
    expect(unchanged).toBe(DAY_FOUR_DATE);
  });

  // ── 46 ────────────────────────────────────────────────────────────────────────────────────────

  test('46 no-recharge-exam-fee: return consultation on the same Visit creates no new examination charge', async () => {
    await finalizeDayTwoResult(visit46);

    const reception = await login(RECEPTION_EMAIL);

    const chargesBefore = await chargeSummary(visit46.visitId);
    expect(chargesBefore.examination_count, 'the day-1 walk-in creates exactly one examination charge').toBe(1);

    const visitsBefore = await scalar<string>(
      `SELECT count(*) FROM visits WHERE patient_id = $1`,
      [visit46.patientId],
    );

    const resumeResponse = await api.post(`/api/v1/reception/visits/${visit46.visitCode}/resume`, {
      headers: bearer(reception),
      data: {
        Target: 'RETURN_CONSULTATION',
        ConfirmPresent: true,
        Notes: 'MULTIDAY 46: bệnh nhân quay lại đọc kết quả, không thu lại phí khám.',
      },
    });
    expect(resumeResponse.status(), await resumeResponse.text()).toBe(200);
    const resumed = (await resumeResponse.json()) as {
      visitId: number;
      target: string;
      assignedDoctorId: number;
      resumedQueues: Array<{ queueEntryId: number; queueType: string; queueDate: string }>;
    };
    expect(resumed.visitId).toBe(visit46.visitId);
    expect(resumed.target).toBe('RETURN_CONSULTATION');
    expect(resumed.resumedQueues).toHaveLength(1);
    expect(resumed.resumedQueues[0].queueType).toBe('RETURN_CONSULTATION');
    expect(resumed.resumedQueues[0].queueDate).toBe(DAY_TWO_DATE);

    const chargesAfter = await chargeSummary(visit46.visitId);
    // BR-BF02-17: reading results is part of the same Visit — no examination fee is charged again.
    expect(chargesAfter.examination_count, 'no new EXAMINATION charge on return').toBe(chargesBefore.examination_count);
    expect(chargesAfter.total_count).toBe(chargesBefore.total_count);
    expect(chargesAfter.examination_total).toBe(chargesBefore.examination_total);
    expect(chargesAfter.max_charge_id).toBe(chargesBefore.max_charge_id);

    const visitsAfter = await scalar<string>(
      `SELECT count(*) FROM visits WHERE patient_id = $1`,
      [visit46.patientId],
    );
    expect(visitsAfter, 'return consultation must not create a new Visit').toBe(visitsBefore);

    const visit = await row<{ status: string; completed_at: string | null }>(
      `SELECT status, to_char(completed_at, 'YYYY-MM-DD HH24:MI:SS') AS completed_at FROM visits WHERE id = $1`,
      [visit46.visitId],
    );
    expect(visit.status).toBe('RETURN_CONSULTATION');
    expect(visit.completed_at).toBeNull();
  });

  // ── 48 ────────────────────────────────────────────────────────────────────────────────────────

  test('48 original-doctor-unavailable: reception reassigns an eligible replacement and it is audited', async () => {
    await finalizeDayTwoResult(visit48);

    const reception = await login(RECEPTION_EMAIL);
    const context = await api.get(`/api/v1/reception/visits/${visit48.visitCode}/return-coordination-context`, {
      headers: bearer(reception),
    });
    expect(context.status(), await context.text()).toBe(200);
    const before = (await context.json()) as {
      allowDoctorReassignment: boolean;
      originalDoctor: { doctorId: number; isEligible: boolean; ineligibleReasons: string[] } | null;
      eligibleDoctors: Array<{ doctorId: number; isEligible: boolean; roomId: number | null }>;
    };
    expect(before.allowDoctorReassignment).toBe(true);
    expect(before.originalDoctor?.doctorId).toBe(ORIGINAL_DOCTOR_ID);
    expect(before.originalDoctor?.isEligible).toBe(true);

    try {
      // Original doctor is unavailable (leave/inactive) on the return day.
      await pool.query(`UPDATE doctors SET is_active = FALSE WHERE id = $1`, [ORIGINAL_DOCTOR_ID]);
      await seedReplacementDoctorFixture();

      const afterLeave = await api.get(
        `/api/v1/reception/visits/${visit48.visitCode}/return-coordination-context`,
        { headers: bearer(reception) },
      );
      expect(afterLeave.status(), await afterLeave.text()).toBe(200);
      const candidateContext = (await afterLeave.json()) as {
        originalDoctor: { doctorId: number; isEligible: boolean; ineligibleReasons: string[] } | null;
        eligibleDoctors: Array<{ doctorId: number; isEligible: boolean; roomId: number | null }>;
      };
      expect(candidateContext.originalDoctor?.doctorId).toBe(ORIGINAL_DOCTOR_ID);
      expect(candidateContext.originalDoctor?.isEligible, 'inactive original doctor must be ineligible').toBe(false);
      expect(candidateContext.originalDoctor?.ineligibleReasons.length ?? 0).toBeGreaterThan(0);

      const replacement = candidateContext.eligibleDoctors.find((c) => c.doctorId === replacementDoctorId);
      expect(replacement, 'seeded replacement doctor must be an eligible candidate').toBeTruthy();
      expect(replacement!.isEligible).toBe(true);

      const enrollResponse = await api.post(
        `/api/v1/reception/visits/${visit48.visitCode}/return-enrollment`,
        {
          headers: bearer(reception),
          data: {
            DoctorId: replacementDoctorId,
            ReassignmentReason:
              'Bác sĩ phụ trách ban đầu nghỉ phép trong ngày trả kết quả; chuyển bác sĩ cùng chuyên khoa Tiêu hóa.',
            ConfirmPresent: true,
            Notes: 'MULTIDAY 48: điều phối bác sĩ thay thế',
          },
        },
      );
      expect(enrollResponse.status(), await enrollResponse.text()).toBe(200);
      const enrolled = (await enrollResponse.json()) as {
        visitId: number;
        assignedDoctorId: number;
        doctorWasReassigned: boolean;
        previousAssignedDoctorId: number | null;
        examinationRoomId: number | null;
        ticket: { queueType: string; queueDate: string; servicePointId: number | null };
      };
      expect(enrolled.visitId).toBe(visit48.visitId);
      expect(enrolled.doctorWasReassigned).toBe(true);
      expect(enrolled.previousAssignedDoctorId).toBe(ORIGINAL_DOCTOR_ID);
      expect(enrolled.assignedDoctorId).toBe(replacementDoctorId);
      expect(enrolled.examinationRoomId).toBe(2); // RM-002 of the replacement service point
      expect(enrolled.ticket.queueType).toBe('RETURN_CONSULTATION');
      expect(enrolled.ticket.queueDate).toBe(DAY_TWO_DATE);
      expect(enrolled.ticket.servicePointId).toBe(replacementServicePointId);

      const visit = await row<{ assigned_doctor_id: number; examination_room_id: number | null }>(
        `SELECT assigned_doctor_id::int AS assigned_doctor_id, examination_room_id::int AS examination_room_id
           FROM visits WHERE id = $1`,
        [visit48.visitId],
      );
      expect(visit.assigned_doctor_id).toBe(replacementDoctorId);
      expect(visit.examination_room_id).toBe(2);

      const audit = await row<{
        reason: string | null;
        change_data: { previousDoctorId?: number; assignedDoctorId?: number; visitCode?: string };
      }>(
        `SELECT reason, change_data FROM audit_logs
          WHERE action = 'VISIT_DOCTOR_ASSIGNED'
            AND entity_type = 'VISIT'
            AND entity_id = $1
          ORDER BY id DESC LIMIT 1`,
        [visit48.visitCode],
      );
      expect(audit.change_data.previousDoctorId).toBe(ORIGINAL_DOCTOR_ID);
      expect(audit.change_data.assignedDoctorId).toBe(replacementDoctorId);
      expect(audit.change_data.visitCode).toBe(visit48.visitCode);
      expect(audit.reason).toContain('nghỉ phép');

      // The original doctor is no longer the owner of the visit; the replacement has the ticket.
      const queueRow = await row<{ service_point_id: number; doctor_id: number }>(
        `SELECT q.service_point_id::int AS service_point_id, sp.doctor_id::int AS doctor_id
           FROM queue_entries q
           JOIN queue_service_points sp ON sp.id = q.current_service_point_id
          WHERE q.visit_id = $1 AND q.queue_type = 'RETURN_CONSULTATION'
          ORDER BY q.id DESC LIMIT 1`,
        [visit48.visitId],
      );
      expect(queueRow.doctor_id).toBe(replacementDoctorId);
    } finally {
      await pool.query(`UPDATE doctors SET is_active = TRUE WHERE id = $1`, [ORIGINAL_DOCTOR_ID]);
    }
  });

  // ── helpers ─────────────────────────────────────────────────────────────────────────────────

  function bearer(session: LoginResponse) {
    return { Authorization: `Bearer ${session.accessToken}` };
  }

  async function login(email: string): Promise<LoginResponse> {
    const cached = sessions.get(email);
    if (cached) return cached;

    const response = await api.post('/api/v1/auth/login', { data: { email, password: DEMO_PASSWORD } });
    expect(response.status(), await response.text()).toBe(200);
    const session = (await response.json()) as LoginResponse;
    sessions.set(email, session);
    return session;
  }

  /** Walk-in registration for doctor01 / RM-001 with the examination fee settled. */
  async function seedVisitWithoutOrder(patientCode: string): Promise<SeededVisit> {
    const reception = await login(RECEPTION_EMAIL);
    const walkInResponse = await api.post('/api/v1/reception/visits/walk-in', {
      headers: bearer(reception),
      data: {
        patientCode,
        departmentId: '2',
        serviceId: '1',
        reasonForVisit: 'Đau thượng vị kéo dài, cần xét nghiệm công thức máu',
        priority: 'NORMAL',
        paymentMethod: 'CASHIER',
        isIdentityVerified: true,
        doctorId: String(ORIGINAL_DOCTOR_ID),
        examinationRoomId: '1',
      },
    });
    expect(walkInResponse.status(), await walkInResponse.text()).toBe(201);
    const walkIn = (await walkInResponse.json()) as WalkInResponse;
    expect(walkIn.visitCode).toBeTruthy();

    await markFeePaid(pool, { visitCode: walkIn.visitCode });
    const patientId = await scalar<string>(`SELECT patient_id::text FROM visits WHERE id = $1`, [walkIn.visitId]);

    return {
      visitId: walkIn.visitId,
      visitCode: walkIn.visitCode,
      patientId: Number(patientId),
      examQueueEntryId: walkIn.queueEntryId,
      examServicePointId: walkIn.servicePointId,
      orderId: 0,
      orderCode: '',
    };
  }

  /** Day-1 visit through doctor call + clinical exam + one CLS order awaiting results. */
  async function seedVisitWithDiagnosticOrder(patientCode: string): Promise<SeededVisit> {
    const visit = await seedVisitWithoutOrder(patientCode);
    const doctor = await login(DOCTOR_EMAIL);

    const callResponse = await api.post(
      `/api/v1/queue/service-points/${visit.examServicePointId}/call-next`,
      { headers: bearer(doctor), data: { notes: 'MULTIDAY: gọi bệnh nhân vào phòng khám ngày 1' } },
    );
    expect(callResponse.status(), await callResponse.text()).toBe(200);
    const called = (await callResponse.json()) as {
      outcome: string;
      calledEntry?: { visitCode: string; queueEntryId: number };
    };
    expect(called.outcome).toBe('CALLED');
    expect(called.calledEntry?.visitCode).toBe(visit.visitCode);

    const openResponse = await api.post(`/api/v1/doctor/consultation/${visit.visitCode}/open`, {
      headers: bearer(doctor),
      data: {},
    });
    expect(openResponse.status(), await openResponse.text()).toBe(200);
    const opened = (await openResponse.json()) as { queue?: { stateVersion?: number } };

    const examResponse = await api.post(`/api/v1/doctor/consultation/${visit.visitCode}/clinical-examination`, {
      headers: bearer(doctor),
      data: {
        presentingComplaint: 'Đau thượng vị kéo dài nhiều ngày',
        symptomHistory: 'Đau tăng sau ăn, đầy hơi, không nôn ra máu',
        clinicalFindings: 'Bụng mềm, ấn đau nhẹ vùng thượng vị, không đề kháng',
        bpSystolicMmhg: 120,
        bpDiastolicMmhg: 80,
        pulseBpm: 78,
        temperatureC: 36.8,
        spo2Percent: 98,
        heightCm: 170,
        weightKg: 65,
        isConfirmed: true,
        expectedStateVersion: opened.queue?.stateVersion ?? null,
      },
    });
    expect(examResponse.status(), await examResponse.text()).toBe(200);
    const examined = (await examResponse.json()) as { queue?: { stateVersion?: number } };

    const orderResponse = await api.post(`/api/v1/doctor/consultation/${visit.visitCode}/diagnostic-orders`, {
      headers: bearer(doctor),
      data: {
        serviceId: DIAGNOSTIC_SERVICE_ID,
        priority: 'NORMAL',
        requiredForConclusion: true,
        transitionToAwaitingResults: true,
        instruction: 'Lấy máu tĩnh mạch buổi sáng, bệnh nhân quay lại đọc kết quả ngày mai',
        expectedStateVersion: examined.queue?.stateVersion ?? null,
      },
    });
    expect(orderResponse.status(), await orderResponse.text()).toBe(200);
    const ordered = (await orderResponse.json()) as {
      createdDiagnosticOrders?: Array<{ orderId: number; orderCode: string; status: string }>;
    };
    const created = ordered.createdDiagnosticOrders?.[0];
    expect(created, 'doctor must receive the created CLS order').toBeTruthy();
    expect(created!.status).toBe('ORDERED');

    await markFeePaid(pool, { visitCode: visit.visitCode });

    // transitionToAwaitingResults completes the day-1 examination queue; this keeps the seeded
    // visits from contaminating doctor01's call-next for the next fixture.
    const examQueue = await row<{ status: string; completed_day: string | null }>(
      `SELECT status, to_char(completed_at, 'YYYY-MM-DD') AS completed_day
         FROM queue_entries WHERE id = $1`,
      [visit.examQueueEntryId],
    );
    expect(examQueue.status).toBe('COMPLETED');
    expect(examQueue.completed_day).toBe(DAY_ONE_DATE);

    return { ...visit, orderId: created!.orderId, orderCode: created!.orderCode };
  }

  /** Day-1 RETURN_CONSULTATION queue row left WAITING for the overnight-close criterion. */
  async function insertDayOneReturnQueue(visit: SeededVisit): Promise<number> {
    return Number(
      await scalar<string>(
        `INSERT INTO queue_entries
           (visit_id, service_point_id, queue_date, queue_number, queue_type, status, presence_status, state_version)
         VALUES ($1, $2, DATE '${DAY_ONE_DATE}', 99, 'RETURN_CONSULTATION', 'WAITING', 'PRESENT', 1)
         RETURNING id`,
        [visit.visitId, visit.examServicePointId],
      ),
    );
  }

  /** Day-2 CLS execution + two-person result verification for a cross-day order. */
  async function finalizeDayTwoResult(visit: SeededVisit): Promise<void> {
    const one = await login(DIAGNOSTIC_ONE_EMAIL);
    const two = await login(DIAGNOSTIC_TWO_EMAIL);
    const orderPath = `/api/v1/diagnostic/orders/${encodeURIComponent(visit.orderCode)}`;

    const confirm = await api.post(`${orderPath}/confirm`, {
      headers: bearer(one),
      data: {
        isEligibilityVerified: true,
        servicePointId: DIAGNOSTIC_SERVICE_POINT_ID,
        roomId: DIAGNOSTIC_ROOM_ID,
        patientPresent: true,
        confirmationNote: 'MULTIDAY: xác nhận chỉ định CLS tồn qua ngày',
      },
    });
    expect(confirm.status(), await confirm.text()).toBe(200);

    const receive = await api.post(`${orderPath}/receive`, {
      headers: bearer(one),
      data: {
        isPatientPresent: true,
        isIdentityVerified: true,
        isPreparationVerified: true,
        servicePointId: DIAGNOSTIC_SERVICE_POINT_ID,
        roomId: DIAGNOSTIC_ROOM_ID,
        notes: 'MULTIDAY: tiếp nhận bệnh nhân quay lại',
      },
    });
    expect(receive.status(), await receive.text()).toBe(200);

    const start = await api.post(`${orderPath}/start`, { headers: bearer(one), data: {} });
    expect(start.status(), await start.text()).toBe(200);

    const complete = await api.post(`${orderPath}/complete`, { headers: bearer(one), data: {} });
    expect(complete.status(), await complete.text()).toBe(200);

    const resultText = 'WBC 7.2 G/L, Hb 13.8 g/dL, PLT 250 G/L — không có bất thường';
    const conclusion = 'Công thức máu trong giới hạn bình thường';
    const enter = await api.post(`${orderPath}/result`, {
      headers: bearer(one),
      data: {
        resultText,
        conclusion,
        status: 'PENDING_VERIFY',
        isFinalized: false,
      },
    });
    expect(enter.status(), await enter.text()).toBe(200);

    const queueVersion = await scalar<string>(
      `SELECT q.state_version::text
         FROM diagnostic_orders o
         JOIN queue_entries q ON q.id = o.queue_entry_id
        WHERE o.id = $1`,
      [visit.orderId],
    );

    const verify = await api.post(`/api/v1/diagnostic/results/${encodeURIComponent(visit.orderCode)}/verify`, {
      headers: bearer(two),
      data: {
        resultText,
        conclusion,
        expectedStateVersion: Number(queueVersion),
        verificationNote: 'MULTIDAY: thẩm định độc lập bởi nhân sự thứ hai',
      },
    });
    expect(verify.status(), await verify.text()).toBe(200);

    const result = await row<{ status: string; verified_day: string | null }>(
      `SELECT r.status, to_char(v.verified_at, 'YYYY-MM-DD') AS verified_day
         FROM diagnostic_results r
         JOIN diagnostic_result_versions v ON v.diagnostic_result_id = r.id
        WHERE r.diagnostic_order_id = $1
        ORDER BY v.version_no DESC
        LIMIT 1`,
      [visit.orderId],
    );
    expect(result.status).toBe('VERIFIED');
    expect(result.verified_day).toBe(DAY_TWO_DATE);
  }

  /**
   * A suitable same-specialty replacement doctor: GI specialty, authorized for service 1, active
   * staff, dedicated service point + room + day-2 shift. Inserted (not mutated from seed) so the
   * seeded doctor02 cardiology profile stays untouched.
   */
  async function seedReplacementDoctorFixture(): Promise<void> {
    if (replacementDoctorId) return;

    // pg returns bigint columns as strings; the candidate DTO uses numbers.
    replacementDoctorStaffId = Number(
      await scalar<string>(
        `INSERT INTO staff (user_id, hospital_id, department_id, staff_code, full_name, status)
         VALUES (NULL, 1, 2, 'E2E-MD3', 'BS Tiêu hóa dự phòng (E2E)', 'ACTIVE')
         RETURNING id`,
        [],
      ),
    );
    replacementDoctorId = Number(
      await scalar<string>(
        `INSERT INTO doctors
           (staff_id, hospital_id, doctor_code, specialty_id, professional_title, is_active,
            years_of_experience, license_number)
         VALUES ($1, 1, 'DOC-E2E-3', 1, 'BS.CKI', TRUE, 8, 'E2E-CCHN-003')
         RETURNING id`,
        [replacementDoctorStaffId],
      ),
    );
    await pool.query(
      `INSERT INTO doctor_service_authorizations (doctor_id, service_id, is_active) VALUES ($1, 1, TRUE)`,
      [replacementDoctorId],
    );
    replacementServicePointId = Number(
      await scalar<string>(
        `INSERT INTO queue_service_points (hospital_id, room_id, doctor_id, service_id, point_type, name, is_active)
         VALUES (1, 2, $1, 1, 'DOCTOR', 'Hàng đợi BS dự phòng (E2E)', TRUE)
         RETURNING id`,
        [replacementDoctorId],
      ),
    );
    replacementSlotId = Number(
      await scalar<string>(
        `INSERT INTO examination_slots (service_id, doctor_id, room_id, starts_at, ends_at, capacity, status)
         VALUES (1, $1, 2, '${DAY_TWO_DATE} 08:00:00', '${DAY_TWO_DATE} 09:00:00', 3, 'OPEN')
         RETURNING id`,
        [replacementDoctorId],
      ),
    );
  }

  async function restoreReplacementDoctorFixture(): Promise<void> {
    try {
      await pool.query(`UPDATE doctors SET is_active = TRUE WHERE id = $1`, [ORIGINAL_DOCTOR_ID]);
      if (replacementSlotId) await pool.query(`DELETE FROM examination_slots WHERE id = $1`, [replacementSlotId]);
      if (replacementServicePointId) {
        await pool.query(`DELETE FROM queue_service_points WHERE id = $1`, [replacementServicePointId]);
      }
      if (replacementDoctorId) {
        await pool.query(`DELETE FROM doctor_service_authorizations WHERE doctor_id = $1`, [replacementDoctorId]);
        await pool.query(`DELETE FROM doctors WHERE id = $1`, [replacementDoctorId]);
      }
      if (replacementDoctorStaffId) await pool.query(`DELETE FROM staff WHERE id = $1`, [replacementDoctorStaffId]);
    } catch (error) {
      console.warn('MULTIDAY replacement-doctor cleanup skipped:', error instanceof Error ? error.message : error);
    }
  }

  async function chargeSummary(visitId: number): Promise<{
    total_count: number;
    examination_count: number;
    examination_total: string;
    max_charge_id: number;
  }> {
    return row(
      `SELECT count(*)::int AS total_count,
              count(*) FILTER (WHERE charge_type = 'EXAMINATION')::int AS examination_count,
              coalesce(sum(unit_price) FILTER (WHERE charge_type = 'EXAMINATION'), 0)::text AS examination_total,
              coalesce(max(id), 0)::int AS max_charge_id
         FROM visit_charges WHERE visit_id = $1`,
      [visitId],
    );
  }

  async function scalar<T>(sql: string, params: unknown[] = []): Promise<T> {
    const result = await pool.query(sql, params);
    expect(result.rowCount, `expected one row for: ${sql}`).toBe(1);
    return Object.values(result.rows[0])[0] as T;
  }

  async function row<T extends Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T> {
    const result = await pool.query(sql, params);
    expect(result.rowCount, `expected one row for: ${sql}`).toBe(1);
    return result.rows[0] as T;
  }

  /** Removes a seeded visit graph (same shape as DEMO-05) so repeated runs start clean. */
  async function cleanupVisit(targetVisitId: number): Promise<void> {
    if (!targetVisitId) return;
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `UPDATE queue_fairness_states SET last_started_queue_entry_id = NULL
          WHERE last_started_queue_entry_id IN (SELECT id FROM queue_entries WHERE visit_id = $1)`,
        [targetVisitId],
      );
      await client.query(`UPDATE diagnostic_orders SET queue_entry_id = NULL WHERE visit_id = $1`, [targetVisitId]);
      await client.query(
        `UPDATE queue_entries SET diagnostic_order_id = NULL, prescription_id = NULL WHERE visit_id = $1`,
        [targetVisitId],
      );
      await client.query(
        `DELETE FROM diagnostic_result_versions
          WHERE diagnostic_result_id IN (
            SELECT id FROM diagnostic_results
             WHERE diagnostic_order_id IN (SELECT id FROM diagnostic_orders WHERE visit_id = $1))`,
        [targetVisitId],
      );
      await client.query(
        `DELETE FROM diagnostic_results
          WHERE diagnostic_order_id IN (SELECT id FROM diagnostic_orders WHERE visit_id = $1)`,
        [targetVisitId],
      );
      await client.query(`DELETE FROM clinical_session_recovery_requests WHERE visit_id = $1`, [targetVisitId]);
      await client.query(`DELETE FROM clinical_addenda WHERE visit_id = $1`, [targetVisitId]);
      await client.query(`DELETE FROM queue_entries WHERE visit_id = $1`, [targetVisitId]);
      await client.query(`DELETE FROM payment_enrollment_intents WHERE visit_id = $1`, [targetVisitId]);
      await client.query(
        `DELETE FROM payment_gateway_events
          WHERE payment_id IN (SELECT id FROM payments WHERE visit_id = $1)`,
        [targetVisitId],
      );
      await client.query(`DELETE FROM payment_allocations WHERE visit_id = $1`, [targetVisitId]);
      await client.query(`DELETE FROM payments WHERE visit_id = $1`, [targetVisitId]);
      await client.query(`DELETE FROM visit_charges WHERE visit_id = $1`, [targetVisitId]);
      await client.query(`DELETE FROM visit_return_schedules WHERE visit_id = $1`, [targetVisitId]);
      await client.query(`DELETE FROM diagnostic_orders WHERE visit_id = $1`, [targetVisitId]);
      await client.query(
        `DELETE FROM medical_record_revisions
          WHERE medical_record_id IN (SELECT id FROM medical_records WHERE visit_id = $1)`,
        [targetVisitId],
      );
      await client.query(`DELETE FROM medical_records WHERE visit_id = $1`, [targetVisitId]);
      await client.query(`DELETE FROM visit_diagnoses WHERE visit_id = $1`, [targetVisitId]);
      await client.query(`DELETE FROM notifications WHERE visit_id = $1`, [targetVisitId]);
      await client.query(`DELETE FROM prescriptions WHERE visit_id = $1`, [targetVisitId]);
      await client.query(`DELETE FROM visits WHERE id = $1`, [targetVisitId]);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      console.warn(`MULTIDAY cleanup skipped for visit ${targetVisitId}:`, error instanceof Error ? error.message : error);
    } finally {
      client.release();
    }
  }
});

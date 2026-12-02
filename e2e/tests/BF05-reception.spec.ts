import { expect, test } from '@playwright/test';
import { request as playwrightRequest, type APIRequestContext, type APIResponse } from '@playwright/test';
import type { Pool } from 'pg';

import { getSystemClock, setDemoClock } from '../fixtures/clock';
import { closeE2EPool, createE2EPool, markFeePaid } from '../fixtures/db';

/**
 * BF-05 — Reception & Queue: criteria 33, 35, 37, 38, 40.
 *
 * Everything is driven through the real HTTP API and asserted on the API responses plus the
 * `bf05_e2e` schema; no product code is edited and no product state is faked. Payment really
 * happens in the ledger: full settlement through `markFeePaid()` (fixtures/db.ts) and — only for
 * the "full amount, not any amount" edge — a deliberately partial PAID allocation inserted
 * directly in the ledger, which is exactly the state a short/partial settlement leaves behind.
 *
 * Evidence notes per criterion:
 *  33 — reception-created patient has `patients.user_id IS NULL` and NO `users` row; the same
 *       patient is checked in as a walk-in, gets a queue ticket, is called, examined, diagnosed
 *       and completes the visit with no credentials ever issued.
 *  35 — `UNPAID_EXAMINATION_FEE` on the queue board while the exam charge is unsettled; call-next
 *       refuses; full settlement of THAT charge clears the block and call-next succeeds. A partial
 *       PAID allocation (amount < unit_price) keeps the gate closed, so eligibility needs the full
 *       service charge, not merely some payment on the visit.
 *  37 — one visit, two DIAGNOSTIC orders at two service points (SP3 = DIA-CBC, SP4 = DIA-US).
 *       Starting the second while the first is IN_PROGRESS is refused by
 *       PatientSingleActiveQueueGuard; it starts only after the first completes.
 *  38 — reassign a CONFIRMED order to another compatible service point: routing history +
 *       DIAGNOSTIC_ORDER_REASSIGNED audit row, queue entry moved to the new point exactly once,
 *       and reassign refused once execution has started.
 *  40 — queue missed-turn is SKIPPED/LEFT with a QUEUE_MISSED_TURN audit row, while an appointment
 *       no-show is a separate `appointments.status` value: no queue row is ever NO_SHOW and no
 *       appointment row is ever SKIPPED. NOTE: the auto no-show sweep is a 10-real-minute
 *       background job (AppointmentLifecycleProcessor), so this spec proves the two states are
 *       distinct and not conflated; it does not wait for the sweep to fire.
 *
 * Prerequisites: isolated lane backend/frontend from run-e2e-isolated.ps1, demo clock inside the
 * morning reception window (07:30-11:30), database reset per scenario.
 */

const API_URL = (process.env.E2E_API_URL ?? 'http://localhost:5168').replace(/\/+$/, '');
const DEMO_PASSWORD = 'Demo@12345';

const CLOCK = '2026-12-01T08:30';
const QUEUE_DATE = '2026-12-01';

const RECEPTION_EMAIL = 'reception01@medflow.test';
const DOCTOR_EMAIL = 'doctor01@medflow.test';
const DIAGNOSTIC_EMAIL = 'diagnostic_staff01@medflow.test';

const EXAM_SERVICE_POINT_ID = '1';
const DEPT_GI = '2';
const EXAM_SERVICE_ID = '1';
const DOCTOR_ID = '1';
const EXAM_ROOM_ID = '1';

/** DIA-CBC → diagnostic service point 3 (room RM-005); DIA-US → point 4 (room RM-006). */
const CBC_SERVICE_ID = 5;
const US_SERVICE_ID = 6;
const CBC_SERVICE_POINT_ID = 3;
const US_SERVICE_POINT_ID = 4;

const UNPAID_EXAMINATION_FEE = 'UNPAID_EXAMINATION_FEE';

interface Session {
  accessToken: string;
  user: { id: number; email: string; roles: string[]; patientCode?: string | null };
}

interface CreatePatientResponse {
  patientId: number;
  patientCode: string;
  fullName: string;
}

interface WalkInResponse {
  visitId: number;
  visitCode: string;
  queueEntryId: number;
  queueNumber: number;
  ticketNo: string;
  queueStatus: string;
  presenceStatus: string;
  servicePointId: number | null;
  patientCode: string;
  patientName: string;
}

interface ExaminationQueueEntry {
  visitCode: string;
  patientCode: string;
  status: string;
  presenceStatus: string;
  blockedReason: string | null;
  isEligible: boolean;
  ineligibleReason: string | null;
  queueNumber: number;
  servicePointId: string;
}

interface ExaminationQueueBoard {
  queueDate: string;
  servicePoints: Array<{ servicePointId: string; entries: ExaminationQueueEntry[] }>;
}

interface CreatedDiagnosticOrder {
  orderId: number;
  orderCode: string;
  serviceId: number;
  servicePointId: number | null;
  visitChargeId: number;
  status: string;
  queueEntryId: number | null;
}

interface ReassignResponse {
  orderId: number;
  orderCode: string;
  previousServicePointId: number | null;
  assignedServicePointId: number;
  assignedServicePointName: string;
  roomId: number | null;
  queueEntryId: number | null;
  queueEntryMoved: boolean;
  queueStatus: string | null;
  routingHistoryId: number;
}

const RUN_TAG = Date.now().toString().slice(-7);

test.describe.configure({ mode: 'serial' });

test.describe('BF-05 — reception & queue', () => {
  let pool: Pool;
  let api: APIRequestContext;
  let reception: Session;
  let doctor: Session;
  let diagnosticStaff: Session;

  /** Everything seeded by this spec, so afterAll can remove only that. */
  const createdVisitIds: number[] = [];
  const createdPatientIds: number[] = [];
  const createdServicePointIds: number[] = [];
  const createdAppointmentIds: number[] = [];

  let originalRoomCapacity: number | null = null;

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

    // Walk-in registration and check-in are refused outside 07:30-11:30 / 13:30-16:30.
    const clock = await setDemoClock(CLOCK);
    if (clock.status !== 200) {
      throw new Error(`Unable to pin the demo clock (${clock.status}): ${clock.body}`);
    }

    // This spec deliberately keeps several same-day visits open at RM-001 (each criterion owns its
    // own patient/visit). The seeded room capacity of 2 is a demo limit, not part of BF-05, so the
    // lane is widened for the spec and restored afterwards.
    const room = await pool.query<{ capacity: number | null }>(
      `SELECT capacity FROM hospital_rooms WHERE id = ${EXAM_ROOM_ID}`,
    );
    if (room.rowCount !== 1) {
      throw new Error(`Examination room ${EXAM_ROOM_ID} not found.`);
    }
    originalRoomCapacity = room.rows[0].capacity;
    await pool.query(`UPDATE hospital_rooms SET capacity = 10 WHERE id = $1`, [Number(EXAM_ROOM_ID)]);

    reception = await login(RECEPTION_EMAIL);
    doctor = await login(DOCTOR_EMAIL);
    diagnosticStaff = await login(DIAGNOSTIC_EMAIL);
  });

  test.afterAll(async () => {
    try {
      if (originalRoomCapacity !== null) {
        await pool.query(`UPDATE hospital_rooms SET capacity = $1 WHERE id = $2`, [
          originalRoomCapacity,
          Number(EXAM_ROOM_ID),
        ]);
      }
      await cleanupOwnData();
    } finally {
      await api?.dispose();
      await closeE2EPool(pool);
    }
  });

  // ---------------------------------------------------------------------------------------------
  // Criterion 33 — patient without a user account
  // ---------------------------------------------------------------------------------------------
  test('33: walk-in patient without any user account is checked in, queued and treated', async () => {
    const patient = await createPatientAtReception('BN Không Tài Khoản', 33);

    // The profile exists with NO login credential of any kind.
    const profile = await pool.query<{ id: string; user_id: string | null }>(
      `SELECT id, user_id FROM patients WHERE patient_code = $1`,
      [patient.patientCode],
    );
    expect(profile.rowCount).toBe(1);
    expect(profile.rows[0].user_id).toBeNull();

    const loginRows = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count
         FROM users u
         JOIN patients p ON p.user_id = u.id
        WHERE p.patient_code = $1`,
      [patient.patientCode],
    );
    expect(Number(loginRows.rows[0].count)).toBe(0);

    // Reception checks the patient in at the counter (no appointment, no portal account).
    const walkIn = await createWalkIn(patient.patientCode);
    expect(walkIn.queueEntryId).toBeGreaterThan(0);
    expect(walkIn.queueNumber).toBeGreaterThan(0);

    const entryAfterCheckIn = await queueEntryRow(walkIn.visitId);
    expect(entryAfterCheckIn.status).toBe('WAITING');
    expect(entryAfterCheckIn.presence_status).toBe('PRESENT');
    expect(entryAfterCheckIn.appointment_id).toBeNull();

    // Pay the exam fee and call the walk-in at doctor01's service point.
    await markFeePaid(pool, { visitCode: walkIn.visitCode });
    const called = await callNext(EXAM_SERVICE_POINT_ID);
    expect(called.status()).toBe(200);
    const calledBody = (await called.json()) as { calledEntry?: { visitCode?: string } };
    expect(calledBody.calledEntry?.visitCode).toBe(walkIn.visitCode);

    // Complete a clinical flow: open → examination → diagnosis → completion.
    await expectOk(await openConsultation(walkIn.visitCode), 'open consultation');
    await expectOk(await recordClinicalExamination(walkIn.visitCode), 'clinical examination');
    await expectOk(
      await recordDiagnosis(walkIn.visitCode, 'Viêm dạ dày', 'K29.5'),
      'diagnosis',
    );
    const completed = await completeVisit(walkIn.visitCode);
    await expectOk(completed, 'complete visit');

    const visit = await visitRow(walkIn.visitId);
    expect(visit.status).toBe('COMPLETED');

    const queue = await queueEntryRow(walkIn.visitId);
    expect(queue.status).toBe('COMPLETED');

    // Still no credential was ever attached to the patient.
    const afterProfile = await pool.query<{ user_id: string | null }>(
      `SELECT user_id FROM patients WHERE patient_code = $1`,
      [patient.patientCode],
    );
    expect(afterProfile.rows[0].user_id).toBeNull();
  });

  // ---------------------------------------------------------------------------------------------
  // Criterion 35 — financial gate + queue eligibility (per-charge, full amount)
  // ---------------------------------------------------------------------------------------------
  test('35: queue entry is BLOCKED while its charge is unpaid and eligible once fully paid', async () => {
    const patient = await createPatientAtReception('BN Cổng Tài Chính', 35);
    const walkIn = await createWalkIn(patient.patientCode);

    // --- unpaid: blocked on the board, refused by call-next --------------------------------
    const unpaidEntry = await findExaminationQueueEntry(walkIn.visitCode);
    expect(unpaidEntry.blockedReason).toBe(UNPAID_EXAMINATION_FEE);
    expect(unpaidEntry.isEligible).toBe(false);
    expect(unpaidEntry.status).toBe('WAITING');

    const refused = await callNext(EXAM_SERVICE_POINT_ID);
    expect(refused.status()).toBe(409);
    expect((await problemDetail(refused)).detail).toContain('chưa hoàn tất thanh toán');

    // The gate is derived from the charge ledger (not persisted on the queue row): the entry stays
    // WAITING and only the board/call-next expose the block.
    const unpaidRow = await queueEntryRow(walkIn.visitId);
    expect(unpaidRow.status).toBe('WAITING');

    // --- full settlement of the examination charge unlocks eligibility ---------------------
    const payment = await markFeePaid(pool, { visitCode: walkIn.visitCode });
    expect(payment.amount).toBeGreaterThan(0);

    const paidEntry = await findExaminationQueueEntry(walkIn.visitCode);
    expect(paidEntry.blockedReason).toBeNull();
    expect(paidEntry.isEligible).toBe(true);

    const called = await callNext(EXAM_SERVICE_POINT_ID);
    expect(called.status()).toBe(200);
    const calledBody = (await called.json()) as { calledEntry?: { visitCode?: string } };
    expect(calledBody.calledEntry?.visitCode).toBe(walkIn.visitCode);

    const calledRow = await queueEntryRow(walkIn.visitId);
    expect(calledRow.status).toBe('CALLED');
    expect(calledRow.blocked_reason).toBeNull();

    // Release the room for the later call-next scenarios (a called-but-unattended turn).
    const release = await postReception(
      `/api/v1/reception/queue-entries/${calledRow.id}/missed-turn`,
      {
        servicePointId: EXAM_SERVICE_POINT_ID,
        reason: 'E2E BF-05 #35: kết thúc lượt gọi để giải phóng phòng cho kịch bản kế tiếp',
        expectedStateVersion: Number(calledRow.state_version),
      },
    );
    expect(release.status()).toBe(200);
  });

  test('35e: a partial PAID allocation smaller than the charge never unlocks the queue', async () => {
    const patient = await createPatientAtReception('BN Trả Thiếu', 351);
    const walkIn = await createWalkIn(patient.patientCode);

    const charge = await examinationCharge(walkIn.visitId);
    const unitPrice = Number(charge.unit_price);
    expect(unitPrice).toBeGreaterThan(0);
    const partialAmount = Math.floor(unitPrice / 2);

    // Real ledger state of a short payment: a PAID allocation below the charge's unit price.
    const partial = await insertPartialPaidAllocation(walkIn.visitId, charge.id, partialAmount);
    expect(partial.allocationId).toBeGreaterThan(0);

    const allocation = await pool.query<{ allocated_amount: string; status: string }>(
      `SELECT allocated_amount, status FROM payment_allocations WHERE id = $1`,
      [partial.allocationId],
    );
    expect(allocation.rows[0].status).toBe('PAID');
    expect(Number(allocation.rows[0].allocated_amount)).toBe(partialAmount);

    const entry = await findExaminationQueueEntry(walkIn.visitCode);
    expect(entry.blockedReason).toBe(UNPAID_EXAMINATION_FEE);
    expect(entry.isEligible).toBe(false);

    const refused = await callNext(EXAM_SERVICE_POINT_ID);
    expect(refused.status()).toBe(409);
    expect((await problemDetail(refused)).detail).toContain('chưa hoàn tất thanh toán');

    const row = await queueEntryRow(walkIn.visitId);
    expect(row.status).toBe('WAITING');
  });

  // ---------------------------------------------------------------------------------------------
  // Criterion 37 — no simultaneous service at multiple points
  // ---------------------------------------------------------------------------------------------
  test('37: a patient IN_PROGRESS at one CLS point cannot start at a second point', async () => {
    const patient = await createPatientAtReception('BN Hai Điểm CLS', 37);
    const visit = await seedVisitWithDiagnosticOrders(patient.patientCode, [CBC_SERVICE_ID, US_SERVICE_ID]);

    const cbc = visit.orders.find((order) => order.serviceId === CBC_SERVICE_ID);
    const us = visit.orders.find((order) => order.serviceId === US_SERVICE_ID);
    expect(cbc, 'DIA-CBC order').toBeTruthy();
    expect(us, 'DIA-US order').toBeTruthy();
    expect(cbc!.servicePointId).toBe(CBC_SERVICE_POINT_ID);
    expect(us!.servicePointId).toBe(US_SERVICE_POINT_ID);

    const received = await receivePatient(cbc!.orderCode);
    expect(received.status(), await received.text()).toBe(200);
    const cbcEntry = await pool.query<{ status: string; service_point_id: string | null }>(
      `SELECT status, service_point_id FROM queue_entries WHERE diagnostic_order_id = $1`,
      [cbc!.orderId],
    );
    expect(cbcEntry.rowCount).toBe(1);
    expect(cbcEntry.rows[0].status).toBe('READY');
    expect(Number(cbcEntry.rows[0].service_point_id)).toBe(CBC_SERVICE_POINT_ID);

    expect((await startOrder(cbc!.orderCode)).status()).toBe(200);
    const cbcRow = await diagnosticOrderRow(cbc!.orderId);
    expect(cbcRow.status).toBe('IN_PROGRESS');
    expect(await activeDiagnosticEntryCount(visit.visitId)).toBe(1);

    // Second point: same patient cannot be called/started while the first is in service.
    const blocked = await startOrder(us!.orderCode);
    expect(blocked.status()).toBe(409);
    const detail = (await problemDetail(blocked)).detail;
    expect(detail).toMatch(/ACTIVE_QUEUE_ALREADY_EXISTS|PATIENT_BUSY_AT_ANOTHER_POINT/);

    const usRow = await diagnosticOrderRow(us!.orderId);
    expect(usRow.status).toBe('CONFIRMED');
    expect(usRow.queue_entry_id).toBeNull();
    expect(await activeDiagnosticEntryCount(visit.visitId)).toBe(1);

    // Only after the first service completes may the second start.
    await expectOk(await completeOrder(cbc!.orderCode), 'complete DIA-CBC');
    const cbcCompleted = await diagnosticOrderRow(cbc!.orderId);
    expect(['COMPLETED', 'PERFORMED_AWAITING_RESULT']).toContain(cbcCompleted.status);

    const startedSecond = await startOrder(us!.orderCode);
    expect(startedSecond.status()).toBe(200);
    const usActive = await diagnosticOrderRow(us!.orderId);
    expect(usActive.status).toBe('IN_PROGRESS');
    expect(usActive.queue_entry_id).not.toBeNull();
    expect(await activeDiagnosticEntryCount(visit.visitId)).toBe(1);
  });

  // ---------------------------------------------------------------------------------------------
  // Criterion 38 — reassign service point
  // ---------------------------------------------------------------------------------------------
  test('38: reassignment is audited, moves the single queue entry, and is refused once started', async () => {
    const patient = await createPatientAtReception('BN Điều Phối CLS', 38);
    const visit = await seedVisitWithDiagnosticOrders(patient.patientCode, [US_SERVICE_ID]);
    const order = visit.orders[0];
    expect(order.servicePointId).toBe(US_SERVICE_POINT_ID);

    // A second compatible DIAGNOSTIC point (shared point on room RM-007, same department 4).
    const targetPointId = await createSharedDiagnosticServicePoint();
    expect(targetPointId).not.toBe(US_SERVICE_POINT_ID);

    const reassign = await postReception(`/api/v1/reception/diagnostic-orders/${order.orderCode}/reassign`, {
      targetServicePointId: targetPointId,
      reason: 'E2E BF-05 #38: điều phối lại sang điểm cận lâm sàng còn trống',
    });
    expect(reassign.status()).toBe(200);
    const moved = (await reassign.json()) as ReassignResponse;
    expect(moved.orderId).toBe(order.orderId);
    expect(moved.previousServicePointId).toBe(US_SERVICE_POINT_ID);
    expect(moved.assignedServicePointId).toBe(targetPointId);
    expect(moved.queueEntryId).toBeNull();
    expect(moved.queueEntryMoved).toBe(false);
    expect(moved.routingHistoryId).toBeGreaterThan(0);

    // Recorded: order row, routing history and the DIAGNOSTIC_ORDER_REASSIGNED audit entry.
    const orderRow = await diagnosticOrderRow(order.orderId);
    expect(Number(orderRow.assigned_service_point_id)).toBe(targetPointId);

    const history = await pool.query<{
      source: string;
      from_service_point_id: string | null;
      to_service_point_id: string;
    }>(
      `SELECT source, from_service_point_id, to_service_point_id
         FROM diagnostic_order_routing_history
        WHERE diagnostic_order_id = $1
        ORDER BY id DESC
        LIMIT 1`,
      [order.orderId],
    );
    expect(history.rowCount).toBe(1);
    expect(history.rows[0].source).toBe('MANUAL_REASSIGN');
    expect(Number(history.rows[0].from_service_point_id)).toBe(US_SERVICE_POINT_ID);
    expect(Number(history.rows[0].to_service_point_id)).toBe(targetPointId);

    const audit = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count
         FROM audit_logs
        WHERE action = 'DIAGNOSTIC_ORDER_REASSIGNED'
          AND entity_id = $1`,
      [order.orderCode],
    );
    expect(Number(audit.rows[0].count)).toBe(1);

    // No patient was double-called: still no queue entry for this order.
    const entriesBeforeReceive = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM queue_entries WHERE diagnostic_order_id = $1`,
      [order.orderId],
    );
    expect(Number(entriesBeforeReceive.rows[0].count)).toBe(0);

    // The patient is received exactly once, at the new point.
    expect((await receivePatient(order.orderCode)).status()).toBe(200);
    const entryRow = await pool.query<{ id: string; service_point_id: string; status: string }>(
      `SELECT id, service_point_id, status FROM queue_entries WHERE diagnostic_order_id = $1`,
      [order.orderId],
    );
    expect(entryRow.rowCount).toBe(1);
    expect(Number(entryRow.rows[0].service_point_id)).toBe(targetPointId);
    expect(entryRow.rows[0].status).toBe('READY');

    expect((await startOrder(order.orderCode)).status()).toBe(200);

    // Started → reassignment is refused and nothing moves.
    const blocked = await postReception(`/api/v1/reception/diagnostic-orders/${order.orderCode}/reassign`, {
      targetServicePointId: US_SERVICE_POINT_ID,
      reason: 'E2E BF-05 #38: phải bị chặn khi đang thực hiện dịch vụ',
    });
    expect(blocked.status()).toBe(409);
    expect((await problemDetail(blocked)).detail).toContain(
      'Không thể điều phối lại khi bệnh nhân đang thực hiện dịch vụ cận lâm sàng',
    );

    const unchanged = await diagnosticOrderRow(order.orderId);
    expect(Number(unchanged.assigned_service_point_id)).toBe(targetPointId);
    const historiesAfter = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count
         FROM diagnostic_order_routing_history
        WHERE diagnostic_order_id = $1 AND source = 'MANUAL_REASSIGN'`,
      [order.orderId],
    );
    expect(Number(historiesAfter.rows[0].count)).toBe(1);
  });

  // ---------------------------------------------------------------------------------------------
  // Criterion 40 — no-show (appointment) vs missed turn (queue)
  // ---------------------------------------------------------------------------------------------
  test('40: queue missed-turn (SKIPPED/LEFT) is a different state from appointment no-show', async () => {
    // --- (a) called but absent → queue missed turn -----------------------------------------
    const patient = await createPatientAtReception('BN Qua Lượt', 40);
    const walkIn = await createWalkIn(patient.patientCode);
    await markFeePaid(pool, { visitCode: walkIn.visitCode });

    const called = await callNext(EXAM_SERVICE_POINT_ID);
    expect(called.status()).toBe(200);
    const calledBody = (await called.json()) as { calledEntry?: { visitCode?: string } };
    expect(calledBody.calledEntry?.visitCode).toBe(walkIn.visitCode);

    const calledRow = await queueEntryRow(walkIn.visitId);
    expect(calledRow.status).toBe('CALLED');

    const reason = 'E2E BF-05 #40: gọi tên nhưng bệnh nhân vắng mặt';
    const missed = await postReception(
      `/api/v1/reception/queue-entries/${calledRow.id}/missed-turn`,
      {
        servicePointId: EXAM_SERVICE_POINT_ID,
        reason,
        expectedStateVersion: Number(calledRow.state_version),
      },
    );
    expect(missed.status()).toBe(200);
    const missedBody = (await missed.json()) as {
      action: string;
      previousStatus: string;
      currentStatus: string;
      presenceStatus: string;
      blockedReason: string | null;
    };
    expect(missedBody.action).toBe('MISSED_TURN');
    expect(missedBody.previousStatus).toBe('CALLED');
    expect(missedBody.currentStatus).toBe('SKIPPED');
    expect(missedBody.presenceStatus).toBe('LEFT');

    const skippedRow = await queueEntryRow(walkIn.visitId);
    expect(skippedRow.status).toBe('SKIPPED');
    expect(skippedRow.presence_status).toBe('LEFT');
    expect(skippedRow.started_at).toBeNull();
    expect(skippedRow.blocked_reason).toBe(reason);

    // The queue used its own state; the appointment no-show state was not written.
    const missedAudit = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count
         FROM audit_logs
        WHERE action = 'QUEUE_MISSED_TURN' AND entity_id = $1`,
      [String(skippedRow.id)],
    );
    expect(Number(missedAudit.rows[0].count)).toBe(1);

    // --- (b) booked but never arrived → an appointment, not a queue entry -------------------
    const booked = await bookAppointmentForTomorrow();
    const appointmentRow = await pool.query<{ status: string }>(
      `SELECT status FROM appointments WHERE id = $1`,
      [booked.appointmentId],
    );
    expect(appointmentRow.rowCount).toBe(1);
    expect(['BOOKED', 'CONFIRMED']).toContain(appointmentRow.rows[0].status);

    const appointmentVisit = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM visits WHERE appointment_id = $1`,
      [booked.appointmentId],
    );
    expect(Number(appointmentVisit.rows[0].count)).toBe(0);
    const appointmentQueues = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM queue_entries WHERE appointment_id = $1`,
      [booked.appointmentId],
    );
    expect(Number(appointmentQueues.rows[0].count)).toBe(0);

    // --- (c) the two lifecycles use disjoint status vocabularies ---------------------------
    // A missed turn is a QUEUE state (SKIPPED). A no-show is an APPOINTMENT state (NO_SHOW).
    const queueNoShow = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count
         FROM queue_entries
        WHERE upper(btrim(status)) IN ('NO_SHOW')`,
    );
    expect(Number(queueNoShow.rows[0].count)).toBe(0);

    const appointmentSkipped = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count
         FROM appointments
        WHERE upper(btrim(status)) IN ('SKIPPED', 'MISSED', 'PASSED')`,
    );
    expect(Number(appointmentSkipped.rows[0].count)).toBe(0);

    // The missed-turn queue row is SKIPPED; the never-arrived appointment is not.
    const missedStatuses = await pool.query<{ status: string }>(
      `SELECT status FROM queue_entries WHERE id = $1`,
      [skippedRow.id],
    );
    expect(missedStatuses.rows[0].status).toBe('SKIPPED');
    expect(appointmentRow.rows[0].status).not.toBe('SKIPPED');

    // The auto no-show sweep (10-minute background job) is the only writer of
    // appointments.status = NO_SHOW with audit APPOINTMENT_AUTO_NO_SHOW; it has not fired for the
    // appointment booked above, so no appointment was silently written off as "missed turn".
    const autoNoShowForAppointment = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count
         FROM audit_logs
        WHERE action = 'APPOINTMENT_AUTO_NO_SHOW'
          AND entity_id = $1`,
      [String(booked.appointmentId)],
    );
    expect(Number(autoNoShowForAppointment.rows[0].count)).toBe(0);
  });

  // ---------------------------------------------------------------------------------------------
  // Helpers that share the describe's pool/api/sessions
  // ---------------------------------------------------------------------------------------------

  function authHeader(session: Session): Record<string, string> {
    return { Authorization: `Bearer ${session.accessToken}` };
  }

  async function login(email: string): Promise<Session> {
    const response = await api.post('/api/v1/auth/login', {
      data: { email, password: DEMO_PASSWORD },
    });
    if (!response.ok()) {
      throw new Error(`Login failed for ${email} (${response.status()}): ${await response.text()}`);
    }
    return (await response.json()) as Session;
  }

  async function expectOk(response: APIResponse, label: string): Promise<void> {
    if (!response.ok()) {
      throw new Error(`${label} failed (${response.status()}): ${await response.text()}`);
    }
  }

  async function problemDetail(response: APIResponse): Promise<{ detail: string }> {
    const body = (await response.json()) as { detail?: string; title?: string };
    return { detail: body.detail ?? body.title ?? '' };
  }

  async function getReception(path: string): Promise<APIResponse> {
    return api.get(path, { headers: authHeader(reception) });
  }

  async function postReception(path: string, data: unknown): Promise<APIResponse> {
    return api.post(path, { headers: authHeader(reception), data });
  }

  async function postDoctor(path: string, data: unknown): Promise<APIResponse> {
    return api.post(path, { headers: authHeader(doctor), data });
  }

  async function postDiagnostic(path: string, data: unknown): Promise<APIResponse> {
    return api.post(path, { headers: authHeader(diagnosticStaff), data });
  }

  async function createPatientAtReception(namePrefix: string, seq: number): Promise<CreatePatientResponse> {
    const response = await postReception('/api/v1/reception/patients', {
      fullName: `${namePrefix} ${RUN_TAG}-${seq}`,
      dateOfBirth: '1990-01-01',
      gender: 'MALE',
      phone: `09${String(Date.now() + seq * 7331).slice(-8)}`,
      address: `Số ${seq} đường E2E, Quận 1, TP.HCM`,
      identityCard: `079${String(Date.now() + seq * 977).slice(-9)}`,
    });
    await expectOk(response, 'create patient at reception');
    const created = (await response.json()) as CreatePatientResponse;
    expect(created.patientCode).toMatch(/^BN-\d{4}-\d{4}$/);
    expect(created.patientId).toBeGreaterThan(0);
    createdPatientIds.push(created.patientId);
    return created;
  }

  async function createWalkIn(patientCode: string): Promise<WalkInResponse> {
    const response = await postReception('/api/v1/reception/visits/walk-in', {
      patientCode,
      departmentId: DEPT_GI,
      serviceId: EXAM_SERVICE_ID,
      reasonForVisit: 'E2E BF-05: đau thượng vị kéo dài, cần khám tiêu hóa',
      priority: 'NORMAL',
      paymentMethod: 'CASHIER',
      isIdentityVerified: true,
      doctorId: DOCTOR_ID,
      examinationRoomId: EXAM_ROOM_ID,
    });
    await expectOk(response, 'create walk-in visit');
    const created = (await response.json()) as WalkInResponse;
    expect(created.visitCode).toMatch(/^VIS-\d{6}-\d{4}$/);
    expect(created.queueStatus).toBe('WAITING');
    createdVisitIds.push(created.visitId);
    return created;
  }

  async function callNext(servicePointId: string): Promise<APIResponse> {
    return postReception(`/api/v1/queue/service-points/${servicePointId}/call-next`, {});
  }

  async function openConsultation(visitCode: string): Promise<APIResponse> {
    return postDoctor(`/api/v1/doctor/consultation/${visitCode}/open`, {});
  }

  async function recordClinicalExamination(visitCode: string): Promise<APIResponse> {
    return postDoctor(`/api/v1/doctor/consultation/${visitCode}/clinical-examination`, {
      presentingComplaint: 'Đau thượng vị kéo dài 3 ngày',
      symptomHistory: 'Đau sau ăn, đầy hơi, không nôn máu',
      bpSystolicMmhg: 120,
      bpDiastolicMmhg: 78,
      pulseBpm: 80,
      temperatureC: 36.7,
      spo2Percent: 98,
      clinicalFindings: 'Bụng mềm, ấn đau nhẹ vùng thượng vị',
      clinicalConclusion: 'Theo dõi viêm dạ dày',
      isConfirmed: true,
    });
  }

  async function recordDiagnosis(
    visitCode: string,
    clinicalDiagnosis: string,
    icd10: string,
  ): Promise<APIResponse> {
    return postDoctor(`/api/v1/doctor/consultation/${visitCode}/diagnosis`, {
      primaryIcd10Code: icd10,
      primaryClinicalDiagnosis: clinicalDiagnosis,
      clinicalConclusion: clinicalDiagnosis,
      isConfirmed: true,
    });
  }

  async function completeVisit(visitCode: string): Promise<APIResponse> {
    return postDoctor(`/api/v1/doctor/consultation/${visitCode}/complete`, {
      clinicalConclusion: 'Viêm dạ dày, theo dõi ngoại trú',
      dischargeInstructions: 'Uống thuốc đúng liều, ăn đúng giờ',
      confirmNoPrescription: true,
    });
  }

  async function createDiagnosticOrders(
    visitCode: string,
    serviceIds: number[],
  ): Promise<CreatedDiagnosticOrder[]> {
    const response = await postDoctor(`/api/v1/doctor/consultation/${visitCode}/diagnostic-orders`, {
      items: serviceIds.map((serviceId) => ({
        serviceId,
        requiredForConclusion: true,
        priority: 'NORMAL',
        instruction: 'E2E BF-05: thực hiện theo hướng dẫn của khoa cận lâm sàng',
      })),
      transitionToAwaitingResults: true,
      clinicalNote: 'E2E BF-05: ghi nhận diễn biến và chỉ định cận lâm sàng',
    });
    await expectOk(response, 'create diagnostic orders');
    const body = (await response.json()) as { createdDiagnosticOrders?: CreatedDiagnosticOrder[] };
    const created = body.createdDiagnosticOrders ?? [];
    if (created.length !== serviceIds.length) {
      throw new Error(
        `Expected ${serviceIds.length} created diagnostic orders, got ${created.length}: ${JSON.stringify(body)}`,
      );
    }
    return created;
  }

  async function confirmOrder(orderCode: string): Promise<APIResponse> {
    return postDiagnostic(`/api/v1/diagnostic/orders/${orderCode}/confirm`, {
      isEligibilityVerified: true,
      patientPresent: true,
    });
  }

  async function receivePatient(orderCode: string): Promise<APIResponse> {
    return postDiagnostic(`/api/v1/diagnostic/orders/${orderCode}/receive`, {
      isPatientPresent: true,
      isIdentityVerified: true,
      isPreparationVerified: true,
    });
  }

  async function startOrder(orderCode: string): Promise<APIResponse> {
    return postDiagnostic(`/api/v1/diagnostic/orders/${orderCode}/start`, {});
  }

  async function completeOrder(orderCode: string): Promise<APIResponse> {
    return postDiagnostic(`/api/v1/diagnostic/orders/${orderCode}/complete`, {});
  }

  /**
   * Shared seeding for criteria 37/38: walk-in → exam settlement → call → consultation → CLS
   * orders at their assigned points → per-charge settlement → staff confirmation.
   */
  async function seedVisitWithDiagnosticOrders(
    patientCode: string,
    serviceIds: number[],
  ): Promise<{ visitId: number; visitCode: string; orders: CreatedDiagnosticOrder[] }> {
    const walkIn = await createWalkIn(patientCode);

    const examPayment = await markFeePaid(pool, { visitCode: walkIn.visitCode });
    expect(examPayment.amount).toBeGreaterThan(0);

    const called = await callNext(EXAM_SERVICE_POINT_ID);
    expect(called.status()).toBe(200);
    const calledBody = (await called.json()) as { calledEntry?: { visitCode?: string } };
    expect(calledBody.calledEntry?.visitCode).toBe(walkIn.visitCode);

    await expectOk(await openConsultation(walkIn.visitCode), 'open consultation');
    await expectOk(await recordClinicalExamination(walkIn.visitCode), 'clinical examination');

    const orders = await createDiagnosticOrders(walkIn.visitCode, serviceIds);
    expect(orders.map((order) => order.status)).toEqual(serviceIds.map(() => 'ORDERED'));

    // Pay each diagnostic charge in full (per-charge settlement, not a visit-wide lump sum).
    const payment = await markFeePaid(pool, {
      visitCode: walkIn.visitCode,
      chargeIds: orders.map((order) => order.visitChargeId),
    });
    expect(payment.chargeIds.sort()).toEqual(
      orders.map((order) => order.visitChargeId).sort(),
    );
    expect(payment.amount).toBeGreaterThan(0);

    for (const order of orders) {
      const confirmed = await confirmOrder(order.orderCode);
      expect(confirmed.status(), await confirmed.text()).toBe(200);
    }

    const confirmedRows = await pool.query<{ status: string; queue_entry_id: string | null }>(
      `SELECT status, queue_entry_id FROM diagnostic_orders WHERE visit_id = $1 ORDER BY id`,
      [walkIn.visitId],
    );
    expect(confirmedRows.rowCount).toBe(serviceIds.length);
    for (const row of confirmedRows.rows) {
      expect(row.status).toBe('CONFIRMED');
      expect(row.queue_entry_id).toBeNull();
    }

    return { visitId: walkIn.visitId, visitCode: walkIn.visitCode, orders };
  }

  async function findExaminationQueueEntry(visitCode: string): Promise<ExaminationQueueEntry> {
    const response = await getReception(
      `/api/v1/reception/examination-queue?queueDate=${QUEUE_DATE}`,
    );
    await expectOk(response, 'examination queue board');
    const board = (await response.json()) as ExaminationQueueBoard;
    for (const point of board.servicePoints) {
      const entry = point.entries.find((candidate) => candidate.visitCode === visitCode);
      if (entry) {
        return entry;
      }
    }
    throw new Error(`Queue entry for ${visitCode} not found on the examination queue board.`);
  }

  async function queueEntryRow(visitId: number): Promise<{
    id: number;
    status: string;
    presence_status: string;
    blocked_reason: string | null;
    state_version: number;
    appointment_id: string | null;
    started_at: Date | null;
    service_point_id: string | null;
  }> {
    const result = await pool.query<{
      id: string;
      status: string;
      presence_status: string;
      blocked_reason: string | null;
      state_version: number;
      appointment_id: string | null;
      started_at: Date | null;
      service_point_id: string | null;
    }>(
      `SELECT id, status, presence_status, blocked_reason, state_version, appointment_id, started_at, service_point_id
         FROM queue_entries
        WHERE visit_id = $1 AND upper(queue_type) = 'EXAMINATION'
        ORDER BY id DESC
        LIMIT 1`,
      [visitId],
    );
    if (result.rowCount !== 1) {
      throw new Error(`No EXAMINATION queue entry for visit ${visitId}`);
    }
    const row = result.rows[0];
    return { ...row, id: Number(row.id) };
  }

  async function visitRow(visitId: number): Promise<{ status: string }> {
    const result = await pool.query<{ status: string }>(
      `SELECT status FROM visits WHERE id = $1`,
      [visitId],
    );
    if (result.rowCount !== 1) {
      throw new Error(`Visit ${visitId} not found`);
    }
    return result.rows[0];
  }

  async function diagnosticOrderRow(orderId: number): Promise<{
    status: string;
    assigned_service_point_id: string | null;
    queue_entry_id: string | null;
  }> {
    const result = await pool.query<{
      status: string;
      assigned_service_point_id: string | null;
      queue_entry_id: string | null;
    }>(
      `SELECT status, assigned_service_point_id, queue_entry_id FROM diagnostic_orders WHERE id = $1`,
      [orderId],
    );
    if (result.rowCount !== 1) {
      throw new Error(`Diagnostic order ${orderId} not found`);
    }
    return result.rows[0];
  }

  async function activeDiagnosticEntryCount(visitId: number): Promise<number> {
    const result = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count
         FROM queue_entries
        WHERE visit_id = $1
          AND upper(queue_type) = 'DIAGNOSTIC'
          AND completed_at IS NULL
          AND upper(status) IN ('WAITING', 'READY', 'CALLED', 'IN_PROGRESS')`,
      [visitId],
    );
    return Number(result.rows[0].count);
  }

  async function examinationCharge(visitId: number): Promise<{ id: number; unit_price: string }> {
    const result = await pool.query<{ id: string; unit_price: string }>(
      `SELECT id, unit_price
         FROM visit_charges
        WHERE visit_id = $1 AND charge_type = 'EXAMINATION' AND status = 'ACTIVE'
        ORDER BY id
        LIMIT 1`,
      [visitId],
    );
    if (result.rowCount !== 1) {
      throw new Error(`No ACTIVE EXAMINATION charge for visit ${visitId}`);
    }
    return { id: Number(result.rows[0].id), unit_price: result.rows[0].unit_price };
  }

  async function insertPartialPaidAllocation(
    visitId: number,
    chargeId: number,
    amount: number,
  ): Promise<{ paymentId: number; allocationId: number }> {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const paymentCode = `PT-BF05-PARTIAL-${RUN_TAG}-${Date.now().toString(36).toUpperCase()}`;
      const payment = await client.query<{ id: string }>(
        `INSERT INTO payments
           (payment_code, visit_id, amount, status, paid_at, created_at, payment_scope, external_reference)
         VALUES
           ($1, $2, $3, 'PAID',
            (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'),
            (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'),
            'ALLOCATED', $4)
         RETURNING id`,
        [paymentCode, visitId, amount, `E2E-BF05-${paymentCode}`],
      );
      const paymentId = Number(payment.rows[0].id);
      const allocation = await client.query<{ id: string }>(
        `INSERT INTO payment_allocations
           (payment_id, visit_charge_id, visit_id, allocated_amount, status)
         VALUES ($1, $2, $3, $4, 'PAID')
         RETURNING id`,
        [paymentId, chargeId, visitId, amount],
      );
      await client.query('COMMIT');
      return { paymentId, allocationId: Number(allocation.rows[0].id) };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  /** Adds a shared DIAGNOSTIC point on an active diagnostic room in the same department as DIA-US. */
  async function createSharedDiagnosticServicePoint(): Promise<number> {
    const nextId = await pool.query<{ id: string }>(
      `SELECT coalesce(max(id), 0) + 1 AS id FROM queue_service_points`,
    );
    const id = Number(nextId.rows[0].id);
    await pool.query(
      `INSERT INTO queue_service_points (id, hospital_id, room_id, service_id, point_type, name, is_active)
       VALUES ($1, 1, 7, NULL, 'DIAGNOSTIC', $2, TRUE)`,
      [id, `E2E BF-05 dùng chung ${RUN_TAG}`],
    );
    // Room-scoped CLS: the new point must be assigned to the E2E CLS staff, otherwise receive/
    // start fail closed with a 403 and the reassignment criterion cannot be driven.
    await pool.query(
      `INSERT INTO diagnostic_staff_assignments
         (staff_id, service_point_id, hospital_id, effective_from, effective_to, is_active, reason, created_at)
       SELECT s.id, $1, 1, DATE '2026-01-01', NULL, TRUE,
              'E2E fixture: BF-05 shared CLS point', now()
         FROM users u
         JOIN staff s ON s.user_id = u.id AND s.hospital_id IS NOT NULL
        WHERE lower(btrim(u.email)) IN ('diagnostic_staff01@medflow.test', 'diagnostic_staff02@medflow.test')
          AND NOT EXISTS (
            SELECT 1 FROM diagnostic_staff_assignments a
             WHERE a.staff_id = s.id
               AND a.service_point_id = $1
               AND a.is_active)`,
      [id],
    );
    createdServicePointIds.push(id);
    return id;
  }

  /**
   * Books a REAL appointment for the seeded patient account for an upcoming bookable day and
   * never checks it in. It is the "booked but never arrived" side of criterion 40; the
   * credential-free walk-in profiles created above are unrelated to it.
   */
  async function bookAppointmentForTomorrow(): Promise<{
    appointmentId: number;
    appointmentCode: string;
    dateIso: string;
  }> {
    const patientSession = await login('patient01@medflow.test');
    const clock = await getSystemClock(api);
    const demoToday = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Ho_Chi_Minh',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date(clock.nowUtc));
    const notBefore = addDaysIso(demoToday, 1);

    const self = await pool.query<{ id: string }>(
      `SELECT id FROM patients WHERE user_id IS NOT NULL ORDER BY id LIMIT 1`,
    );
    if (self.rowCount !== 1) {
      throw new Error('Seeded patient account not found.');
    }
    const ownerPatientId = Number(self.rows[0].id);

    // Booking is lead-time constrained; walk the bookable days the doctor calendar exposes.
    for (const pair of [
      { doctorId: DOCTOR_ID, serviceId: EXAM_SERVICE_ID },
      { doctorId: '2', serviceId: '2' },
    ]) {
      const response = await api.get(
        `/api/v1/appointments/available-slots?doctorId=${pair.doctorId}&serviceId=${pair.serviceId}&dateIso=${notBefore}`,
        { headers: { Authorization: `Bearer ${patientSession.accessToken}` } },
      );
      await expectOk(response, 'available-slots');
      const body = (await response.json()) as {
        dates: Array<{ dateIso: string; status: string }>;
        morningSlots: Array<{ id: string; status: string; remainingSlots: number }>;
        afternoonSlots: Array<{ id: string; status: string; remainingSlots: number }>;
      };
      const dates = body.dates
        .filter((date) => date.dateIso >= notBefore && date.status === 'AVAILABLE')
        .map((date) => date.dateIso)
        .slice(0, 14);

      for (const dateIso of dates) {
        const dayResponse = await api.get(
          `/api/v1/appointments/available-slots?doctorId=${pair.doctorId}&serviceId=${pair.serviceId}&dateIso=${dateIso}`,
          { headers: { Authorization: `Bearer ${patientSession.accessToken}` } },
        );
        if (!dayResponse.ok()) continue;
        const day = (await dayResponse.json()) as {
          morningSlots: Array<{ id: string; status: string; remainingSlots: number }>;
          afternoonSlots: Array<{ id: string; status: string; remainingSlots: number }>;
        };
        const slot = [...day.morningSlots, ...day.afternoonSlots].find(
          (candidate) => candidate.status === 'AVAILABLE' && candidate.remainingSlots > 0,
        );
        if (!slot) continue;

        const booking = await api.post('/api/v1/appointments', {
          headers: { Authorization: `Bearer ${patientSession.accessToken}` },
          data: {
            mode: 'DOCTOR',
            patientId: String(ownerPatientId),
            doctorId: pair.doctorId,
            serviceId: pair.serviceId,
            dateIso,
            slotOrShiftId: slot.id,
            symptomNote: 'E2E BF-05 #40: lịch hẹn đặt nhưng bệnh nhân không đến',
          },
        });
        if (booking.status() !== 201) {
          continue;
        }
        const created = (await booking.json()) as {
          appointmentId: string;
          appointmentCode: string;
        };
        const appointmentId = Number(created.appointmentId);
        expect(appointmentId).toBeGreaterThan(0);
        createdAppointmentIds.push(appointmentId);
        return { appointmentId, appointmentCode: created.appointmentCode, dateIso };
      }
    }

    throw new Error(`No bookable appointment day at/after ${notBefore}.`);
  }

  function addDaysIso(dateIso: string, days: number): string {
    const date = new Date(`${dateIso}T12:00:00Z`);
    date.setUTCDate(date.getUTCDate() + days);
    return date.toISOString().slice(0, 10);
  }

  async function cleanupOwnData(): Promise<void> {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      for (const visitId of createdVisitIds) {
        const statements: Array<[string, unknown[]]> = [
          [`DELETE FROM diagnostic_order_routing_history WHERE visit_id = $1`, [visitId]],
          [`DELETE FROM diagnostic_orders WHERE visit_id = $1`, [visitId]],
          [
            `DELETE FROM payment_enrollment_intents
              WHERE queue_entry_id IN (SELECT id FROM queue_entries WHERE visit_id = $1)`,
            [visitId],
          ],
          [
            `UPDATE queue_fairness_states
                SET last_started_queue_entry_id = NULL
              WHERE last_started_queue_entry_id IN (SELECT id FROM queue_entries WHERE visit_id = $1)`,
            [visitId],
          ],
          [`DELETE FROM payment_allocations WHERE visit_id = $1`, [visitId]],
          [`DELETE FROM payments WHERE visit_id = $1`, [visitId]],
          [`DELETE FROM queue_entries WHERE visit_id = $1`, [visitId]],
          [`DELETE FROM visit_charges WHERE visit_id = $1`, [visitId]],
          [`DELETE FROM visit_diagnoses WHERE visit_id = $1`, [visitId]],
          [
            `DELETE FROM medical_record_revisions
              WHERE medical_record_id IN (SELECT id FROM medical_records WHERE visit_id = $1)`,
            [visitId],
          ],
          [`DELETE FROM medical_records WHERE visit_id = $1`, [visitId]],
          [`DELETE FROM clinical_addenda WHERE visit_id = $1`, [visitId]],
          [`DELETE FROM visit_return_schedules WHERE visit_id = $1`, [visitId]],
          [`DELETE FROM notifications WHERE visit_id = $1`, [visitId]],
          [`DELETE FROM visits WHERE id = $1`, [visitId]],
        ];

        for (const [sql, params] of statements) {
          await client.query('SAVEPOINT cleanup_stmt');
          try {
            await client.query(sql, params);
            await client.query('RELEASE SAVEPOINT cleanup_stmt');
          } catch {
            // Optional/missing history tables must not abort the whole cleanup.
            await client.query('ROLLBACK TO SAVEPOINT cleanup_stmt');
          }
        }
      }

      for (const appointmentId of createdAppointmentIds) {
        await client.query('SAVEPOINT cleanup_stmt');
        try {
          await client.query(`DELETE FROM appointments WHERE id = $1`, [appointmentId]);
          await client.query('RELEASE SAVEPOINT cleanup_stmt');
        } catch {
          await client.query('ROLLBACK TO SAVEPOINT cleanup_stmt');
        }
      }

      for (const servicePointId of createdServicePointIds) {
        await client.query('SAVEPOINT cleanup_stmt');
        try {
          await client.query(`DELETE FROM queue_service_points WHERE id = $1`, [servicePointId]);
          await client.query('RELEASE SAVEPOINT cleanup_stmt');
        } catch {
          await client.query('ROLLBACK TO SAVEPOINT cleanup_stmt');
        }
      }

      for (const patientId of createdPatientIds) {
        await client.query('SAVEPOINT cleanup_stmt');
        try {
          await client.query(`DELETE FROM patients WHERE id = $1`, [patientId]);
          await client.query('RELEASE SAVEPOINT cleanup_stmt');
        } catch {
          await client.query('ROLLBACK TO SAVEPOINT cleanup_stmt');
        }
      }

      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }
});

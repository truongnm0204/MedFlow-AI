import { expect, test } from '@playwright/test';
import { request as playwrightRequest, type APIRequestContext, type APIResponse } from '@playwright/test';
import { setTimeout as delay } from 'node:timers/promises';
import type { Pool } from 'pg';

import { getSystemClock, setDemoClock } from '../fixtures/clock';
import { closeE2EPool, createE2EPool, markFeePaid } from '../fixtures/db';

/**
 * Đợt B — supplementary groups (B-supplement).
 *
 * All five groups run against the real HTTP API and the isolated `_e2e` database. Payments go
 * through the real cash / VietQR endpoints; the QR transfer is confirmed by a simulated SePay
 * webhook (same technique as BF-04), and the `vietqr_account` policy is seeded in beforeAll.
 *
 * Group 1 — doctor service authorization on assign / reassign (VisitDoctorAssignmentService,
 *           ReceptionAppointmentReassignService).
 * Group 2 — per-visit CLS cash collection after consult #1, plus examination-queue
 *           CurrentStep / UnpaidAmount.
 * Group 3 — room-scoped CLS workbench (diagnostic_staff_assignments), unassigned notice,
 *           department guard, point-busy and PATIENT_BUSY_AT_ANOTHER_POINT.
 * Group 4 — visit journey CurrentStep transitions via appointment detail + examination queue,
 *           and diagnostic-request-slip HasQr/QrPayload for a PENDING VietQR.
 * Group 5 — check-in early window (CheckinScheduleRule, CHECKIN_TOO_EARLY) at 121 and 120 minutes.
 *
 * Seed facts this spec relies on (verified in medflow_tpl_056):
 *   doctors: 1=DOC-001 (EX-GI-01 + all DIA), 2=DOC-002 (EX-CARD-01 only), 3=DOC-003 (EX-GI-01)
 *   service points: 1=DOCTOR/room1, 3=DIA-CBC/room5, 5=DIA-ECG/room7, 6=DIA-HP/room8
 *   CLS staff: 5=diagnostic_staff01 (points 3,6,7), 6=diagnostic_staff02 (point 5), both
 *   department 4 (Cận lâm sàng). Group 3 reads these seeded assignments; it never inserts them.
 */

const API_URL = (process.env.E2E_API_URL ?? 'http://localhost:5168').replace(/\/+$/, '');
const DEMO_PASSWORD = 'Demo@12345';
const SEPAY_KEY = process.env.E2E_SEPAY_KEY ?? '';
const VIETQR_ACCOUNT = {
  bin: '970418',
  accountNumber: '123456789',
  accountName: 'MEDFLOW TEST',
};

const CLOCK = '2026-12-01T08:30';
const QUEUE_DATE = '2026-12-01';

const RECEPTION_EMAIL = 'reception01@medflow.test';
const DOCTOR_EMAIL = 'doctor01@medflow.test';
const DIAG_A_EMAIL = 'diagnostic_staff01@medflow.test';
const DIAG_B_EMAIL = 'diagnostic_staff02@medflow.test';
const ADMIN_EMAIL = 'hospital_admin01@medflow.test';
const PATIENT1_EMAIL = 'patient01@medflow.test';
const PATIENT2_EMAIL = 'patient02@medflow.test';

const DEPT_GI = '2';
const EXAM_SERVICE_ID = '1';
const EXAM_SERVICE_POINT_ID = '1';
const EXAM_ROOM_ID = '1';
const DOCTOR1_ID = '1';
const DOCTOR2_ID = '2';
const DOCTOR3_ID = '3';

const CBC_SERVICE_ID = 5; // DIA-CBC → point 3 / room RM-005 (staff A)
const HP_SERVICE_ID = 8; // DIA-HP → point 6 / room RM-008 (staff A)
const ECG_SERVICE_ID = 7; // DIA-ECG → point 5 / room RM-007 (staff B)
const CBC_POINT_ID = 3;
const HP_POINT_ID = 6;
const ECG_POINT_ID = 5;

interface Session {
  accessToken: string;
  user: { id: number; email: string; roles: string[]; patientCode?: string | null };
}

interface WalkInResponse {
  visitId: number;
  visitCode: string;
  queueEntryId: number;
  queueStatus: string;
  patientCode: string;
}

interface CreatedDiagnosticOrder {
  orderId: number;
  orderCode: string;
  serviceId: number;
  servicePointId: number | null;
  visitChargeId: number | null;
  status: string;
}

interface QueueEntry {
  visitCode: string;
  status: string;
  currentStep: string | null;
  unpaidAmount: number;
  unpaidCount: number;
  servicePointId: string;
}

interface QueueBoard {
  queueDate: string;
  servicePoints: Array<{ servicePointId: string; entries: QueueEntry[] }>;
}

interface ChargeLine {
  chargeId: number;
  diagnosticOrderId: number | null;
  serviceCode: string | null;
  lineSettlementStatus: string;
  chargeStatus: string;
  unitPrice: number | null;
}

interface ChargesResponse {
  visitId: number;
  visitCode: string;
  charges: ChargeLine[];
  payableTotal: number;
  amountDue: number | null;
  settlementStatus: string;
}

interface CashPaymentResponse {
  visitId: number;
  paymentId: number;
  paymentCode: string;
  amount: number;
  status: string;
  paymentMethod: string;
  allocations: Array<{ visitChargeId: number; status: string; allocatedAmount: number }>;
}

interface QrPaymentResponse {
  paymentId: number;
  paymentCode: string;
  amount: number;
  status: string;
  qrPayload: string;
  transferContent: string;
  allocations: Array<{ visitChargeId: number; status: string }>;
}

interface SlipResponse {
  visitId: number;
  visitCode: string;
  orders: Array<{ orderId: number; orderCode: string; hasQr: boolean; paymentStatus: string }>;
  payment: {
    totalAmount: number;
    paidAmount: number;
    amountDue: number;
    status: string;
    paymentCode: string | null;
    qrPayload: string | null;
  };
}

interface JourneyResponse {
  visitCode: string;
  currentStep: string;
  nextAction: { instruction: string; destinationType: string } | null;
  pendingDiagnostics: Array<{
    orderCode: string;
    paymentStatus: string;
    amount: number;
    hasQr: boolean;
  }>;
}

interface AppointmentDetailResponse {
  appointmentId: string;
  appointmentCode: string;
  journey: JourneyResponse | null;
}

/** Deletes only the visit graph this spec created, in FK order (same shape as BF-04). */
async function deleteVisitGraph(pool: Pool, visitId: number): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const statements: Array<[string, unknown[]]> = [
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
            SELECT o.id FROM diagnostic_orders o WHERE o.visit_id = $1)`,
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
      ['DELETE FROM payments WHERE visit_id = $1', [visitId]],
      ['DELETE FROM visit_charges WHERE visit_id = $1', [visitId]],
      [
        `DELETE FROM prescription_items
          WHERE prescription_id IN (SELECT rx.id FROM prescriptions rx WHERE rx.visit_id = $1)`,
        [visitId],
      ],
      ['DELETE FROM prescriptions WHERE visit_id = $1', [visitId]],
      [
        'UPDATE queue_entries SET diagnostic_order_id = NULL, prescription_id = NULL WHERE visit_id = $1',
        [visitId],
      ],
      ['UPDATE diagnostic_orders SET queue_entry_id = NULL WHERE visit_id = $1', [visitId]],
      ['DELETE FROM diagnostic_orders WHERE visit_id = $1', [visitId]],
      [
        `DELETE FROM medical_record_revisions
          WHERE medical_record_id IN (SELECT m.id FROM medical_records m WHERE m.visit_id = $1)`,
        [visitId],
      ],
      ['DELETE FROM visit_diagnoses WHERE visit_id = $1', [visitId]],
      ['DELETE FROM medical_records WHERE visit_id = $1', [visitId]],
      ['DELETE FROM notifications WHERE visit_id = $1', [visitId]],
      ['DELETE FROM visit_return_schedules WHERE visit_id = $1', [visitId]],
      ['DELETE FROM clinical_addenda WHERE visit_id = $1', [visitId]],
      ['DELETE FROM clinical_session_recovery_requests WHERE visit_id = $1', [visitId]],
      [
        `UPDATE queue_fairness_states SET last_started_queue_entry_id = NULL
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

test.describe.configure({ mode: 'serial' });

test.describe('B-supplement — doctor authz, CLS cash, room scope, journey/QR, check-in window', () => {
  let pool: Pool;
  let api: APIRequestContext;

  let reception: Session;
  let doctor: Session;
  let diagA: Session;
  let diagB: Session;
  let admin: Session;
  let patient1: Session;
  let patient2: Session;
  let patient1Id = 0;
  let patient2Id = 0;
  let diagAStaffId = 0;
  let diagBStaffId = 0;

  let visitsThisTest: number[] = [];
  let appointmentsThisTest: number[] = [];
  let slotsThisTest: number[] = [];
  let webhookExternalId = 9_200_000_000;
  let runTag = '';

  test.beforeAll(async () => {
    if (!SEPAY_KEY) {
      throw new Error(
        'E2E_SEPAY_KEY is not set. Run this spec through run-e2e-isolated.ps1, which sets both SePay__WebhookApiKey and E2E_SEPAY_KEY.',
      );
    }

    runTag = `${Date.now().toString(36).toUpperCase()}`;
    pool = createE2EPool();
    api = await playwrightRequest.newContext({ baseURL: API_URL });

    await setDemoClock(CLOCK, api);
    const clock = await getSystemClock(api);
    expect(clock.isDemo, 'demo clock must be enabled').toBe(true);

    [reception, doctor, diagA, diagB, admin, patient1, patient2] = await Promise.all([
      login(RECEPTION_EMAIL),
      login(DOCTOR_EMAIL),
      login(DIAG_A_EMAIL),
      login(DIAG_B_EMAIL),
      login(ADMIN_EMAIL),
      login(PATIENT1_EMAIL),
      login(PATIENT2_EMAIL),
    ]);

    const staffRows = await pool.query<{ id: string; email: string }>(
      `SELECT s.id, lower(u.email) AS email
         FROM staff s JOIN users u ON u.id = s.user_id
        WHERE lower(u.email) IN (lower($1), lower($2))
        ORDER BY s.id`,
      [DIAG_A_EMAIL, DIAG_B_EMAIL],
    );
    for (const row of staffRows.rows) {
      if (row.email === DIAG_A_EMAIL.toLowerCase()) diagAStaffId = Number(row.id);
      if (row.email === DIAG_B_EMAIL.toLowerCase()) diagBStaffId = Number(row.id);
    }
    expect(diagAStaffId).toBeGreaterThan(0);
    expect(diagBStaffId).toBeGreaterThan(0);

    // GROUP 3 drives the REAL migration-055/056 seed instead of hand-inserting rows. Pin the
    // mappings it relies on: staff A → points 3 (DIA-CBC) and 6 (DIA-HP); staff B → point 5
    // (DIA-ECG). A changed seed fails here rather than silently changing the room scope.
    const seeded = await pool.query<{ staff_id: string; service_point_id: string }>(
      `SELECT staff_id, service_point_id
         FROM diagnostic_staff_assignments
        WHERE staff_id IN ($1, $2)
          AND is_active
          AND effective_from <= DATE '2026-12-01'
          AND (effective_to IS NULL OR effective_to >= DATE '2026-12-01')`,
      [diagAStaffId, diagBStaffId],
    );
    const seededPointsFor = (staffId: number): Set<number> =>
      new Set(
        seeded.rows
          .filter((row) => Number(row.staff_id) === staffId)
          .map((row) => Number(row.service_point_id)),
      );
    expect(seededPointsFor(diagAStaffId).has(CBC_POINT_ID)).toBe(true);
    expect(seededPointsFor(diagAStaffId).has(HP_POINT_ID)).toBe(true);
    expect(seededPointsFor(diagBStaffId).has(ECG_POINT_ID)).toBe(true);

    patient1Id = await loadSelfPatientId(patient1);
    patient2Id = await loadSelfPatientId(patient2);

    // VietQR account is not seeded; hospital_policies has no unique constraint on the key.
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
  });

  test.beforeEach(() => {
    visitsThisTest = [];
    appointmentsThisTest = [];
    slotsThisTest = [];
  });

  test.afterEach(async () => {
    // Visits first: visits.appointment_id references the appointment and RM-001 holds only two
    // active visits at a time, so leaving them open would break the next group.
    for (const visitId of visitsThisTest) {
      try {
        await deleteVisitGraph(pool, visitId);
      } catch (error) {
        console.warn(`B-supplement: could not delete visit #${visitId}: ${String(error)}`);
      }
    }
    for (const appointmentId of appointmentsThisTest) {
      try {
        await pool.query('DELETE FROM appointments WHERE id = $1', [appointmentId]);
      } catch (error) {
        console.warn(`B-supplement: could not delete appointment #${appointmentId}: ${String(error)}`);
      }
    }
    for (const slotId of slotsThisTest) {
      try {
        await pool.query('DELETE FROM examination_slots WHERE id = $1', [slotId]);
      } catch (error) {
        console.warn(`B-supplement: could not delete slot #${slotId}: ${String(error)}`);
      }
    }
  });

  test.afterAll(async () => {
    await setDemoClock(CLOCK, api).catch(() => undefined);
    await api?.dispose();
    await closeE2EPool(pool);
  });

  // -------------------------------------------------------------------------------------------
  // GROUP 1 — doctor service-permission on assign / reassign
  // -------------------------------------------------------------------------------------------
  test('G1: assign an authorized doctor succeeds; an unauthorized doctor is blocked; reassign-slot reports REASSIGN_DOCTOR_UNAUTHORIZED', async () => {
    const patient = await createPatientAtReception('BN Quyền Bác Sĩ', 101);
    const walkIn = await createWalkIn(patient.patientCode);
    expect(walkIn.visitId).toBeGreaterThan(0);

    // DOC-003 is authorized for EX-GI-01 → assignment succeeds.
    const assigned = await api.post(`/api/v1/reception/visits/${walkIn.visitCode}/assign-doctor`, {
      headers: authHeader(reception),
      data: { doctorId: DOCTOR3_ID },
    });
    expect(assigned.status(), await assigned.text()).toBe(200);
    const assignedRow = await pool.query<{ assigned_doctor_id: string | null }>(
      'SELECT assigned_doctor_id FROM visits WHERE id = $1',
      [walkIn.visitId],
    );
    expect(Number(assignedRow.rows[0].assigned_doctor_id)).toBe(Number(DOCTOR3_ID));

    // DOC-002 only holds EX-CARD-01 → assigning to an EX-GI-01 visit is blocked, nothing changes.
    const blocked = await api.post(`/api/v1/reception/visits/${walkIn.visitCode}/assign-doctor`, {
      headers: authHeader(reception),
      data: { doctorId: DOCTOR2_ID },
    });
    expect([400, 409], await blocked.text()).toContain(blocked.status());
    const blockedDetail = await problemDetail(blocked);
    expect(blockedDetail).toContain("chưa được phân quyền thực hiện dịch vụ 'Khám Tiêu hóa lần đầu'");
    const afterBlocked = await pool.query<{ assigned_doctor_id: string | null }>(
      'SELECT assigned_doctor_id FROM visits WHERE id = $1',
      [walkIn.visitId],
    );
    expect(Number(afterBlocked.rows[0].assigned_doctor_id)).toBe(Number(DOCTOR3_ID));

    // Reassign-slot: a target EX-GI-01 slot staffed by DOC-002 must be refused with the
    // documented code, even though the slot itself is open and same-day/same-service.
    const sourceSlotId = await findOrCreateSlot({
      serviceId: Number(EXAM_SERVICE_ID),
      doctorId: Number(DOCTOR1_ID),
      roomId: Number(EXAM_ROOM_ID),
      at: '2026-12-01T10:30',
    });
    const targetSlotId = await findOrCreateSlot({
      serviceId: Number(EXAM_SERVICE_ID),
      doctorId: Number(DOCTOR2_ID),
      roomId: 3,
      at: '2026-12-01T12:00',
    });
    const appointmentId = await insertAppointment(patient1Id, sourceSlotId);
    appointmentsThisTest.push(appointmentId);

    const reassigned = await api.post(
      `/api/v1/reception/appointments/${appointmentId}/reassign-slot`,
      {
        headers: authHeader(reception),
        data: {
          targetSlotId,
          reason: 'E2E B-supplement G1: kiểm tra chặn bác sĩ chưa phân quyền dịch vụ',
        },
      },
    );
    expect(reassigned.status(), await reassigned.text()).toBe(400);
    const reassignDetail = await problemDetail(reassigned);
    expect(reassignDetail).toContain('[REASSIGN_DOCTOR_UNAUTHORIZED]');
  });

  // -------------------------------------------------------------------------------------------
  // GROUP 2 — collect CLS payment per visit after consult #1
  // -------------------------------------------------------------------------------------------
  test('G2: an unpaid CLS charge shows CLS_PAYMENT_PENDING/UnpaidAmount>0, cash collection marks it PAID and advances the step', async () => {
    const patient = await createPatientAtReception('BN Thu Phí CLS', 201);
    const walkIn = await createWalkIn(patient.patientCode);

    // Pay ONLY the examination fee so call-next is unlocked; the CLS charge stays unpaid.
    const examPayment = await markFeePaid(pool, { visitCode: walkIn.visitCode });
    expect(examPayment.amount).toBeGreaterThan(0);

    const called = await callNextExamPoint();
    expect(called.status(), await called.text()).toBe(200);
    await expectOk(await openConsultation(walkIn.visitCode), 'open consultation');
    await expectOk(await recordClinicalExamination(walkIn.visitCode), 'clinical examination');

    const orders = await createDiagnosticOrders(walkIn.visitCode, [CBC_SERVICE_ID]);
    expect(orders).toHaveLength(1);
    const order = orders[0];
    expect(order.status).toBe('ORDERED');
    expect(order.visitChargeId).not.toBeNull();

    // Library: the visit charge is UNPAID and listed as a payable diagnostic line.
    const charges = await getCharges(walkIn.visitCode);
    const clsLine = charges.charges.find((line) => line.diagnosticOrderId === order.orderId);
    expect(clsLine, 'diagnostic charge line').toBeTruthy();
    expect(clsLine!.lineSettlementStatus).toBe('UNPAID');
    expect(clsLine!.chargeStatus).toBe('ACTIVE');
    expect(Number(clsLine!.unitPrice)).toBeGreaterThan(0);

    // Queue board exposes the derived journey step and the visit-wide unpaid amount.
    const pendingEntry = await findQueueEntry(walkIn.visitCode);
    expect(pendingEntry.currentStep).toBe('CLS_PAYMENT_PENDING');
    expect(pendingEntry.unpaidAmount).toBeGreaterThan(0);
    expect(pendingEntry.unpaidAmount).toBe(Number(clsLine!.unitPrice));
    expect(pendingEntry.unpaidCount).toBeGreaterThanOrEqual(1);

    // Real cash collection for exactly that CLS charge.
    const cash = await payCash(walkIn.visitCode, [clsLine!.chargeId], `b-supp-g2-${runTag}`);
    expect(cash.status).toBe('PAID');
    expect(cash.paymentMethod).toBe('CASH');
    expect(cash.amount).toBe(Number(clsLine!.unitPrice));
    expect(cash.allocations).toHaveLength(1);
    expect(cash.allocations[0].visitChargeId).toBe(clsLine!.chargeId);
    expect(cash.allocations[0].status).toBe('PAID');

    const paymentRow = await pool.query<{ status: string; payment_method: string }>(
      'SELECT status, payment_method FROM payments WHERE id = $1',
      [cash.paymentId],
    );
    expect(paymentRow.rowCount).toBe(1);
    expect(paymentRow.rows[0].status).toBe('PAID');
    expect(paymentRow.rows[0].payment_method).toBe('CASH');

    const paidLine = (await getCharges(walkIn.visitCode)).charges.find(
      (line) => line.diagnosticOrderId === order.orderId,
    );
    expect(paidLine!.lineSettlementStatus).toBe('PAID');

    // Queue drops the unpaid amount and moves to CLS_IN_PROGRESS (visit is AWAITING_RESULTS).
    const advancedEntry = await findQueueEntry(walkIn.visitCode);
    expect(advancedEntry.unpaidAmount).toBe(0);
    expect(advancedEntry.currentStep).toBe('CLS_IN_PROGRESS');

    // Payment gate is satisfied: the CLS order can now be confirmed by CLS staff.
    const confirmed = await confirmOrder(order.orderCode);
    expect(confirmed.status(), await confirmed.text()).toBe(200);
    const confirmedRow = await pool.query<{ status: string }>(
      'SELECT status FROM diagnostic_orders WHERE id = $1',
      [order.orderId],
    );
    expect(confirmedRow.rows[0].status).toBe('CONFIRMED');
  });

  // -------------------------------------------------------------------------------------------
  // GROUP 3 — room-scoped CLS access (migration 055), department guard, busy point
  // -------------------------------------------------------------------------------------------
  test('G3: CLS workbench is room-scoped, unassigned staff gets an empty board + notice, department/busy guards hold', async () => {
    const patient = await createPatientAtReception('BN Phạm Vi Phòng', 301);
    const walkIn = await createWalkIn(patient.patientCode);
    await markFeePaid(pool, { visitCode: walkIn.visitCode });

    const called = await callNextExamPoint();
    expect(called.status(), await called.text()).toBe(200);
    await expectOk(await openConsultation(walkIn.visitCode), 'open consultation');
    await expectOk(await recordClinicalExamination(walkIn.visitCode), 'clinical examination');

    const orders = await createDiagnosticOrders(walkIn.visitCode, [
      CBC_SERVICE_ID,
      HP_SERVICE_ID,
      ECG_SERVICE_ID,
    ]);
    expect(orders).toHaveLength(3);
    const cbc = orders.find((order) => order.serviceId === CBC_SERVICE_ID)!;
    const hp = orders.find((order) => order.serviceId === HP_SERVICE_ID)!;
    const ecg = orders.find((order) => order.serviceId === ECG_SERVICE_ID)!;
    expect(cbc.servicePointId).toBe(CBC_POINT_ID);
    expect(hp.servicePointId).toBe(HP_POINT_ID);
    expect(ecg.servicePointId).toBe(ECG_POINT_ID);

    // Settle the three CLS charges without a payment flow (payment is groups 2/4).
    const paid = await markFeePaid(pool, {
      visitCode: walkIn.visitCode,
      chargeIds: orders
        .map((order) => order.visitChargeId)
        .filter((id): id is number => typeof id === 'number'),
    });
    expect(paid.chargeIds.length).toBe(3);

    // Confirm every order. ECG is confirmed by staff B (its assigned point) to keep the
    // workbench scoping assertion about reading, not writing.
    for (const order of [cbc, hp]) {
      const response = await postAs(diagA, `/api/v1/diagnostic/orders/${order.orderCode}/confirm`, {
        isEligibilityVerified: true,
        patientPresent: true,
      });
      expect(response.status(), await response.text()).toBe(200);
    }
    const ecgConfirmed = await postAs(diagB, `/api/v1/diagnostic/orders/${ecg.orderCode}/confirm`, {
      isEligibilityVerified: true,
      patientPresent: true,
    });
    expect(ecgConfirmed.status(), await ecgConfirmed.text()).toBe(200);

    // --- room scope on the worklist -------------------------------------------------------
    const boardA = await getWorklist(diagA);
    const codesA = new Set(boardA.items.map((item) => item.orderCode));
    expect(codesA.has(cbc.orderCode), 'staff A sees its room order DIA-CBC').toBe(true);
    expect(codesA.has(hp.orderCode), 'staff A sees its room order DIA-HP').toBe(true);
    expect(codesA.has(ecg.orderCode), 'staff A must NOT see DIA-ECG at another room').toBe(false);
    expect(boardA.scopeMessage).toBeNull();

    const boardB = await getWorklist(diagB);
    const codesB = new Set(boardB.items.map((item) => item.orderCode));
    expect(codesB.has(ecg.orderCode), 'staff B sees its own room order DIA-ECG').toBe(true);
    expect(codesB.has(cbc.orderCode)).toBe(false);
    expect(codesB.has(hp.orderCode)).toBe(false);

    // Detail of an order outside the assigned room is forbidden.
    const outOfRoom = await api.get(`/api/v1/diagnostic/worklist/${ecg.orderCode}`, {
      headers: authHeader(diagA),
    });
    expect(outOfRoom.status(), await outOfRoom.text()).toBe(403);
    expect(await problemDetail(outOfRoom)).toContain('không thuộc phòng CLS được phân công');

    // An unassigned CLS account fails closed: empty board + the documented notice.
    try {
      await pool.query(
        'UPDATE diagnostic_staff_assignments SET is_active = FALSE WHERE staff_id = $1',
        [diagBStaffId],
      );
      const unassigned = await getWorklist(diagB);
      expect(unassigned.items).toHaveLength(0);
      expect(unassigned.scopeMessage).toBe(
        'Tài khoản chưa được phân công phòng CLS. Vui lòng liên hệ quản trị bệnh viện để được phân công.',
      );
    } finally {
      await pool.query(
        'UPDATE diagnostic_staff_assignments SET is_active = TRUE WHERE staff_id = $1',
        [diagBStaffId],
      );
    }

    // Hospital admin is not a DIAGNOSTIC_STAFF login: the workbench is role-gated (403), so the
    // "admin sees all rooms" branch of DiagnosticRoomScope cannot be exercised through this API.
    const adminBoard = await api.get('/api/v1/diagnostic/worklist', {
      headers: authHeader(admin),
    });
    expect(adminBoard.status()).toBe(403);

    // --- queue busy rules -----------------------------------------------------------------
    // The DB enforces at most ONE active DIAGNOSTIC queue entry per visit
    // (ux_queue_entries_one_active_post_exam_per_visit), so a second point can neither be
    // received nor started while the first is active. The execute-time
    // PATIENT_BUSY_AT_ANOTHER_POINT branch exists but is unreachable for two CLS points of the
    // same visit; the enforced contract is the single-active queue + per-point busy rule below.
    const received = await postAs(diagA, `/api/v1/diagnostic/orders/${cbc.orderCode}/receive`, {
      isPatientPresent: true,
      isIdentityVerified: true,
      isPreparationVerified: true,
    });
    expect(received.status(), await received.text()).toBe(200);

    const receiveSecondPoint = await postAs(
      diagA,
      `/api/v1/diagnostic/orders/${hp.orderCode}/receive`,
      { isPatientPresent: true, isIdentityVerified: true, isPreparationVerified: true },
    );
    expect(receiveSecondPoint.status(), await receiveSecondPoint.text()).toBe(409);
    expect(await problemDetail(receiveSecondPoint)).toContain('[ACTIVE_QUEUE_ALREADY_EXISTS]');

    const calledCbc = await postAs(
      diagA,
      `/api/v1/diagnostic/queue/service-points/${CBC_POINT_ID}/call-next`,
      {},
    );
    expect(calledCbc.status(), await calledCbc.text()).toBe(200);
    const calledBody = (await calledCbc.json()) as { calledEntry?: { visitCode?: string } };
    expect(calledBody.calledEntry?.visitCode).toBe(walkIn.visitCode);

    // A point already serving/calling a patient refuses a second call (per-point busy rule).
    const pointBusy = await postAs(
      diagA,
      `/api/v1/diagnostic/queue/service-points/${CBC_POINT_ID}/call-next`,
      {},
    );
    expect(pointBusy.status(), await pointBusy.text()).toBe(409);
    expect(await problemDetail(pointBusy)).toContain(
      'Điểm phục vụ cận lâm sàng đang có bệnh nhân được gọi hoặc đang thực hiện kỹ thuật',
    );

    // Start CBC, then the same patient cannot start at the HP point.
    const startedCbc = await postAs(diagA, `/api/v1/diagnostic/orders/${cbc.orderCode}/start`, {});
    expect(startedCbc.status(), await startedCbc.text()).toBe(200);

    const startedHp = await postAs(diagA, `/api/v1/diagnostic/orders/${hp.orderCode}/start`, {});
    expect(startedHp.status(), await startedHp.text()).toBe(409);
    const hpDetail = await problemDetail(startedHp);
    expect(hpDetail).toMatch(/ACTIVE_QUEUE_ALREADY_EXISTS|PATIENT_BUSY_AT_ANOTHER_POINT/);
    const hpRow = await pool.query<{ status: string }>(
      'SELECT status FROM diagnostic_orders WHERE id = $1',
      [hp.orderId],
    );
    expect(hpRow.rows[0].status).toBe('CONFIRMED');

    // --- department scope guard -----------------------------------------------------------
    try {
      await pool.query('UPDATE staff SET department_id = 2 WHERE id = $1', [diagAStaffId]);
      const scopeForbidden = await postAs(
        diagA,
        `/api/v1/diagnostic/queue/service-points/${CBC_POINT_ID}/call-next`,
        {},
      );
      expect(scopeForbidden.status(), await scopeForbidden.text()).toBe(403);
      expect(await problemDetail(scopeForbidden)).toContain('[DEPARTMENT_SCOPE_FORBIDDEN]');
    } finally {
      await pool.query('UPDATE staff SET department_id = 4 WHERE id = $1', [diagAStaffId]);
    }
  });

  // -------------------------------------------------------------------------------------------
  // GROUP 4 — journey CurrentStep + diagnostic-request-slip QR
  // -------------------------------------------------------------------------------------------
  test('G4: journey moves WAITING/IN_CONSULTATION → CLS_PAYMENT_PENDING → CLS_IN_PROGRESS; the CLS slip exposes the pending VietQR', async () => {
    const slotId = await findOrCreateSlot({
      serviceId: Number(EXAM_SERVICE_ID),
      doctorId: Number(DOCTOR1_ID),
      roomId: Number(EXAM_ROOM_ID),
      at: '2026-12-01T09:00',
    });
    const appointmentId = await insertAppointment(patient1Id, slotId);
    appointmentsThisTest.push(appointmentId);

    const checkedIn = await api.post(
      `/api/v1/reception/appointments/${appointmentId}/check-in`,
      {
        headers: authHeader(reception),
        data: { isIdentityVerified: true, reasonForVisit: 'E2E B-supplement G4 hành trình' },
      },
    );
    expect(checkedIn.status(), await checkedIn.text()).toBe(200);
    const checkInBody = (await checkedIn.json()) as { visitId: number; visitCode: string };
    visitsThisTest.push(checkInBody.visitId);
    const visitCode = checkInBody.visitCode;

    const journeyWaiting = await getAppointmentJourney(appointmentId);
    expect(journeyWaiting.currentStep).toBe('WAITING_CONSULTATION');

    await markFeePaid(pool, { visitCode });
    const called = await callNextExamPoint();
    expect(called.status(), await called.text()).toBe(200);
    await expectOk(await openConsultation(visitCode), 'open consultation');
    await expectOk(await recordClinicalExamination(visitCode), 'clinical examination');

    const journeyInConsult = await getAppointmentJourney(appointmentId);
    expect(journeyInConsult.currentStep).toBe('IN_CONSULTATION');

    const orders = await createDiagnosticOrders(visitCode, [CBC_SERVICE_ID]);
    const order = orders[0];
    expect(order.visitChargeId).not.toBeNull();
    const amount = Number(
      (await getCharges(visitCode)).charges.find((line) => line.diagnosticOrderId === order.orderId)!
        .unitPrice,
    );
    expect(amount).toBeGreaterThan(0);

    const journeyPending = await getAppointmentJourney(appointmentId);
    expect(journeyPending.currentStep).toBe('CLS_PAYMENT_PENDING');
    expect(journeyPending.pendingDiagnostics).toHaveLength(1);
    expect(journeyPending.pendingDiagnostics[0].paymentStatus).toBe('UNPAID');
    expect(journeyPending.pendingDiagnostics[0].amount).toBe(amount);

    const pendingEntry = await findQueueEntry(visitCode);
    expect(pendingEntry.currentStep).toBe('CLS_PAYMENT_PENDING');
    expect(pendingEntry.unpaidAmount).toBe(amount);

    // No QR yet → slip reports HasQr=false and no payload.
    const slipBefore = await getSlip(visitCode);
    expect(slipBefore.orders).toHaveLength(1);
    expect(slipBefore.orders[0].hasQr).toBe(false);
    expect(slipBefore.payment.qrPayload).toBeNull();
    expect(slipBefore.payment.amountDue).toBe(amount);

    // Generate a real VietQR for the CLS charge.
    const qr = await createQr(visitCode, [order.visitChargeId!], `b-supp-g4-${runTag}`);
    expect(qr.status).toBe('PENDING');
    expect(qr.paymentCode).toMatch(/^MF\d+$/);
    expect(qr.amount).toBe(amount);
    expect(qr.qrPayload.startsWith('000201'), 'EMVCo payload prefix').toBe(true);
    expect(qr.qrPayload).toContain(VIETQR_ACCOUNT.bin);

    const slipAfter = await getSlip(visitCode);
    expect(slipAfter.orders[0].hasQr).toBe(true);
    expect(slipAfter.orders[0].paymentStatus).toBe('PAYMENT_PENDING');
    expect(slipAfter.payment.status).toBe('PAYMENT_PENDING');
    expect(slipAfter.payment.paymentCode).toBe(qr.paymentCode);
    expect(slipAfter.payment.qrPayload).toBe(qr.qrPayload);
    expect(slipAfter.payment.amountDue).toBe(amount);

    // Confirm the transfer through the simulated SePay webhook.
    const webhook = await postWebhook({
      externalId: nextExternalId(),
      amount,
      code: qr.paymentCode,
      content: qr.transferContent,
    });
    expect(webhook.status(), await webhook.text()).toBe(200);
    const webhookBody = (await webhook.json()) as { success?: boolean };
    expect(webhookBody.success).toBe(true);

    const paidRow = await pool.query<{ status: string }>(
      'SELECT status FROM payments WHERE id = $1',
      [qr.paymentId],
    );
    expect(paidRow.rows[0].status).toBe('PAID');

    const journeyPaid = await getAppointmentJourney(appointmentId);
    expect(journeyPaid.currentStep).toBe('CLS_IN_PROGRESS');
    expect(journeyPaid.pendingDiagnostics[0].paymentStatus).toBe('PAID');
    const advancedEntry = await findQueueEntry(visitCode);
    expect(advancedEntry.currentStep).toBe('CLS_IN_PROGRESS');
    expect(advancedEntry.unpaidAmount).toBe(0);

    // Payment gate satisfied for CLS confirmation.
    const confirmed = await confirmOrder(order.orderCode);
    expect(confirmed.status(), await confirmed.text()).toBe(200);
  });

  // -------------------------------------------------------------------------------------------
  // GROUP 5 — check-in too early (052)
  // -------------------------------------------------------------------------------------------
  test('G5: check-in 121 minutes before the slot is CHECKIN_TOO_EARLY; exactly 120 minutes is allowed', async () => {
    const slotId = await findOrCreateSlot({
      serviceId: Number(EXAM_SERVICE_ID),
      doctorId: Number(DOCTOR1_ID),
      roomId: Number(EXAM_ROOM_ID),
      at: '2026-12-01T10:30',
    });
    const appointmentId = await insertAppointment(patient2Id, slotId);
    appointmentsThisTest.push(appointmentId);

    // 10:30 slot − 120 min = 08:30. At 08:29 the window is still closed.
    await setDemoClock('2026-12-01T08:29', api);
    const tooEarly = await api.post(
      `/api/v1/reception/appointments/${appointmentId}/check-in`,
      {
        headers: authHeader(reception),
        data: { isIdentityVerified: true, reasonForVisit: 'E2E B-supplement G5 quá sớm' },
      },
    );
    expect(tooEarly.status(), await tooEarly.text()).toBe(409);
    const tooEarlyDetail = await problemDetail(tooEarly);
    expect(tooEarlyDetail).toContain('[CHECKIN_TOO_EARLY]');
    expect(tooEarlyDetail).toContain('Chưa đến giờ check-in. Sớm nhất từ 08:30.');

    const noVisit = await pool.query<{ count: string }>(
      'SELECT count(*)::text AS count FROM visits WHERE appointment_id = $1',
      [appointmentId],
    );
    expect(Number(noVisit.rows[0].count)).toBe(0);

    // Exactly at the boundary (08:30 = 10:30 − 120) check-in is allowed. The demo clock offset is
    // rounded to whole seconds, so a freshly-set minute can sit a fraction of a second below it;
    // let the clock advance past the boundary before asserting the inclusive comparison.
    await setDemoClock(CLOCK, api);
    await delay(1500);
    const allowed = await api.post(
      `/api/v1/reception/appointments/${appointmentId}/check-in`,
      {
        headers: authHeader(reception),
        data: { isIdentityVerified: true, reasonForVisit: 'E2E B-supplement G5 đúng biên' },
      },
    );
    expect(allowed.status(), await allowed.text()).toBe(200);
    const allowedBody = (await allowed.json()) as { visitId: number; visitCode: string };
    visitsThisTest.push(allowedBody.visitId);
    expect(allowedBody.visitCode).toMatch(/^VIS-\d{6}-\d{4}$/);
  });

  // -------------------------------------------------------------------------------------------
  // Shared helpers
  // -------------------------------------------------------------------------------------------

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

  async function loadSelfPatientId(session: Session): Promise<number> {
    const response = await api.get('/api/v1/patients/me/family-members', {
      headers: authHeader(session),
    });
    expect(response.status(), await response.text()).toBe(200);
    const rows = (await response.json()) as Array<{ isPrimaryAccount: boolean; memberPatientId: number }>;
    const self = rows.find((row) => row.isPrimaryAccount);
    if (!self) throw new Error(`No primary-account patient row for ${session.user.email}.`);
    return self.memberPatientId;
  }

  async function expectOk(response: APIResponse, label: string): Promise<void> {
    if (!response.ok()) {
      throw new Error(`${label} failed (${response.status()}): ${await response.text()}`);
    }
  }

  async function problemDetail(response: APIResponse): Promise<string> {
    const body = (await response.json()) as {
      detail?: string;
      title?: string;
      code?: string;
      extensions?: { code?: string };
    };
    return body.detail ?? body.title ?? body.code ?? body.extensions?.code ?? '';
  }

  function postAs(session: Session, path: string, data: unknown): Promise<APIResponse> {
    return api.post(path, { headers: authHeader(session), data });
  }

  async function createPatientAtReception(namePrefix: string, seq: number) {
    const response = await postAs(reception, '/api/v1/reception/patients', {
      fullName: `${namePrefix} ${runTag}-${seq}`,
      dateOfBirth: '1990-01-01',
      gender: 'MALE',
      phone: `09${String(Date.now() + seq * 7331).slice(-8)}`,
      address: `Số ${seq} đường E2E B-supplement, Quận 1, TP.HCM`,
      identityCard: `079${String(Date.now() + seq * 977).slice(-9)}`,
    });
    await expectOk(response, 'create patient at reception');
    return (await response.json()) as { patientId: number; patientCode: string };
  }

  async function createWalkIn(patientCode: string): Promise<WalkInResponse> {
    const response = await postAs(reception, '/api/v1/reception/visits/walk-in', {
      patientCode,
      departmentId: DEPT_GI,
      serviceId: EXAM_SERVICE_ID,
      reasonForVisit: 'E2E B-supplement: đau thượng vị, khám tiêu hóa',
      priority: 'NORMAL',
      paymentMethod: 'CASHIER',
      isIdentityVerified: true,
      doctorId: DOCTOR1_ID,
      examinationRoomId: EXAM_ROOM_ID,
    });
    await expectOk(response, 'create walk-in visit');
    const created = (await response.json()) as WalkInResponse;
    visitsThisTest.push(created.visitId);
    return created;
  }

  function callNextExamPoint(): Promise<APIResponse> {
    return postAs(reception, `/api/v1/queue/service-points/${EXAM_SERVICE_POINT_ID}/call-next`, {});
  }

  function openConsultation(visitCode: string): Promise<APIResponse> {
    return postAs(doctor, `/api/v1/doctor/consultation/${visitCode}/open`, {});
  }

  function recordClinicalExamination(visitCode: string): Promise<APIResponse> {
    return postAs(doctor, `/api/v1/doctor/consultation/${visitCode}/clinical-examination`, {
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

  async function createDiagnosticOrders(
    visitCode: string,
    serviceIds: number[],
  ): Promise<CreatedDiagnosticOrder[]> {
    const response = await postAs(
      doctor,
      `/api/v1/doctor/consultation/${visitCode}/diagnostic-orders`,
      {
        items: serviceIds.map((serviceId) => ({
          serviceId,
          requiredForConclusion: true,
          priority: 'NORMAL',
          instruction: 'E2E B-supplement: thực hiện theo hướng dẫn của khoa cận lâm sàng',
        })),
        transitionToAwaitingResults: true,
        clinicalNote: 'E2E B-supplement: chỉ định cận lâm sàng',
      },
    );
    await expectOk(response, 'create diagnostic orders');
    const body = (await response.json()) as { createdDiagnosticOrders?: CreatedDiagnosticOrder[] };
    const created = body.createdDiagnosticOrders ?? [];
    if (created.length !== serviceIds.length) {
      throw new Error(`Expected ${serviceIds.length} orders, got ${created.length}`);
    }
    return created;
  }

  function confirmOrder(orderCode: string): Promise<APIResponse> {
    return postAs(diagA, `/api/v1/diagnostic/orders/${orderCode}/confirm`, {
      isEligibilityVerified: true,
      patientPresent: true,
    });
  }

  async function getCharges(visitIdentifier: string): Promise<ChargesResponse> {
    const response = await api.get(`/api/v1/reception/visits/${visitIdentifier}/charges`, {
      headers: authHeader(reception),
    });
    await expectOk(response, 'get visit charges');
    return (await response.json()) as ChargesResponse;
  }

  async function payCash(
    visitIdentifier: string,
    chargeIds: number[],
    idempotencyKey: string,
  ): Promise<CashPaymentResponse> {
    const response = await postAs(
      reception,
      `/api/v1/reception/visits/${visitIdentifier}/payments/cash`,
      { visitChargeIds: chargeIds, idempotencyKey },
    );
    await expectOk(response, 'collect cash payment');
    expect([200, 201]).toContain(response.status());
    return (await response.json()) as CashPaymentResponse;
  }

  async function createQr(
    visitIdentifier: string,
    chargeIds: number[],
    idempotencyKey: string,
  ): Promise<QrPaymentResponse> {
    const response = await postAs(
      reception,
      `/api/v1/reception/visits/${visitIdentifier}/payments/qr`,
      { visitChargeIds: chargeIds, idempotencyKey },
    );
    await expectOk(response, 'create QR payment');
    expect([200, 201]).toContain(response.status());
    return (await response.json()) as QrPaymentResponse;
  }

  async function getSlip(visitIdentifier: string): Promise<SlipResponse> {
    const response = await api.get(
      `/api/v1/reception/visits/${visitIdentifier}/diagnostic-request-slip`,
      { headers: authHeader(reception) },
    );
    await expectOk(response, 'get diagnostic request slip');
    return (await response.json()) as SlipResponse;
  }

  async function getAppointmentJourney(appointmentId: number): Promise<JourneyResponse> {
    const response = await api.get(`/api/v1/appointments/${appointmentId}`, {
      headers: authHeader(patient1),
    });
    await expectOk(response, 'get appointment detail');
    const detail = (await response.json()) as AppointmentDetailResponse;
    if (!detail.journey) throw new Error(`Appointment #${appointmentId} has no journey.`);
    return detail.journey;
  }

  async function findQueueEntry(visitCode: string): Promise<QueueEntry> {
    const response = await api.get(
      `/api/v1/reception/examination-queue?queueDate=${QUEUE_DATE}`,
      { headers: authHeader(reception) },
    );
    await expectOk(response, 'examination queue board');
    const board = (await response.json()) as QueueBoard;
    for (const point of board.servicePoints) {
      const entry = point.entries.find((candidate) => candidate.visitCode === visitCode);
      if (entry) return entry;
    }
    throw new Error(`No examination queue entry for ${visitCode}`);
  }

  async function getWorklist(session: Session): Promise<{
    items: Array<{ orderCode: string; orderId: number; serviceCode: string }>;
    scopeMessage: string | null;
  }> {
    const response = await api.get('/api/v1/diagnostic/worklist?pageSize=100', {
      headers: authHeader(session),
    });
    await expectOk(response, 'diagnostic worklist');
    return (await response.json()) as {
      items: Array<{ orderCode: string; orderId: number; serviceCode: string }>;
      scopeMessage: string | null;
    };
  }

  function nextExternalId(): number {
    webhookExternalId += 1;
    return webhookExternalId;
  }

  function postWebhook(input: {
    externalId: number;
    amount: number;
    code: string;
    content?: string;
  }): Promise<APIResponse> {
    return api.post('/api/v1/payments/sepay/webhook', {
      headers: { Authorization: `Apikey ${SEPAY_KEY}` },
      data: {
        id: input.externalId,
        gateway: 'MB',
        transactionDate: '2026-12-01 08:35:00',
        accountNumber: VIETQR_ACCOUNT.accountNumber,
        code: input.code,
        content: input.content ?? input.code,
        transferType: 'in',
        transferAmount: input.amount,
        referenceCode: `FT-E2E-BSUPP-${input.externalId}`,
      },
    });
  }

  /** Finds an OPEN same-day slot at the exact wall-clock minute, or inserts one. */
  async function findOrCreateSlot(input: {
    serviceId: number;
    doctorId: number;
    roomId: number;
    at: string;
  }): Promise<number> {
    const existing = await pool.query<{ id: string }>(
      `SELECT id FROM examination_slots
        WHERE service_id = $1 AND doctor_id = $2
          AND starts_at = $3::timestamp
          AND status = 'OPEN'
        ORDER BY id LIMIT 1`,
      [input.serviceId, input.doctorId, `${input.at}:00`],
    );
    if (existing.rowCount === 1) return Number(existing.rows[0].id);

    const inserted = await pool.query<{ id: string }>(
      `INSERT INTO examination_slots
         (service_id, doctor_id, room_id, starts_at, ends_at, capacity, status)
       VALUES ($1, $2, $3, $4::timestamp, ($4::timestamp + interval '30 minutes'), 3, 'OPEN')
       RETURNING id`,
      [input.serviceId, input.doctorId, input.roomId, `${input.at}:00`],
    );
    const id = Number(inserted.rows[0].id);
    slotsThisTest.push(id);
    return id;
  }

  async function insertAppointment(patientId: number, slotId: number): Promise<number> {
    const code = `APT-E2E-${runTag}-${Math.floor(Math.random() * 1e6).toString().padStart(6, '0')}`;
    const inserted = await pool.query<{ id: string }>(
      `INSERT INTO appointments
         (appointment_code, patient_id, slot_id, booking_channel, status, booked_at, reason_for_visit)
       VALUES ($1, $2, $3, 'RECEPTION', 'BOOKED', now(), 'E2E B-supplement seeded appointment')
       RETURNING id`,
      [code, patientId, slotId],
    );
    return Number(inserted.rows[0].id);
  }
});

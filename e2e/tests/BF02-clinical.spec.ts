import {
  expect,
  request as playwrightRequest,
  test,
  type APIRequestContext,
} from '@playwright/test';
import type { Pool } from 'pg';

import { setDemoClock } from '../fixtures/clock';
import { closeE2EPool, createE2EPool, markFeePaid } from '../fixtures/db';

/**
 * BF-02 — Clinical & Diagnostic acceptance, criteria 6 / 7 / 8 / 12 / 14.
 *
 * All five criteria are backend business rules, so everything is asserted through the real HTTP API
 * plus direct DB reads (no UI). Payment setup uses `markFeePaid()` (the DB settlement helper) because
 * the criteria are about the *payment gate*, not about collecting money (that flow is DEMO-01/06).
 *
 *  6. payment before the initial examination — an unpaid walk-in is BLOCKED on the queue board
 *     (`blockedReason = UNPAID_EXAMINATION_FEE`, `isEligible = false`) and `call-next` refuses with
 *     409; after settlement the entry becomes eligible and `call-next` returns it.
 *  7. payment before CLS — a freshly ordered diagnostic order is not eligible to confirm while its
 *     charge is unpaid (detail `eligibility.isEligible = false`, confirm -> 409); after settlement the
 *     same order is eligible and confirm succeeds.
 *  8. auto-routing with no available point — a diagnostic service that has no compatible active
 *     service point yields an ORDERED order with `assigned_service_point_id = NULL`, an audit row
 *     `DIAGNOSTIC_ROUTING_EXHAUSTED` (the staff-facing signal; the API also pushes a realtime
 *     queue-changed event, there is no persisted notification row for this path) and no crash/drop.
 * 12. refusal & cancellation — reception records a refusal (decline row + DIAGNOSTIC_ORDER_DECLINED
 *     notification for the ordering doctor, order NOT cancelled); cancelling an unperformed unpaid
 *     order cancels its charge, cancelling an unperformed PAID order opens a payment exception.
 * 14. clinical finalize is independent of payment — completing the visit succeeds while the medicine
 *     bill it issues is still unpaid; only administrative check-out is blocked by the debt.
 *
 * Serial: every step continues the same visit/order graph. Self-seeding: walk-in visits are created
 * through the reception API; the "no compatible service point" service is inserted in DB and removed
 * in afterAll. Requires a fresh isolated lane DB (see run-e2e-isolated.ps1).
 */

const API_URL = (process.env.E2E_API_URL ?? 'http://localhost:5168').replace(/\/+$/, '');
const DEMO_PASSWORD = 'Demo@12345';

const RECEPTION_EMAIL = 'reception01@medflow.test';
const DOCTOR1_EMAIL = 'doctor01@medflow.test';
const DOCTOR2_EMAIL = 'doctor02@medflow.test';
const DIAG_STAFF_EMAIL = 'diagnostic_staff01@medflow.test';

const DOCTOR1_ID = 1;
const DOCTOR2_ID = 2;
const EXAM_ROOM1_ID = 1;
const EXAM_ROOM2_ID = 3;
const EXAM_SERVICE_POINT1_ID = 1;
const EXAM_SERVICE_POINT2_ID = 2;

const SERVICE_DIA_CBC = 5; // Công thức máu — criterion 7 order
const SERVICE_DIA_US = 6; // Siêu âm bụng — refusal order
const SERVICE_DIA_ECG = 7; // Điện tâm đồ — unpaid cancel order
const SERVICE_DIA_HP = 8; // Test H. pylori — paid cancel order
const UNROUTED_SERVICE_CODE = 'DIA-E2E-NOPOINT';
const UNROUTED_SERVICE_NAME = 'Xét nghiệm E2E không có điểm phục vụ';
const E2E_MEDICINE_CODE = 'MED-001';

const WALK_IN_CLOCK = '2026-12-01T08:30';
const REASON_PREFIX = 'E2E BF02:';

interface Session {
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

interface WalkInVisit {
  visitId: number;
  visitCode: string;
}

interface QueueEntryDto {
  visitCode: string;
  servicePointId: string;
  status: string;
  queueType: string;
  isEligible: boolean;
  blockedReason: string | null;
  queueGroup: string | null;
  ineligibleReason: string | null;
}

interface QueueBoard {
  servicePoints: Array<{ servicePointId?: string; entries: QueueEntryDto[] }>;
}

interface DiagnosticOrderRead {
  orderId: number;
  orderCode: string;
  serviceId: number;
  serviceCode: string;
  servicePointId: number | null;
  status: string;
  requiredForConclusion: boolean;
}

interface ReviewDetail {
  order: {
    orderCode: string;
    status: string;
    eligibility: {
      isEligible: boolean;
      canConfirm: boolean;
      disabledReason: string | null;
    };
  };
}

interface DeclineResponse {
  orderId: number;
  orderCode: string;
  orderStatus: string;
  selectionStatus: string;
  visitChargeId: number | null;
  chargeStatus: string | null;
  wasAlreadyPaid: boolean;
  refusalRecorded: boolean;
  doctorNotified: boolean;
  notifiedDoctorId: number | null;
}

interface AdministrativeCheckoutStatus {
  visitStatus: string | null;
  clinicalCompleted: boolean;
  totalUnpaidChargeAmount: number;
  netOutstandingDebt: number;
  canCheckOut: boolean;
  blockingReasons: string[];
}

const state: {
  pool: Pool;
  api: APIRequestContext;
  reception: Session;
  doctor1: Session;
  doctor2: Session;
  diagStaff: Session;
  visitAId: number;
  visitACode: string;
  visitBId: number;
  visitBCode: string;
  orderCodes: Record<number, string>;
  unroutedServiceId: number | null;
  unroutedOrderId: number | null;
} = {
  pool: undefined as unknown as Pool,
  api: undefined as unknown as APIRequestContext,
  reception: undefined as unknown as Session,
  doctor1: undefined as unknown as Session,
  doctor2: undefined as unknown as Session,
  diagStaff: undefined as unknown as Session,
  visitAId: 0,
  visitACode: '',
  visitBId: 0,
  visitBCode: '',
  orderCodes: {},
  unroutedServiceId: null,
  unroutedOrderId: null,
};

test.describe.configure({ mode: 'serial' });

test.describe('BF-02 — clinical & diagnostic gates (6,7,8,12,14)', () => {
  test.beforeAll(async () => {
    state.pool = createE2EPool();
    state.api = await playwrightRequest.newContext({ baseURL: API_URL });

    // Walk-in registration/queue work only inside reception hours (07:30-11:30 / 13:30-16:30).
    await setDemoClock(WALK_IN_CLOCK);

    state.reception = await login(RECEPTION_EMAIL);
    state.doctor1 = await login(DOCTOR1_EMAIL);
    state.doctor2 = await login(DOCTOR2_EMAIL);
    state.diagStaff = await login(DIAG_STAFF_EMAIL);
  });

  test.afterAll(async () => {
    try {
      for (const visitId of [state.visitAId, state.visitBId]) {
        if (visitId > 0) {
          try {
            await deleteVisitGraph(state.pool, visitId);
          } catch (error) {
            console.warn(
              `BF02 cleanup could not delete visit #${visitId}: ${
                error instanceof Error ? error.message : String(error)
              }`,
            );
          }
        }
      }
      if (state.unroutedServiceId) {
        await state.pool.query(
          'DELETE FROM doctor_service_authorizations WHERE service_id = $1',
          [state.unroutedServiceId],
        );
        await state.pool.query('DELETE FROM service_prices WHERE service_id = $1', [
          state.unroutedServiceId,
        ]);
        await state.pool.query('DELETE FROM services WHERE id = $1', [state.unroutedServiceId]);
      }
    } finally {
      await state.api?.dispose();
      await closeE2EPool(state.pool);
    }
  });

  // -------------------------------------------------------------------------
  // Criterion 6 — payment before the initial examination; no payment -> End.
  // -------------------------------------------------------------------------
  test('no-pay-no-exam: unpaid walk-in is blocked from the examination queue, callable after payment', async () => {
    const visit = await createWalkInVisit({
      patientCode: 'PAT-0001',
      departmentId: '2',
      serviceId: String(1),
      doctorId: DOCTOR1_ID,
      roomId: EXAM_ROOM1_ID,
    });
    state.visitAId = visit.visitId;
    state.visitACode = visit.visitCode;

    // Ledger truth: the examination charge exists and is unpaid.
    const examCharge = await getExaminationCharge(visit.visitCode);
    expect(examCharge.status).toBe('ACTIVE');
    expect(Number(examCharge.unit_price)).toBeGreaterThan(0);
    expect(await countPaidAllocations(examCharge.id)).toBe(0);

    // Queue truth: the entry is present but NOT eligible, blocked on payment.
    let entry = findQueueEntry(await getQueueBoard(), visit.visitCode);
    expect(entry, `queue entry for ${visit.visitCode} must be on the board`).toBeTruthy();
    expect(entry!.status).toBe('WAITING');
    expect(entry!.blockedReason).toBe('UNPAID_EXAMINATION_FEE');
    expect(entry!.isEligible).toBe(false);

    // Backend truth: call-next must not call the unpaid patient.
    const blockedCall = await state.api.post(
      `/api/v1/queue/service-points/${EXAM_SERVICE_POINT1_ID}/call-next`,
      { headers: authHeader(state.reception), data: {} },
    );
    expect(blockedCall.status()).toBe(409);
    const blockedCallBody = (await blockedCall.json()) as { detail?: string };
    expect(blockedCallBody.detail ?? '').toContain('chưa hoàn tất thanh toán phí khám');
    const stillWaiting = await state.pool.query<{ status: string }>(
      'SELECT status FROM queue_entries WHERE visit_id = $1 AND queue_type = $2',
      [visit.visitId, 'EXAMINATION'],
    );
    expect(stillWaiting.rows[0]?.status).toBe('WAITING');

    // Pay the examination fee (simulated settlement) -> the entry becomes callable.
    const payment = await markFeePaid(state.pool, { visitCode: visit.visitCode });
    expect(payment.chargeIds).toContain(examCharge.id);
    expect(payment.amount).toBe(Number(examCharge.unit_price));

    entry = findQueueEntry(await getQueueBoard(), visit.visitCode);
    expect(entry).toBeTruthy();
    expect(entry!.blockedReason).toBeNull();
    expect(entry!.isEligible).toBe(true);

    const called = await state.api.post(
      `/api/v1/queue/service-points/${EXAM_SERVICE_POINT1_ID}/call-next`,
      { headers: authHeader(state.reception), data: {} },
    );
    await expectOk(called, 'call-next after payment');
    const calledBody = (await called.json()) as { calledEntry?: QueueEntryDto | null };
    expect(calledBody.calledEntry?.visitCode).toBe(visit.visitCode);
  });

  // -------------------------------------------------------------------------
  // Criterion 7 — payment before CLS; no payment -> the order cannot proceed.
  // Also seeds the order graph used by criteria 8 and 12.
  // -------------------------------------------------------------------------
  test('no-pay-no-cls: an unpaid diagnostic order is not eligible to confirm; after payment it is', async () => {
    expect(state.visitACode).not.toBe('');

    await startClinicalSession(state.doctor1, state.visitACode);

    // Order four services through the real doctor endpoint:
    //   5 = criterion 7 (accepted optional), 6 = refusal, 7 = unpaid cancel, 8 = paid cancel (mandatory).
    const created = await createDiagnosticOrders(state.doctor1, state.visitACode, [
      { serviceId: SERVICE_DIA_CBC, requiredForConclusion: false, patientAccepted: true },
      { serviceId: SERVICE_DIA_US, requiredForConclusion: false },
      { serviceId: SERVICE_DIA_ECG, requiredForConclusion: false, patientAccepted: true },
      { serviceId: SERVICE_DIA_HP, requiredForConclusion: true, patientAccepted: true },
    ]);
    expect(created).toHaveLength(4);
    for (const order of created) {
      state.orderCodes[order.serviceId] = order.orderCode;
      expect(order.status).toBe('ORDERED');
    }

    const cbcOrder = created.find((order) => order.serviceId === SERVICE_DIA_CBC)!;
    const cbcCharge = await getDiagnosticCharge(cbcOrder.orderId);
    expect(cbcCharge.status).toBe('ACTIVE');
    expect(await countPaidAllocations(cbcCharge.id)).toBe(0);

    // Staff-facing eligibility says: cannot confirm while the diagnostic charge is unpaid.
    const unpaidDetail = await getReviewDetail(state.diagStaff, cbcOrder.orderCode);
    expect(unpaidDetail.order.eligibility.isEligible).toBe(false);
    expect(unpaidDetail.order.eligibility.canConfirm).toBe(false);
    expect(unpaidDetail.order.eligibility.disabledReason).toBe(
      'Chưa hoàn tất thanh toán khoản phí trước khi thực hiện dịch vụ.',
    );

    // The confirm endpoint enforces the same gate server-side.
    const blockedConfirm = await state.api.post(
      `/api/v1/diagnostic/orders/${cbcOrder.orderCode}/confirm`,
      {
        headers: authHeader(state.diagStaff),
        data: { isEligibilityVerified: true, eligibilityConfirmed: true, patientPresent: true },
      },
    );
    expect(blockedConfirm.status()).toBe(409);
    const blockedConfirmBody = (await blockedConfirm.json()) as { detail?: string };
    expect(blockedConfirmBody.detail ?? '').toContain('hoàn tất thanh toán');

    const untouched = await state.pool.query<{ status: string; confirmed_at: string | null }>(
      'SELECT status, confirmed_at FROM diagnostic_orders WHERE id = $1',
      [cbcOrder.orderId],
    );
    expect(untouched.rows[0]?.status).toBe('ORDERED');
    expect(untouched.rows[0]?.confirmed_at).toBeNull();

    // Settle only this order's charge -> it becomes eligible.
    const payment = await markFeePaid(state.pool, {
      visitCode: state.visitACode,
      chargeIds: [cbcCharge.id],
    });
    expect(payment.chargeIds).toEqual([cbcCharge.id]);

    const paidDetail = await getReviewDetail(state.diagStaff, cbcOrder.orderCode);
    expect(paidDetail.order.eligibility.isEligible).toBe(true);
    expect(paidDetail.order.eligibility.disabledReason).toBeNull();

    const confirmed = await state.api.post(
      `/api/v1/diagnostic/orders/${cbcOrder.orderCode}/confirm`,
      {
        headers: authHeader(state.diagStaff),
        data: { isEligibilityVerified: true, eligibilityConfirmed: true, patientPresent: true },
      },
    );
    await expectOk(confirmed, 'confirm after payment');

    const confirmedRow = await state.pool.query<{ status: string; confirmed_at: string | null }>(
      'SELECT status, confirmed_at FROM diagnostic_orders WHERE id = $1',
      [cbcOrder.orderId],
    );
    expect(confirmedRow.rows[0]?.status).toBe('CONFIRMED');
    expect(confirmedRow.rows[0]?.confirmed_at).not.toBeNull();
  });

  // -------------------------------------------------------------------------
  // Criterion 8 — auto-routing when no compatible service point exists.
  // -------------------------------------------------------------------------
  test('auto-routing-no-point: order stays ORDERED for manual handling, nothing crashes or is dropped', async () => {
    expect(state.visitACode).not.toBe('');

    // Seed a diagnostic service with a valid department/price/doctor authorization but NO
    // queue_service_points row for that service (and no shared point in its department).
    const service = await state.pool.query<{ id: string }>(
      `INSERT INTO services (
         hospital_id, department_id, specialty_id, service_code, name, service_type,
         description, allows_online_booking, requires_result_verification, is_active)
       VALUES (1, 4, 3, $1, $2, 'DIAGNOSTIC', $3, FALSE, TRUE, TRUE)
       RETURNING id`,
      [UNROUTED_SERVICE_CODE, UNROUTED_SERVICE_NAME, 'Dịch vụ E2E dùng cho kiểm thử auto-routing BF-02'],
    );
    state.unroutedServiceId = Number(service.rows[0].id);
    await state.pool.query(
      `INSERT INTO service_prices (service_id, price_amount, effective_from)
       VALUES ($1, 50000, TIMESTAMP '2026-01-01 00:00:00')`,
      [state.unroutedServiceId],
    );
    await state.pool.query(
      `INSERT INTO doctor_service_authorizations (doctor_id, service_id, is_active)
       VALUES ($1, $2, TRUE)`,
      [DOCTOR1_ID, state.unroutedServiceId],
    );

    const created = await createDiagnosticOrders(state.doctor1, state.visitACode, [
      { serviceId: state.unroutedServiceId, requiredForConclusion: false },
    ]);
    expect(created).toHaveLength(1);
    const unrouted = created[0];
    state.unroutedOrderId = unrouted.orderId;
    state.orderCodes[state.unroutedServiceId] = unrouted.orderCode;

    // API truth: order accepted, ORDERED, with no routed service point.
    expect(unrouted.status).toBe('ORDERED');
    expect(unrouted.servicePointId).toBeNull();

    // DB truth: order exists, is not dropped, has an active charge and no diagnostic queue entry.
    const row = await state.pool.query<{
      status: string;
      assigned_service_point_id: string | null;
      queue_entry_id: string | null;
    }>(
      'SELECT status, assigned_service_point_id, queue_entry_id FROM diagnostic_orders WHERE id = $1',
      [unrouted.orderId],
    );
    expect(row.rows[0]?.status).toBe('ORDERED');
    expect(row.rows[0]?.assigned_service_point_id).toBeNull();
    expect(row.rows[0]?.queue_entry_id).toBeNull();

    const charge = await getDiagnosticCharge(unrouted.orderId);
    expect(charge.status).toBe('ACTIVE');
    expect(Number(charge.unit_price)).toBe(50000);

    const queueEntries = await state.pool.query(
      'SELECT 1 FROM queue_entries WHERE diagnostic_order_id = $1',
      [unrouted.orderId],
    );
    expect(queueEntries.rowCount).toBe(0);

    // Staff notification policy for this path: an audit signal "DIAGNOSTIC_ROUTING_EXHAUSTED"
    // (plus a realtime queue-changed push). There is no persisted notifications row, so the audit
    // log is the durable evidence that the case was surfaced for manual assignment.
    const audit = await state.pool.query<{ action: string; reason: string | null }>(
      `SELECT action, reason FROM audit_logs
        WHERE action = 'DIAGNOSTIC_ROUTING_EXHAUSTED' AND entity_id = $1`,
      [String(unrouted.orderId)],
    );
    expect(audit.rowCount).toBe(1);
    expect(audit.rows[0].reason ?? '').toContain('Không còn điểm phục vụ cận lâm sàng khả dụng');
  });

  // -------------------------------------------------------------------------
  // Criterion 12 — refusal and cancellation of diagnostic orders.
  // -------------------------------------------------------------------------
  test('refuse-cancel-order: refusal is recorded + doctor notified; cancel handles unpaid and paid charges', async () => {
    const ultrasoundCode = state.orderCodes[SERVICE_DIA_US];
    const ecgCode = state.orderCodes[SERVICE_DIA_ECG];
    const hpCode = state.orderCodes[SERVICE_DIA_HP];
    expect(ultrasoundCode).toBeTruthy();
    expect(ecgCode).toBeTruthy();
    expect(hpCode).toBeTruthy();

    // (a) Reception records the patient's refusal (this does NOT cancel the order).
    const refusalReason = 'Bệnh nhân từ chối siêu âm bụng, đã siêu âm ở cơ sở khác tuần này.';
    const declined = await state.api.post(
      `/api/v1/reception/visits/${state.visitACode}/diagnostic-orders/${ultrasoundCode}/decline`,
      { headers: authHeader(state.reception), data: { reason: refusalReason } },
    );
    await expectOk(declined, 'record diagnostic refusal');
    const declinedBody = (await declined.json()) as DeclineResponse;
    expect(declinedBody.refusalRecorded).toBe(true);
    expect(declinedBody.doctorNotified).toBe(true);
    expect(declinedBody.notifiedDoctorId).toBe(DOCTOR1_ID);
    expect(declinedBody.orderStatus).toBe('ORDERED');
    expect(declinedBody.chargeStatus).toBe('ACTIVE');

    const declineRow = await state.pool.query<{
      source: string;
      reason: string;
      notified_doctor_id: string | null;
      notified_doctor_user_id: string | null;
    }>(
      `SELECT source, reason, notified_doctor_id, notified_doctor_user_id
         FROM diagnostic_order_declines WHERE diagnostic_order_id = $1`,
      [declinedBody.orderId],
    );
    expect(declineRow.rowCount).toBe(1);
    expect(declineRow.rows[0].source).toBe('RECEPTION');
    expect(declineRow.rows[0].reason).toBe(refusalReason);
    expect(Number(declineRow.rows[0].notified_doctor_id)).toBe(DOCTOR1_ID);
    expect(declineRow.rows[0].notified_doctor_user_id).not.toBeNull();

    const notification = await state.pool.query<{
      recipient_user_id: string;
      notification_type: string;
      subject: string;
    }>(
      `SELECT recipient_user_id, notification_type, subject FROM notifications
        WHERE visit_id = $1 AND notification_type = 'DIAGNOSTIC_ORDER_DECLINED'`,
      [state.visitAId],
    );
    expect(notification.rowCount).toBe(1);
    expect(Number(notification.rows[0].recipient_user_id)).toBe(
      Number(declineRow.rows[0].notified_doctor_user_id),
    );
    expect(notification.rows[0].subject).toContain('Bệnh nhân từ chối');

    // (b1) Cancel an unperformed UNPAID order -> order + charge are cancelled, no payment exception.
    const ecgOrderId = await getOrderIdByCode(ecgCode);
    const ecgCharge = await getDiagnosticCharge(ecgOrderId);
    const cancelUnpaid = await state.api.post(
      `/api/v1/doctor/consultation/${state.visitACode}/diagnostic-orders/${ecgCode}/cancel`,
      {
        headers: authHeader(state.doctor1),
        data: { reason: 'Bệnh nhân không thực hiện điện tâm đồ, hủy chỉ định.' },
      },
    );
    await expectOk(cancelUnpaid, 'cancel unpaid diagnostic order');

    const ecgState = await state.pool.query<{ status: string; cancelled_at: string | null }>(
      'SELECT status, cancelled_at FROM visit_charges WHERE id = $1',
      [ecgCharge.id],
    );
    expect(ecgState.rows[0]?.status).toBe('CANCELLED');
    expect(ecgState.rows[0]?.cancelled_at).not.toBeNull();

    // (b2) Cancel an unperformed PAID order -> charge CANCELLED_REFUND_PENDING + OPEN payment exception.
    const hpOrderId = await getOrderIdByCode(hpCode);
    const hpCharge = await getDiagnosticCharge(hpOrderId);
    const hpPayment = await markFeePaid(state.pool, {
      visitCode: state.visitACode,
      chargeIds: [hpCharge.id],
    });
    expect(hpPayment.chargeIds).toEqual([hpCharge.id]);

    const cancelPaid = await state.api.post(
      `/api/v1/doctor/consultation/${state.visitACode}/diagnostic-orders/${hpCode}/cancel`,
      {
        headers: authHeader(state.doctor1),
        data: { reason: 'Bệnh nhân đổi kế hoạch, hủy test H. pylori sau khi đã thanh toán.' },
      },
    );
    await expectOk(cancelPaid, 'cancel paid diagnostic order');

    const hpState = await state.pool.query<{ status: string; cancelled_at: string | null }>(
      'SELECT status, cancelled_at FROM visit_charges WHERE id = $1',
      [hpCharge.id],
    );
    expect(hpState.rows[0]?.status).toBe('CANCELLED_REFUND_PENDING');
    expect(hpState.rows[0]?.cancelled_at).not.toBeNull();

    const exceptionRow = await state.pool.query<{
      category: string;
      status: string;
      amount: string;
      visit_charge_id: string;
    }>(
      `SELECT category, status, amount, visit_charge_id
         FROM payment_exceptions WHERE visit_id = $1 AND visit_charge_id = $2`,
      [state.visitAId, hpCharge.id],
    );
    expect(exceptionRow.rowCount).toBe(1);
    expect(exceptionRow.rows[0].category).toBe('CANCELLED_PAID_CHARGE');
    expect(exceptionRow.rows[0].status).toBe('OPEN');
    expect(Number(exceptionRow.rows[0].amount)).toBe(Number(hpCharge.unit_price));

    // Cancelled orders are terminal: the order rows stayed CANCELLED and their charges are no longer
    // part of any execution gate.
    const cancelledOrders = await state.pool.query<{ status: string }>(
      'SELECT status FROM diagnostic_orders WHERE id = ANY($1::bigint[])',
      [[ecgOrderId, hpOrderId]],
    );
    expect(cancelledOrders.rows.map((r) => r.status)).toEqual(['CANCELLED', 'CANCELLED']);
  });

  // -------------------------------------------------------------------------
  // Criterion 14 — clinical finalize is independent of payment; check-out is not.
  // -------------------------------------------------------------------------
  test('finalize-independent: visit completes with an unpaid medicine bill; only check-out is blocked', async () => {
    // A second visit on doctor 2 / service point 2 so it does not contend with visit A on SP1.
    const visit = await createWalkInVisit({
      patientCode: 'PAT-0002',
      departmentId: '3',
      serviceId: '2',
      doctorId: DOCTOR2_ID,
      roomId: EXAM_ROOM2_ID,
    });
    state.visitBId = visit.visitId;
    state.visitBCode = visit.visitCode;

    const examPayment = await markFeePaid(state.pool, { visitCode: visit.visitCode });
    expect(examPayment.amount).toBeGreaterThan(0);

    const called = await state.api.post(
      `/api/v1/queue/service-points/${EXAM_SERVICE_POINT2_ID}/call-next`,
      { headers: authHeader(state.reception), data: {} },
    );
    await expectOk(called, 'call-next visit B');
    const calledBody = (await called.json()) as { calledEntry?: QueueEntryDto | null };
    expect(calledBody.calledEntry?.visitCode).toBe(visit.visitCode);

    await startClinicalSession(state.doctor2, visit.visitCode);

    // Draft prescription; the visit completion below issues it and materialises the MEDICINE charge.
    const prescription = await state.api.put(
      `/api/v1/doctor/consultation/${visit.visitCode}/prescription`,
      {
        headers: authHeader(state.doctor2),
        data: {
          items: [
            {
              medicineCode: E2E_MEDICINE_CODE,
              prescribedQuantity: 5,
              doseScheduleText: 'Uống 1 viên x 2 lần/ngày sau ăn sáng và tối',
            },
          ],
          fulfillmentChoice: 'HOSPITAL',
        },
      },
    );
    await expectOk(prescription, 'save draft prescription');

    const completed = await state.api.post(
      `/api/v1/doctor/consultation/${visit.visitCode}/complete`,
      {
        headers: authHeader(state.doctor2),
        data: {
          clinicalConclusion: 'Viêm dạ dày mạn tính, điều trị ức chế bơm proton',
          dischargeInstructions: 'Uống thuốc đúng liều, ăn đúng giờ',
          confirmNoPrescription: false,
          closeUndecidedOptionalOrders: true,
        },
      },
    );
    await expectOk(completed, 'complete visit with unpaid medicine bill');
    const completedBody = (await completed.json()) as { visit: { status: string } };
    expect(completedBody.visit.status).toBe('COMPLETED');

    const visitRow = await state.pool.query<{ status: string; completed_at: string | null }>(
      'SELECT status, completed_at FROM visits WHERE id = $1',
      [visit.visitId],
    );
    expect(visitRow.rows[0]?.status).toBe('COMPLETED');
    expect(visitRow.rows[0]?.completed_at).not.toBeNull();

    // Debt really exists: the medicine charge is ACTIVE and no PAID allocation covers it.
    const medicine = await state.pool.query<{
      id: string;
      charge_type: string;
      status: string;
      unit_price: string;
    }>(
      `SELECT id, charge_type, status, unit_price FROM visit_charges
        WHERE visit_id = $1 AND charge_type = 'MEDICINE'`,
      [visit.visitId],
    );
    expect(medicine.rowCount).toBe(1);
    expect(medicine.rows[0].status).toBe('ACTIVE');
    const medicineChargeId = Number(medicine.rows[0].id);
    const medicineAmount = Number(medicine.rows[0].unit_price);
    expect(medicineAmount).toBeGreaterThan(0);
    expect(await countPaidAllocations(medicineChargeId)).toBe(0);

    // Clinical lifecycle is done; the administrative check-out is what stays blocked by the debt.
    const checkoutStatus = await state.api.get(
      `/api/v1/reception/visits/${visit.visitCode}/check-out`,
      { headers: authHeader(state.reception) },
    );
    await expectOk(checkoutStatus, 'check-out status');
    const status = (await checkoutStatus.json()) as AdministrativeCheckoutStatus;
    expect(status.clinicalCompleted).toBe(true);
    expect(status.canCheckOut).toBe(false);
    expect(status.totalUnpaidChargeAmount).toBe(medicineAmount);
    expect(status.netOutstandingDebt).toBe(medicineAmount);
    expect(
      status.blockingReasons.some((reason) => reason.toLowerCase().includes('công nợ')),
    ).toBe(true);

    const blockedCheckout = await state.api.post(
      `/api/v1/reception/visits/${visit.visitCode}/check-out`,
      { headers: authHeader(state.reception), data: {} },
    );
    expect(blockedCheckout.status()).toBe(409);
  });
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function authHeader(session: Session) {
  return { Authorization: `Bearer ${session.accessToken}` };
}

async function expectOk(
  response: { status(): number; text(): Promise<string> },
  label: string,
): Promise<void> {
  if (response.status() < 200 || response.status() >= 300) {
    throw new Error(`${label} failed (${response.status()}): ${await response.text()}`);
  }
}

async function login(email: string): Promise<Session> {
  const response = await state.api.post('/api/v1/auth/login', {
    data: { email, password: DEMO_PASSWORD },
  });
  if (!response.ok()) {
    throw new Error(`Login failed for ${email} (${response.status()}): ${await response.text()}`);
  }
  return (await response.json()) as Session;
}

async function createWalkInVisit(input: {
  patientCode: string;
  departmentId: string;
  serviceId: string;
  doctorId: number;
  roomId: number;
}): Promise<WalkInVisit> {
  const response = await state.api.post('/api/v1/reception/visits/walk-in', {
    headers: authHeader(state.reception),
    data: {
      PatientCode: input.patientCode,
      DepartmentId: input.departmentId,
      ServiceId: input.serviceId,
      ReasonForVisit: `${REASON_PREFIX} kiểm thử BF-02`,
      Priority: 'NORMAL',
      PaymentMethod: 'CASHIER',
      IsIdentityVerified: true,
      DoctorId: String(input.doctorId),
      ExaminationRoomId: String(input.roomId),
    },
  });
  await expectOk(response, `walk-in for ${input.patientCode}`);
  return (await response.json()) as WalkInVisit;
}

async function startClinicalSession(doctor: Session, visitCode: string): Promise<void> {
  await expectOk(
    await state.api.post(`/api/v1/doctor/consultation/${visitCode}/open`, {
      headers: authHeader(doctor),
      data: {},
    }),
    'open consultation',
  );
  await expectOk(
    await state.api.post(`/api/v1/doctor/consultation/${visitCode}/clinical-examination`, {
      headers: authHeader(doctor),
      data: {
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
      },
    }),
    'record clinical examination',
  );
  await expectOk(
    await state.api.post(`/api/v1/doctor/consultation/${visitCode}/diagnosis`, {
      headers: authHeader(doctor),
      data: {
        primaryIcd10Code: 'K29.5',
        primaryClinicalDiagnosis: 'Viêm dạ dày mạn tính',
        clinicalConclusion: 'Viêm dạ dày mạn tính, theo dõi HP',
        isConfirmed: true,
      },
    }),
    'record diagnosis',
  );
}

async function createDiagnosticOrders(
  doctor: Session,
  visitCode: string,
  items: Array<{ serviceId: number; requiredForConclusion: boolean; patientAccepted?: boolean }>,
): Promise<DiagnosticOrderRead[]> {
  const response = await state.api.post(
    `/api/v1/doctor/consultation/${visitCode}/diagnostic-orders`,
    {
      headers: authHeader(doctor),
      data: {
        items: items.map((item) => ({
          serviceId: item.serviceId,
          requiredForConclusion: item.requiredForConclusion,
          patientAccepted: item.patientAccepted,
          instruction: `${REASON_PREFIX} chỉ định kiểm thử`,
        })),
        transitionToAwaitingResults: false,
      },
    },
  );
  await expectOk(response, 'create diagnostic orders');
  const body = (await response.json()) as {
    clinicalContext: { diagnosticOrders: DiagnosticOrderRead[] };
  };
  return body.clinicalContext.diagnosticOrders.filter((order) =>
    items.some((item) => item.serviceId === order.serviceId),
  );
}

async function getQueueBoard(): Promise<QueueBoard> {
  const response = await state.api.get('/api/v1/reception/examination-queue', {
    headers: authHeader(state.reception),
  });
  await expectOk(response, 'examination queue board');
  return (await response.json()) as QueueBoard;
}

function findQueueEntry(board: QueueBoard, visitCode: string): QueueEntryDto | undefined {
  for (const point of board.servicePoints ?? []) {
    const match = point.entries?.find((entry) => entry.visitCode === visitCode);
    if (match) return match;
  }
  return undefined;
}

async function getReviewDetail(
  staff: Session,
  orderCode: string,
): Promise<ReviewDetail> {
  const response = await state.api.get(`/api/v1/diagnostic-orders/${orderCode}/review`, {
    headers: authHeader(staff),
  });
  await expectOk(response, `review detail ${orderCode}`);
  return (await response.json()) as ReviewDetail;
}

async function getExaminationCharge(
  visitCode: string,
): Promise<{ id: number; status: string; unit_price: string | null }> {
  const response = await state.pool.query<{
    id: string;
    status: string;
    unit_price: string | null;
  }>(
    `SELECT vc.id, vc.status, vc.unit_price
       FROM visit_charges vc
       JOIN visits v ON v.id = vc.visit_id
      WHERE v.visit_code = $1 AND vc.charge_type = 'EXAMINATION'
      ORDER BY vc.id
      LIMIT 1`,
    [visitCode],
  );
  if (response.rowCount !== 1) {
    throw new Error(`Expected exactly one examination charge for ${visitCode}.`);
  }
  return {
    id: Number(response.rows[0].id),
    status: response.rows[0].status,
    unit_price: response.rows[0].unit_price,
  };
}

async function getDiagnosticCharge(
  orderId: number,
): Promise<{ id: number; status: string; unit_price: string | null }> {
  const response = await state.pool.query<{
    id: string;
    status: string;
    unit_price: string | null;
  }>(
    `SELECT id, status, unit_price FROM visit_charges
      WHERE diagnostic_order_id = $1 ORDER BY id LIMIT 1`,
    [orderId],
  );
  if (response.rowCount !== 1) {
    throw new Error(`Expected one diagnostic charge for order #${orderId}.`);
  }
  return {
    id: Number(response.rows[0].id),
    status: response.rows[0].status,
    unit_price: response.rows[0].unit_price,
  };
}

async function getOrderIdByCode(orderCode: string): Promise<number> {
  const response = await state.pool.query<{ id: string }>(
    'SELECT id FROM diagnostic_orders WHERE order_code = $1',
    [orderCode],
  );
  if (response.rowCount !== 1) {
    throw new Error(`Diagnostic order ${orderCode} not found.`);
  }
  return Number(response.rows[0].id);
}

async function countPaidAllocations(chargeId: number): Promise<number> {
  const response = await state.pool.query<{ count: string }>(
    `SELECT COUNT(*)::text AS count FROM payment_allocations
      WHERE visit_charge_id = $1 AND upper(btrim(status)) = 'PAID'`,
    [chargeId],
  );
  return Number(response.rows[0]?.count ?? '0');
}

/**
 * Deletes only the visit graph created by this spec, in FK order (same shape as DEMO-04).
 * Audit logs are intentionally retained (append-only evidence, no FK to visits).
 */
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
      ['DELETE FROM payments WHERE visit_id = $1', [visitId]], // allocations cascade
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

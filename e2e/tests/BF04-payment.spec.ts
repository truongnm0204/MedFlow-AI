import { expect, test, type APIResponse } from '@playwright/test';
import { request as playwrightRequest, type APIRequestContext } from '@playwright/test';
import type { Pool } from 'pg';

import { setDemoClock } from '../fixtures/clock';
import { closeE2EPool, createE2EPool } from '../fixtures/db';

/**
 * BF-04 — Payment: criteria 23-30.
 *
 * Everything is driven through the real HTTP API and asserted on API responses plus the isolated
 * `bf04_e2e` schema. No product code is edited and no ledger state is faked:
 *  - cash settlements go through POST /visits/{code}/payments/cash (real staff attribution),
 *  - QR settlements go through POST /visits/{code}/payments/qr followed by a simulated SePay
 *    webhook (POST /payments/sepay/webhook) signed with E2E_SEPAY_KEY.
 *
 * Webhook matching mechanism (read from SePayWebhookService.ExtractCode):
 *  - `code` is used directly when it is exactly `MF<digits>` (<= 40 chars);
 *  - otherwise the first `MF<digits>` token inside `content` is used.
 *    QR payments are issued with `payment_code = "MF" + paymentId` and the QR `transferContent`
 *    equals that code, so both the `code` field and the transfer content match the same payment.
 *  - Amount handling for a charge-scoped/allocated payment compares `transferAmount` with the sum
 *    of that payment's allocations: exact -> PAID; lower -> PARTIAL + MISMATCH payment;
 *    higher -> OVERPAID + MISMATCH payment + OPEN GATEWAY_OVERPAID exception.
 *
 * Ordering: `allocation-per-charge` (criterion 25) runs first because it is the only test that
 * needs the examination queue and a doctor consultation; later tests only need reception/ledger.
 *
 * Prerequisites: isolated lane backend+DB from run-e2e-isolated.ps1, demo clock inside reception
 * hours (07:30-11:30). `vietqr_account` is seeded in beforeAll (idempotent, no unique constraint
 * exists on hospital_policies, so INSERT ... WHERE NOT EXISTS is used).
 */

const API_URL = (process.env.E2E_API_URL ?? 'http://localhost:5168').replace(/\/+$/, '');
const DEMO_PASSWORD = 'Demo@12345';
const SEPAY_KEY = process.env.E2E_SEPAY_KEY ?? '';

const RECEPTION_EMAIL = 'reception01@medflow.test';
const DOCTOR_EMAIL = 'doctor01@medflow.test';
const DIAG_STAFF_EMAIL = 'diagnostic_staff01@medflow.test';
const HOSPITAL_ADMIN_EMAIL = 'hospital_admin01@medflow.test';

const E2E_DEPARTMENT_ID = '2';
const E2E_SERVICE_ID = '1';
const E2E_DOCTOR_ID = '1';
const E2E_ROOM_ID = '1';
const E2E_EXAM_SERVICE_POINT_ID = 1;

const SERVICE_DIA_CBC = 5;
const SERVICE_DIA_US = 6;
const SERVICE_DIA_ECG = 7;

const WALK_IN_CLOCK = '2026-12-01T08:30';
const EXPIRY_CLOCK = '2026-12-01T09:10';

const VIETQR_ACCOUNT = {
  bin: '970418',
  accountNumber: '123456789',
  accountName: 'MEDFLOW TEST',
};

interface LoginResponse {
  accessToken: string;
  user: { id: number; email: string; roles: string[]; patientCode: string | null };
}

interface Session {
  accessToken: string;
  user: LoginResponse['user'];
}

interface WalkInVisit {
  visitId: number;
  visitCode: string;
  queueEntryId?: number;
}

interface VisitChargeRow {
  id: number;
  status: string;
  unitPrice: number;
}

interface QrAllocation {
  allocationId: number | null;
  visitChargeId: number;
  chargeType: string;
  allocatedAmount: number;
  status: string;
}

interface QrPaymentResponse {
  visitId: number;
  visitCode: string;
  paymentId: number;
  paymentCode: string;
  amount: number;
  currency: string;
  status: string;
  qrPayload: string;
  bankBin: string;
  accountNumber: string;
  accountName: string;
  transferContent: string;
  issueKind: string;
  visitChargeId: number | null;
  allocations: QrAllocation[];
  expiresAtLocal: string | null;
}

interface CashPaymentResponse {
  visitId: number;
  visitCode: string;
  paymentId: number;
  paymentCode: string;
  amount: number;
  currency: string;
  status: string;
  paymentMethod: string;
  collectedByStaffId: number;
  collectedByStaffName: string | null;
  idempotencyKey: string;
  paidAt: string;
  isIdempotentReplay: boolean;
  allocations: QrAllocation[];
}

interface DiagnosticOrderRead {
  orderId: number;
  orderCode: string;
  serviceId: number;
  status: string;
}

interface PaymentRow {
  id: string;
  payment_code: string | null;
  status: string;
  amount: string;
  paid_at_text: string | null;
  external_reference: string | null;
  payment_method: string | null;
  collected_by_staff_id: string | null;
  payment_scope: string;
  visit_charge_id: string | null;
}

interface AllocationRow {
  visit_charge_id: string;
  allocated_amount: string;
  status: string;
}

interface ExceptionRow {
  id: string;
  exception_code: string;
  hospital_id: string | null;
  category: string;
  status: string;
  amount: string;
  payment_id: string | null;
  visit_charge_id: string | null;
}

interface ReceiptLine {
  visitChargeId: number | null;
  chargeType: string;
  serviceCode: string | null;
  serviceName: string | null;
  amount: number;
}

interface PaymentReceipt {
  paymentId: number;
  receiptNumber: string;
  receiptKind: string;
  issuedAt: string | null;
  currency: string;
  hospitalId: number | null;
  hospitalCode: string | null;
  hospitalName: string | null;
  visitCode: string | null;
  patientCode: string | null;
  patientName: string | null;
  lines: ReceiptLine[];
  totalAmount: number;
  paymentMethod: string | null;
  paymentMethodLabel: string | null;
  collectedByStaffName: string | null;
  externalReference: string | null;
}

test.describe.configure({ mode: 'serial' });

test.describe('BF-04 — payment (criteria 23-30)', () => {
  let pool: Pool;
  let api: APIRequestContext;
  let reception: Session;
  let doctor: Session;
  let diagStaff: Session;
  let hospitalAdmin: Session;

  let receptionStaffId = 0;
  // Visits created by the running test, torn down in afterEach: exam room RM-001 holds only two
  // active visits at a time, and one open visit per patient per day is enforced.
  let visitsThisTest: number[] = [];
  let webhookExternalId = 9_100_000_000;

  test.beforeAll(async () => {
    if (!SEPAY_KEY) {
      throw new Error(
        'E2E_SEPAY_KEY is not set. Run this spec through run-e2e-isolated.ps1, which sets both SePay__WebhookApiKey and E2E_SEPAY_KEY.',
      );
    }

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

    // Walk-in registration/queue work only inside reception hours (07:30-11:30 / 13:30-16:30).
    await setDemoClock(WALK_IN_CLOCK);

    reception = await login(RECEPTION_EMAIL);
    doctor = await login(DOCTOR_EMAIL);
    diagStaff = await login(DIAG_STAFF_EMAIL);
    hospitalAdmin = await login(HOSPITAL_ADMIN_EMAIL);

    const staff = await pool.query<{ id: string }>(
      'SELECT id FROM staff WHERE user_id = $1 ORDER BY id LIMIT 1',
      [reception.user.id],
    );
    if (staff.rowCount !== 1) {
      throw new Error(`No staff row for reception user #${reception.user.id}.`);
    }
    receptionStaffId = Number(staff.rows[0].id);

    // VietQR account is not seeded. hospital_policies has NO unique constraint on
    // (hospital_id, policy_type, policy_key), so ON CONFLICT is unusable: guard with NOT EXISTS.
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
  });

  test.afterEach(async () => {
    for (const visitId of visitsThisTest) {
      try {
        await deleteVisitGraph(pool, visitId);
      } catch (error) {
        // Best-effort teardown; the lane database is reset per scenario anyway.
        console.warn(
          `BF04 cleanup could not delete visit #${visitId}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }
    visitsThisTest = [];
  });

  test.afterAll(async () => {
    await api?.dispose();
    await closeE2EPool(pool);
  });

  // -------------------------------------------------------------------------
  // Criterion 25 — payment allocation across multiple charges.
  // Runs first: it needs the examination queue and a doctor consultation.
  // -------------------------------------------------------------------------
  test('allocation-per-charge — a grouped QR settles only its target charges; an unpaid charge stays ineligible', async () => {
    // One walk-in per patient per day is enforced, so every test uses its own seeded patient.
    const visit = await createWalkInVisit('PAT-0001');
    const exam = await getExaminationCharge(visit.visitCode);
    expect(exam.status).toBe('ACTIVE');

    // Setup: settle the examination fee in cash so the doctor can be called.
    const examCash = await payCash(visit.visitCode, [exam.id], 'bf04-25-exam-cash');
    expect(examCash.status).toBe('PAID');

    const called = await api.post(
      `/api/v1/queue/service-points/${E2E_EXAM_SERVICE_POINT_ID}/call-next`,
      { headers: authHeader(reception), data: {} },
    );
    await expectOk(called, 'call next');
    const calledBody = (await called.json()) as { calledEntry?: { visitCode?: string } };
    expect(calledBody.calledEntry?.visitCode).toBe(visit.visitCode);

    await startClinicalSession(visit.visitCode);

    const orders = await createDiagnosticOrders(visit.visitCode, [
      { serviceId: SERVICE_DIA_CBC, requiredForConclusion: false, patientAccepted: true },
      { serviceId: SERVICE_DIA_US, requiredForConclusion: false, patientAccepted: true },
      { serviceId: SERVICE_DIA_ECG, requiredForConclusion: false, patientAccepted: true },
    ]);
    const cbcOrder = orders.find((order) => order.serviceId === SERVICE_DIA_CBC)!;
    const usOrder = orders.find((order) => order.serviceId === SERVICE_DIA_US)!;
    const ecgOrder = orders.find((order) => order.serviceId === SERVICE_DIA_ECG)!;
    expect(cbcOrder && usOrder && ecgOrder).toBeTruthy();

    const cbcCharge = await getDiagnosticCharge(cbcOrder.orderId);
    const usCharge = await getDiagnosticCharge(usOrder.orderId);
    const ecgCharge = await getDiagnosticCharge(ecgOrder.orderId);
    for (const charge of [cbcCharge, usCharge, ecgCharge]) {
      expect(charge.status).toBe('ACTIVE');
      expect(charge.unitPrice).toBeGreaterThan(0);
    }

    // Pay ONLY the CBC + ultrasound charges, not the ECG charge.
    const qr = await createQr(visit.visitCode, [cbcCharge.id, usCharge.id]);
    expect(qr.status).toBe('PENDING');
    expect(qr.amount).toBe(cbcCharge.unitPrice + usCharge.unitPrice);
    expect(qr.allocations).toHaveLength(2);
    expect(qr.allocations.map((a) => a.visitChargeId).sort()).toEqual(
      [cbcCharge.id, usCharge.id].sort(),
    );
    for (const allocation of qr.allocations) {
      expect(allocation.status).toBe('PENDING');
      const expected = allocation.visitChargeId === cbcCharge.id ? cbcCharge.unitPrice : usCharge.unitPrice;
      expect(Number(allocation.allocatedAmount)).toBe(expected);
    }

    const payment = await getPaymentRow(qr.paymentId);
    expect(payment.status).toBe('PENDING');
    expect(payment.payment_scope).toBe('ALLOCATED');
    expect(payment.visit_charge_id).toBeNull();
    expect(Number(payment.amount)).toBe(qr.amount);

    // The non-target ECG charge has no allocation at all.
    const ecgAllocations = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM payment_allocations WHERE visit_charge_id = $1`,
      [ecgCharge.id],
    );
    expect(Number(ecgAllocations.rows[0].count)).toBe(0);

    // Ledger truth for the unpaid order: still unpaid and NOT eligible for service.
    const ecgDetail = await getDiagnosticReview(diagStaff, ecgOrder.orderCode);
    expect(ecgDetail.order.eligibility.isEligible).toBe(false);
    expect(ecgDetail.order.eligibility.canConfirm).toBe(false);
    expect(ecgDetail.order.eligibility.disabledReason ?? '').toContain('thanh toán');

    const webhook = await postWebhook({
      externalId: nextExternalId(),
      amount: qr.amount,
      code: qr.paymentCode,
      transactionDate: '2026-12-01 08:40:00',
      referenceCode: 'FT-E2E-BF04-25',
    });
    expect(webhook.status()).toBe(200);

    const settled = await getPaymentRow(qr.paymentId);
    expect(settled.status).toBe('PAID');
    expect(settled.paid_at_text).toBe('2026-12-01 08:40:00');
    expect(settled.external_reference).toBe('FT-E2E-BF04-25');

    const allocations = await getAllocations(qr.paymentId);
    expect(allocations).toHaveLength(2);
    for (const allocation of allocations) {
      expect(allocation.status).toBe('PAID');
    }
    const paidSum = allocations.reduce((sum, row) => sum + Number(row.allocated_amount), 0);
    expect(paidSum).toBe(qr.amount);

    // The ECG charge was never allocated and stays unpaid/ineligible after the sibling settlement.
    const ecgAfter = await getDiagnosticCharge(ecgOrder.orderId);
    expect(ecgAfter.status).toBe('ACTIVE');
    expect(await countPaidAllocations(ecgCharge.id)).toBe(0);
    const ecgDetailAfter = await getDiagnosticReview(diagStaff, ecgOrder.orderCode);
    expect(ecgDetailAfter.order.eligibility.canConfirm).toBe(false);
  });

  // -------------------------------------------------------------------------
  // Criterion 23 — cash payment records the collecting staff member + timestamp.
  // -------------------------------------------------------------------------
  test('cash-staff-recorded — cash payment is PAID and links the collecting staff user and timestamp', async () => {
    const visit = await createWalkInVisit('PAT-0002');
    const exam = await getExaminationCharge(visit.visitCode);

    const cash = await payCash(visit.visitCode, [exam.id], 'bf04-23-exam-cash');

    expect(cash.visitId).toBe(visit.visitId);
    expect(cash.visitCode).toBe(visit.visitCode);
    expect(cash.status).toBe('PAID');
    expect(cash.paymentMethod).toBe('CASH');
    expect(cash.isIdempotentReplay).toBe(false);
    expect(cash.amount).toBe(exam.unitPrice);
    expect(cash.collectedByStaffId).toBe(receptionStaffId);
    expect(cash.collectedByStaffName).toBeTruthy();
    expect(cash.idempotencyKey).toBe('bf04-23-exam-cash');
    expect(cash.paidAt).toBeTruthy();
    expect(cash.allocations).toHaveLength(1);
    expect(cash.allocations[0].visitChargeId).toBe(exam.id);
    expect(cash.allocations[0].status).toBe('PAID');
    expect(Number(cash.allocations[0].allocatedAmount)).toBe(exam.unitPrice);

    const row = await getPaymentRow(cash.paymentId);
    expect(row.status).toBe('PAID');
    expect(row.payment_method).toBe('CASH');
    expect(row.payment_scope).toBe('ALLOCATED');
    expect(row.paid_at_text).not.toBeNull();
    expect(row.collected_by_staff_id).toBe(String(receptionStaffId));
    expect(Number(row.amount)).toBe(exam.unitPrice);

    const allocation = await getAllocations(cash.paymentId);
    expect(allocation).toHaveLength(1);
    expect(allocation[0].status).toBe('PAID');
    expect(Number(allocation[0].allocated_amount)).toBe(exam.unitPrice);

    // The cash ledger event is audited with the acting reception user and the staff attribution.
    const audit = await pool.query<{ actor_user_id: string | null; change_data: Record<string, unknown> }>(
      `SELECT actor_user_id, change_data
         FROM audit_logs
        WHERE entity_type = 'PAYMENT' AND entity_id = $1 AND action = 'CASH_PAYMENT_COLLECTED'
        ORDER BY id DESC LIMIT 1`,
      [String(cash.paymentId)],
    );
    expect(audit.rowCount).toBe(1);
    expect(Number(audit.rows[0].actor_user_id)).toBe(reception.user.id);
    expect(Number(audit.rows[0].change_data.collectedByStaffId)).toBe(receptionStaffId);
  });

  // -------------------------------------------------------------------------
  // Criterion 24 — QR payment confirmed through the SePay webhook.
  // -------------------------------------------------------------------------
  test('qr-webhook-paid — QR request is PENDING, a wrong webhook key is 401, a matching transfer turns it PAID', async () => {
    const visit = await createWalkInVisit('PAT-0003');
    const exam = await getExaminationCharge(visit.visitCode);

    const qr = await createQr(visit.visitCode, [exam.id], 'bf04-24-qr');
    expect(qr.status).toBe('PENDING');
    expect(qr.paymentCode).toMatch(/^MF\d+$/);
    expect(qr.transferContent).toBe(qr.paymentCode);
    expect(qr.amount).toBe(exam.unitPrice);
    expect(qr.accountNumber).toBe(VIETQR_ACCOUNT.accountNumber);
    expect(qr.bankBin).toBe(VIETQR_ACCOUNT.bin);
    expect(qr.qrPayload).toContain(VIETQR_ACCOUNT.bin);
    expect(qr.allocations).toHaveLength(1);
    expect(qr.allocations[0].status).toBe('PENDING');

    // Before the webhook: PENDING in DB, nothing paid.
    const pending = await getPaymentRow(qr.paymentId);
    expect(pending.status).toBe('PENDING');
    expect(pending.paid_at_text).toBeNull();
    expect(await countPaidAllocations(exam.id)).toBe(0);

    const externalId = nextExternalId();

    // Wrong key -> 401, no ledger movement.
    const wrongKey = await postWebhook({
      externalId,
      amount: qr.amount,
      code: qr.paymentCode,
      apiKey: 'definitely-wrong-key',
    });
    expect(wrongKey.status()).toBe(401);
    expect((await getPaymentRow(qr.paymentId)).status).toBe('PENDING');

    const unanswered = await api.post('/api/v1/payments/sepay/webhook', {
      data: {
        id: externalId,
        gateway: 'MB',
        transactionDate: '2026-12-01 08:35:00',
        accountNumber: VIETQR_ACCOUNT.accountNumber,
        code: qr.paymentCode,
        content: qr.transferContent,
        transferType: 'in',
        transferAmount: qr.amount,
        referenceCode: 'FT-E2E-BF04-24',
      },
    });
    expect(unanswered.status()).toBe(401);

    // Correct key + matching amount -> PAID.
    const accepted = await postWebhook({
      externalId,
      amount: qr.amount,
      code: qr.paymentCode,
      transactionDate: '2026-12-01 08:35:00',
      referenceCode: 'FT-E2E-BF04-24',
    });
    expect(accepted.status()).toBe(200);
    const acceptedBody = (await accepted.json()) as { success?: boolean };
    expect(acceptedBody.success).toBe(true);

    const paid = await getPaymentRow(qr.paymentId);
    expect(paid.status).toBe('PAID');
    expect(paid.payment_method).toBe('VIETQR');
    expect(paid.paid_at_text).toBe('2026-12-01 08:35:00');
    expect(paid.external_reference).toBe('FT-E2E-BF04-24');
    expect(Number(paid.amount)).toBe(qr.amount);

    const allocations = await getAllocations(qr.paymentId);
    expect(allocations).toHaveLength(1);
    expect(allocations[0].status).toBe('PAID');
    expect(await countPaidAllocations(exam.id)).toBe(1);

    const events = await getGatewayEvents(qr.paymentId);
    expect(events).toHaveLength(1);
    expect(events[0].external_id).toBe(String(externalId));
    expect(events[0].outcome).toBe('PAID');

    const audit = await pool.query<{ change_data: Record<string, unknown> }>(
      `SELECT change_data
         FROM audit_logs
        WHERE entity_type = 'PAYMENT' AND entity_id = $1 AND action = 'PAYMENT_CONFIRMED'
        ORDER BY id DESC LIMIT 1`,
      [String(qr.paymentId)],
    );
    expect(audit.rowCount).toBe(1);
    expect(String(audit.rows[0].change_data.externalId)).toBe(String(externalId));
    expect(Number(audit.rows[0].change_data.receivedAmount)).toBe(qr.amount);

    // Same bank transaction replayed -> ignored, still exactly one gateway event.
    const replay = await postWebhook({
      externalId,
      amount: qr.amount,
      code: qr.paymentCode,
      transactionDate: '2026-12-01 08:35:00',
      referenceCode: 'FT-E2E-BF04-24',
    });
    expect(replay.status()).toBe(200);
    expect(await getGatewayEvents(qr.paymentId)).toHaveLength(1);
    expect((await getPaymentRow(qr.paymentId)).status).toBe('PAID');
  });

  // -------------------------------------------------------------------------
  // Criterion 26 — PENDING / EXPIRED / CANCELLED request states.
  // -------------------------------------------------------------------------
  test('request-states — PENDING then lazy EXPIRED, superseded CANCELLED, and a late transfer never confirms a closed attempt', async () => {
    const visit = await createWalkInVisit('PAT-0004');
    const exam = await getExaminationCharge(visit.visitCode);

    const first = await createQr(visit.visitCode, [exam.id], 'bf04-26-qr-1');
    expect(first.status).toBe('PENDING');
    expect((await getPaymentRow(first.paymentId)).status).toBe('PENDING');

    // A non-incoming transfer is ignored before any matching happens: state stays PENDING.
    // (There is no producer of FAILED in the product: PaymentStatuses.Failed is unused and no
    // payment HTTP endpoint sets it, so FAILED is documented as not implemented rather than tested.)
    const outgoing = await postWebhook({
      externalId: nextExternalId(),
      amount: first.amount,
      code: first.paymentCode,
      transferType: 'out',
    });
    expect(outgoing.status()).toBe(200);
    expect((await getPaymentRow(first.paymentId)).status).toBe('PENDING');
    expect(await getGatewayEvents(first.paymentId)).toHaveLength(0);

    // There is no expire/cancel endpoint: expiry is lazy when a new QR is issued for the same
    // charge after the 15-minute pending window (QrPaymentOptions.PendingExpiryMinutes).
    await setDemoClock(EXPIRY_CLOCK, api);

    const second = await createQr(visit.visitCode, [exam.id], 'bf04-26-qr-2');
    expect(second.issueKind).toBe('CREATED');
    expect(second.status).toBe('PENDING');
    expect(second.paymentId).not.toBe(first.paymentId);

    const expired = await getPaymentRow(first.paymentId);
    expect(expired.status).toBe('EXPIRED');
    const expiredAllocations = await getAllocations(first.paymentId);
    expect(expiredAllocations).toHaveLength(1);
    expect(expiredAllocations[0].status).toBe('EXPIRED');

    // A cash settlement of the same charge supersedes (cancels) the open QR attempt.
    const cash = await payCash(visit.visitCode, [exam.id], 'bf04-26-exam-cash');
    expect(cash.status).toBe('PAID');

    const cancelled = await getPaymentRow(second.paymentId);
    expect(cancelled.status).toBe('CANCELLED');
    const cancelledAllocations = await getAllocations(second.paymentId);
    expect(cancelledAllocations).toHaveLength(1);
    expect(cancelledAllocations[0].status).toBe('CANCELLED');

    // A transfer for the CANCELLED attempt must never confirm it (charge is already PAID in cash).
    const late = await postWebhook({
      externalId: nextExternalId(),
      amount: second.amount,
      code: second.paymentCode,
      transactionDate: '2026-12-01 09:20:00',
      referenceCode: 'FT-E2E-BF04-26-LATE',
    });
    expect(late.status()).toBe(200);

    const closed = await getPaymentRow(second.paymentId);
    expect(closed.status).not.toBe('PAID');
    expect(closed.payment_method).toBe('VIETQR');
    const closedAllocations = await getAllocations(second.paymentId);
    expect(closedAllocations.every((row) => row.status !== 'PAID')).toBe(true);

    // Only the cash settlement is PAID for this charge.
    expect(await countPaidAllocations(exam.id)).toBe(1);
  });

  // -------------------------------------------------------------------------
  // Criterion 27 — wrong amount is not silently accepted.
  // -------------------------------------------------------------------------
  test('wrong-amount-late — an overpaid transfer opens an OPEN exception and no allocation is PAID', async () => {
    const visit = await createWalkInVisit('PAT-0005');
    const exam = await getExaminationCharge(visit.visitCode);

    const qr = await createQr(visit.visitCode, [exam.id], 'bf04-27-qr');
    expect(qr.status).toBe('PENDING');

    const wrongAmount = qr.amount + 5_000;
    const response = await postWebhook({
      externalId: nextExternalId(),
      amount: wrongAmount,
      code: qr.paymentCode,
      transactionDate: '2026-12-01 09:25:00',
      referenceCode: 'FT-E2E-BF04-27',
    });
    expect(response.status()).toBe(200);

    const payment = await getPaymentRow(qr.paymentId);
    expect(payment.status).toBe('MISMATCH');
    expect(payment.paid_at_text).toBeNull();

    const allocations = await getAllocations(qr.paymentId);
    expect(allocations).toHaveLength(1);
    expect(allocations[0].status).toBe('RECONCILE');
    expect(await countPaidAllocations(exam.id)).toBe(0);

    const events = await getGatewayEvents(qr.paymentId);
    expect(events).toHaveLength(1);
    expect(events[0].outcome).toBe('OVERPAID');

    const exceptions = await getExceptions(visit.visitId);
    expect(exceptions).toHaveLength(1);
    expect(exceptions[0].category).toBe('GATEWAY_OVERPAID');
    expect(exceptions[0].status).toBe('OPEN');
    expect(Number(exceptions[0].amount)).toBe(wrongAmount);
    expect(Number(exceptions[0].payment_id)).toBe(qr.paymentId);
    expect(exceptions[0].visit_charge_id).toBe(String(exam.id));
    expect(Number(exceptions[0].hospital_id)).toBe(1);
  });

  // -------------------------------------------------------------------------
  // Criterion 27 (second half) — an UNDERPAID ("wrong", lower) transfer.
  //   A partial bank transfer marks the payment MISMATCH and its allocation RECONCILE (the charge
  //   stays unpaid) and records a PARTIAL gateway event, while opening a durable OPEN
  //   payment_exceptions row for Hospital Admin: category GATEWAY_UNDERPAID and amount equal to
  //   the shortfall (expected - received). A later top-up still arrives at the MISMATCH ->
  //   AlreadyClosed branch (the exception is resolved by an admin, not by another transfer).
  // -------------------------------------------------------------------------
  test('wrong-amount — an underpaid transfer opens a GATEWAY_UNDERPAID exception for the shortfall', async () => {
    const visit = await createWalkInVisit('PAT-0010');
    const exam = await getExaminationCharge(visit.visitCode);

    const qr = await createQr(visit.visitCode, [exam.id], 'bf04-27b-qr');
    expect(qr.status).toBe('PENDING');

    const shortAmount = qr.amount - 1_000;
    const partial = await postWebhook({
      externalId: nextExternalId(),
      amount: shortAmount,
      code: qr.paymentCode,
      transactionDate: '2026-12-01 09:26:00',
      referenceCode: 'FT-E2E-BF04-27B',
    });
    expect(partial.status()).toBe(200);

    const payment = await getPaymentRow(qr.paymentId);
    expect(payment.status).toBe('MISMATCH');
    const allocations = await getAllocations(qr.paymentId);
    expect(allocations).toHaveLength(1);
    expect(allocations[0].status).toBe('RECONCILE');
    expect(await countPaidAllocations(exam.id)).toBe(0);

    const events = await getGatewayEvents(qr.paymentId);
    expect(events).toHaveLength(1);
    expect(events[0].outcome).toBe('PARTIAL');

    // A later transfer does not resolve it: the payment is MISMATCH -> AlreadyClosed and the
    // exception stays OPEN for Hospital Admin to resolve.
    const topUp = await postWebhook({
      externalId: nextExternalId(),
      amount: qr.amount,
      code: qr.paymentCode,
      transactionDate: '2026-12-01 09:27:00',
      referenceCode: 'FT-E2E-BF04-27B-TOPUP',
    });
    expect(topUp.status()).toBe(200);
    expect((await getPaymentRow(qr.paymentId)).status).toBe('MISMATCH');
    expect(await countPaidAllocations(exam.id)).toBe(0);
    const eventsAfterTopUp = await getGatewayEvents(qr.paymentId);
    expect(eventsAfterTopUp).toHaveLength(2);
    expect(eventsAfterTopUp[1].outcome).toBe('ALREADY_CLOSED');

    // A durable OPEN exception for the shortfall, for Hospital Admin to resolve.
    const exceptions = await getExceptions(visit.visitId);
    expect(exceptions).toHaveLength(1);
    expect(exceptions[0].category).toBe('GATEWAY_UNDERPAID');
    expect(exceptions[0].status).toBe('OPEN');
    expect(Number(exceptions[0].amount)).toBe(1_000);
    expect(Number(exceptions[0].payment_id)).toBe(qr.paymentId);
    expect(exceptions[0].visit_charge_id).toBe(String(exam.id));
    expect(Number(exceptions[0].hospital_id)).toBe(1);
  });

  // -------------------------------------------------------------------------
  // Criterion 28 — no double settlement when cash was already collected.
  // -------------------------------------------------------------------------
  test('no-double-cash-qr — cash PAID then a matching QR transfer allocates nothing twice and opens an exception', async () => {
    const visit = await createWalkInVisit('PAT-0006');
    const exam = await getExaminationCharge(visit.visitCode);

    // QR first, so a real payment code exists to send the late webhook to.
    const qr = await createQr(visit.visitCode, [exam.id], 'bf04-28-qr');
    expect(qr.status).toBe('PENDING');

    // Cash settles the charge; the open QR attempt is cancelled as superseded.
    const cash = await payCash(visit.visitCode, [exam.id], 'bf04-28-exam-cash');
    expect(cash.status).toBe('PAID');
    expect(cash.amount).toBe(exam.unitPrice);
    expect((await getPaymentRow(qr.paymentId)).status).toBe('CANCELLED');

    // A bank transfer for the cancelled QR arrives late. Match by CONTENT only (code = null) to
    // also prove the MF<digits> content fallback.
    const late = await postWebhook({
      externalId: nextExternalId(),
      amount: qr.amount,
      code: null,
      content: `Thanh toan ${qr.transferContent} MEDFLOW`,
      transactionDate: '2026-12-01 09:30:00',
      referenceCode: 'FT-E2E-BF04-28',
    });
    expect(late.status()).toBe(200);

    const latePayment = await getPaymentRow(qr.paymentId);
    expect(latePayment.status).not.toBe('PAID');
    expect(latePayment.status).toBe('MISMATCH');

    const events = await getGatewayEvents(qr.paymentId);
    expect(events).toHaveLength(1);
    expect(events[0].outcome).toBe('DUPLICATE_RECONCILE');

    // Exactly one PAID allocation for the charge — the cash one.
    const paidCount = await pool.query<{ paid: string; total: string; paid_sum: string }>(
      `SELECT count(*) FILTER (WHERE upper(btrim(status)) = 'PAID')::text AS paid,
              count(*)::text AS total,
              coalesce(sum(allocated_amount) FILTER (WHERE upper(btrim(status)) = 'PAID'), 0)::text AS paid_sum
         FROM payment_allocations
        WHERE visit_charge_id = $1`,
      [exam.id],
    );
    expect(Number(paidCount.rows[0].paid)).toBe(1);
    expect(Number(paidCount.rows[0].total)).toBe(2);
    expect(Number(paidCount.rows[0].paid_sum)).toBe(exam.unitPrice);

    const qrAllocations = await getAllocations(qr.paymentId);
    expect(qrAllocations).toHaveLength(1);
    expect(qrAllocations[0].status).toBe('RECONCILE');

    const exceptions = await getExceptions(visit.visitId);
    expect(exceptions).toHaveLength(1);
    expect(exceptions[0].category).toBe('GATEWAY_LATE_DUPLICATE');
    expect(exceptions[0].status).toBe('OPEN');
    expect(Number(exceptions[0].payment_id)).toBe(qr.paymentId);
  });

  // -------------------------------------------------------------------------
  // Criterion 29 — hospital admin lists and resolves a financial exception.
  // -------------------------------------------------------------------------
  test('exception-resolve — hospital admin lists the OPEN exception and resolves it with refund evidence', async () => {
    const visit = await createWalkInVisit('PAT-0007');
    const exam = await getExaminationCharge(visit.visitCode);

    const qr = await createQr(visit.visitCode, [exam.id], 'bf04-29-qr');
    await postWebhook({
      externalId: nextExternalId(),
      amount: qr.amount + 5_000,
      code: qr.paymentCode,
      transactionDate: '2026-12-01 09:35:00',
      referenceCode: 'FT-E2E-BF04-29',
    });

    const created = await getExceptions(visit.visitId);
    expect(created).toHaveLength(1);
    const exceptionId = Number(created[0].id);

    const list = await api.get(
      `/api/v1/admin/payment-exceptions?status=OPEN&visitId=${visit.visitId}`,
      { headers: authHeader(hospitalAdmin) },
    );
    await expectOk(list, 'list payment exceptions');
    const listBody = (await list.json()) as {
      totalItems: number;
      items: Array<{ id: number; status: string; category: string; paymentId: number | null }>;
    };
    const listed = listBody.items.find((item) => item.id === exceptionId);
    expect(listed, 'the OPEN exception for this visit must be listed').toBeTruthy();
    expect(listed!.status).toBe('OPEN');
    expect(listed!.category).toBe('GATEWAY_OVERPAID');
    expect(listed!.paymentId).toBe(qr.paymentId);

    // Reception may not process exceptions (owner #876: resolve is Hospital Admin only).
    const forbidden = await api.get(
      `/api/v1/admin/payment-exceptions?status=OPEN&visitId=${visit.visitId}`,
      { headers: authHeader(reception) },
    );
    expect(forbidden.status()).toBe(403);

    const resolved = await api.post(
      `/api/v1/admin/payment-exceptions/${exceptionId}/resolve`,
      {
        headers: authHeader(hospitalAdmin),
        data: {
          method: 'NO_REFUND_REQUIRED',
          receiptCode: 'E2E-BF04-RCPT-29',
          note: 'Đối soát E2E: giao dịch vượt số tiền cần thu, không hoàn tiền.',
        },
      },
    );
    await expectOk(resolved, 'resolve payment exception');
    const resolvedBody = (await resolved.json()) as {
      id: number;
      status: string;
      resolvedAt: string | null;
      resolvedByUserId: number | null;
      resolutionMethod: string | null;
      refundReceiptCode: string | null;
      resolutionNote: string | null;
    };
    expect(resolvedBody.status).toBe('RESOLVED');
    expect(resolvedBody.resolvedAt).not.toBeNull();
    expect(resolvedBody.resolvedByUserId).toBe(hospitalAdmin.user.id);
    expect(resolvedBody.resolutionMethod).toBe('NO_REFUND_REQUIRED');
    expect(resolvedBody.refundReceiptCode).toBe('E2E-BF04-RCPT-29');

    const row = await pool.query<{
      status: string;
      resolved_at: string | null;
      resolved_by_user_id: string | null;
      resolution_method: string | null;
      refund_receipt_code: string | null;
      resolution_note: string | null;
    }>(
      `SELECT status, resolved_at::text, resolved_by_user_id, resolution_method,
              refund_receipt_code, resolution_note
         FROM payment_exceptions WHERE id = $1`,
      [exceptionId],
    );
    expect(row.rows[0].status).toBe('RESOLVED');
    expect(row.rows[0].resolved_at).not.toBeNull();
    expect(Number(row.rows[0].resolved_by_user_id)).toBe(hospitalAdmin.user.id);
    expect(row.rows[0].resolution_method).toBe('NO_REFUND_REQUIRED');
    expect(row.rows[0].refund_receipt_code).toBe('E2E-BF04-RCPT-29');
    expect(row.rows[0].resolution_note).toContain('không hoàn tiền');

    // Resolving twice is refused; the original row is unchanged.
    const second = await api.post(
      `/api/v1/admin/payment-exceptions/${exceptionId}/resolve`,
      {
        headers: authHeader(hospitalAdmin),
        data: {
          method: 'NO_REFUND_REQUIRED',
          receiptCode: 'E2E-BF04-RCPT-29-B',
          note: 'Thử xử lý lại.',
        },
      },
    );
    expect(second.status()).toBe(409);
  });

  // -------------------------------------------------------------------------
  // Criterion 30 — payment receipt derived from the PAID payment ledger.
  // -------------------------------------------------------------------------
  test('receipt — a PAID cash payment yields a receipt with payment, staff, visit and charge lines', async () => {
    const visit = await createWalkInVisit('PAT-0008');
    const exam = await getExaminationCharge(visit.visitCode);
    const cash = await payCash(visit.visitCode, [exam.id], 'bf04-30-exam-cash');
    expect(cash.status).toBe('PAID');

    const response = await api.get(
      `/api/v1/visits/${visit.visitCode}/payments/${cash.paymentCode}/receipt`,
      { headers: authHeader(reception) },
    );
    await expectOk(response, 'get payment receipt');
    const receipt = (await response.json()) as PaymentReceipt;

    expect(receipt.paymentId).toBe(cash.paymentId);
    expect(receipt.receiptNumber).toBe(cash.paymentCode);
    expect(receipt.receiptKind).toBe('CASH_RECEIPT');
    expect(receipt.issuedAt).not.toBeNull();
    expect(receipt.currency).toBe('VND');
    expect(receipt.visitCode).toBe(visit.visitCode);
    expect(receipt.patientCode).toBe('PAT-0008');
    expect(receipt.patientName).toBeTruthy();
    expect(receipt.totalAmount).toBe(exam.unitPrice);
    expect(receipt.paymentMethod).toBe('CASH');
    expect(receipt.paymentMethodLabel).toBe('Tiền mặt');
    expect(receipt.collectedByStaffName).toBe(cash.collectedByStaffName);
    expect(receipt.lines).toHaveLength(1);
    expect(receipt.lines[0].visitChargeId).toBe(exam.id);
    expect(receipt.lines[0].chargeType).toBe('EXAMINATION');
    expect(Number(receipt.lines[0].amount)).toBe(exam.unitPrice);
    expect(receipt.hospitalId).toBe(1);

    const audited = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM audit_logs
        WHERE entity_type = 'PAYMENT' AND entity_id = $1 AND action = 'PAYMENT_RECEIPT_VIEWED'`,
      [String(cash.paymentId)],
    );
    expect(Number(audited.rows[0].count)).toBeGreaterThanOrEqual(1);

    // Print is a second audited action and returns the same receipt projection.
    const printed = await api.post(
      `/api/v1/visits/${visit.visitCode}/payments/${cash.paymentCode}/receipt/print`,
      { headers: authHeader(reception), data: {} },
    );
    await expectOk(printed, 'print payment receipt');
    const printedBody = (await printed.json()) as PaymentReceipt;
    expect(printedBody.receiptNumber).toBe(cash.paymentCode);
    expect(printedBody.totalAmount).toBe(exam.unitPrice);

    const printAudit = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM audit_logs
        WHERE entity_type = 'PAYMENT' AND entity_id = $1 AND action = 'PAYMENT_RECEIPT_PRINTED'`,
      [String(cash.paymentId)],
    );
    expect(Number(printAudit.rows[0].count)).toBeGreaterThanOrEqual(1);

    // A receipt only exists for PAID payments.
    const pendingVisit = await createWalkInVisit('PAT-0009');
    const pendingExam = await getExaminationCharge(pendingVisit.visitCode);
    const pendingQr = await createQr(pendingVisit.visitCode, [pendingExam.id], 'bf04-30-pending');
    const pendingReceipt = await api.get(
      `/api/v1/visits/${pendingVisit.visitCode}/payments/${pendingQr.paymentCode}/receipt`,
      { headers: authHeader(reception) },
    );
    expect(pendingReceipt.status()).toBe(409);
    const pendingBody = (await pendingReceipt.json()) as { detail?: string };
    expect(pendingBody.detail).toBe('Chỉ có thể xem/in biên nhận cho giao dịch đã thanh toán.');
  });

  // -------------------------------------------------------------------------
  // Helpers bound to this describe's fixtures.
  // -------------------------------------------------------------------------
  function nextExternalId(): number {
    webhookExternalId += 1;
    return webhookExternalId;
  }

  async function login(email: string): Promise<Session> {
    const response = await api.post('/api/v1/auth/login', {
      data: { email, password: DEMO_PASSWORD },
    });
    if (!response.ok()) {
      throw new Error(`Login ${email} failed (${response.status()}): ${await response.text()}`);
    }
    const body = (await response.json()) as LoginResponse;
    return { accessToken: body.accessToken, user: body.user };
  }

  async function createWalkInVisit(patientCode: string): Promise<WalkInVisit> {
    const response = await api.post('/api/v1/reception/visits/walk-in', {
      headers: authHeader(reception),
      data: {
        PatientCode: patientCode,
        DepartmentId: E2E_DEPARTMENT_ID,
        ServiceId: E2E_SERVICE_ID,
        ReasonForVisit: 'E2E BF-04 kiểm thử thanh toán',
        Priority: 'NORMAL',
        PaymentMethod: 'CASHIER',
        IsIdentityVerified: true,
        DoctorId: E2E_DOCTOR_ID,
        ExaminationRoomId: E2E_ROOM_ID,
      },
    });
    await expectOk(response, 'create walk-in visit');
    const visit = (await response.json()) as WalkInVisit;
    visitsThisTest.push(visit.visitId);
    return visit;
  }

  async function getExaminationCharge(visitCode: string): Promise<VisitChargeRow> {
    const result = await pool.query<{ id: string; status: string; unit_price: string }>(
      `SELECT vc.id, vc.status, vc.unit_price
         FROM visit_charges vc
         JOIN visits v ON v.id = vc.visit_id
        WHERE v.visit_code = $1 AND vc.charge_type = 'EXAMINATION'
        ORDER BY vc.id LIMIT 1`,
      [visitCode],
    );
    if (result.rowCount !== 1) {
      throw new Error(`Expected exactly one examination charge for ${visitCode}.`);
    }
    return {
      id: Number(result.rows[0].id),
      status: result.rows[0].status,
      unitPrice: Number(result.rows[0].unit_price),
    };
  }

  async function getDiagnosticCharge(orderId: number): Promise<VisitChargeRow> {
    const result = await pool.query<{ id: string; status: string; unit_price: string }>(
      `SELECT id, status, unit_price
         FROM visit_charges
        WHERE diagnostic_order_id = $1
        ORDER BY id LIMIT 1`,
      [orderId],
    );
    if (result.rowCount !== 1) {
      throw new Error(`Expected one diagnostic charge for order #${orderId}.`);
    }
    return {
      id: Number(result.rows[0].id),
      status: result.rows[0].status,
      unitPrice: Number(result.rows[0].unit_price),
    };
  }

  async function payCash(
    visitCode: string,
    chargeIds: number[],
    idempotencyKey: string,
  ): Promise<CashPaymentResponse> {
    const response = await api.post(`/api/v1/visits/${visitCode}/payments/cash`, {
      headers: authHeader(reception),
      data: { visitChargeIds: chargeIds, idempotencyKey },
    });
    await expectOk(response, 'collect cash payment');
    return (await response.json()) as CashPaymentResponse;
  }

  async function createQr(
    visitCode: string,
    chargeIds: number[],
    idempotencyKey?: string,
  ): Promise<QrPaymentResponse> {
    const response = await api.post(`/api/v1/visits/${visitCode}/payments/qr`, {
      headers: authHeader(reception),
      data: {
        visitChargeIds: chargeIds,
        ...(idempotencyKey ? { idempotencyKey } : {}),
      },
    });
    await expectOk(response, 'create QR payment');
    const status = response.status();
    expect([200, 201]).toContain(status);
    return (await response.json()) as QrPaymentResponse;
  }

  async function postWebhook(input: {
    externalId: number;
    amount: number;
    code?: string | null;
    content?: string | null;
    transferType?: string;
    apiKey?: string;
    transactionDate?: string;
    referenceCode?: string;
  }): Promise<APIResponse> {
    return api.post('/api/v1/payments/sepay/webhook', {
      headers: { Authorization: `Apikey ${input.apiKey ?? SEPAY_KEY}` },
      data: {
        id: input.externalId,
        gateway: 'MB',
        transactionDate: input.transactionDate ?? '2026-12-01 08:35:00',
        accountNumber: VIETQR_ACCOUNT.accountNumber,
        code: input.code ?? null,
        content: input.content ?? null,
        transferType: input.transferType ?? 'in',
        transferAmount: input.amount,
        referenceCode: input.referenceCode ?? `FT-E2E-${input.externalId}`,
      },
    });
  }

  async function startClinicalSession(visitCode: string): Promise<void> {
    await expectOk(
      await api.post(`/api/v1/doctor/consultation/${visitCode}/open`, {
        headers: authHeader(doctor),
        data: {},
      }),
      'open consultation',
    );
    await expectOk(
      await api.post(`/api/v1/doctor/consultation/${visitCode}/clinical-examination`, {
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
      await api.post(`/api/v1/doctor/consultation/${visitCode}/diagnosis`, {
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
    visitCode: string,
    items: Array<{ serviceId: number; requiredForConclusion: boolean; patientAccepted?: boolean }>,
  ): Promise<DiagnosticOrderRead[]> {
    const response = await api.post(
      `/api/v1/doctor/consultation/${visitCode}/diagnostic-orders`,
      {
        headers: authHeader(doctor),
        data: {
          items: items.map((item) => ({
            serviceId: item.serviceId,
            requiredForConclusion: item.requiredForConclusion,
            patientAccepted: item.patientAccepted,
            instruction: 'E2E BF-04 chỉ định kiểm thử thanh toán',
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

  async function getDiagnosticReview(
    staff: Session,
    orderCode: string,
  ): Promise<{
    order: { eligibility: { isEligible: boolean; canConfirm: boolean; disabledReason: string | null } };
  }> {
    const response = await api.get(`/api/v1/diagnostic-orders/${orderCode}/review`, {
      headers: authHeader(staff),
    });
    await expectOk(response, `review detail ${orderCode}`);
    return (await response.json()) as {
      order: { eligibility: { isEligible: boolean; canConfirm: boolean; disabledReason: string | null } };
    };
  }

  async function getPaymentRow(paymentId: number): Promise<PaymentRow> {
    const result = await pool.query<PaymentRow>(
      `SELECT id, payment_code, status, amount,
              to_char(paid_at, 'YYYY-MM-DD HH24:MI:SS') AS paid_at_text,
              external_reference, payment_method, collected_by_staff_id,
              payment_scope, visit_charge_id
         FROM payments WHERE id = $1`,
      [paymentId],
    );
    if (result.rowCount !== 1) {
      throw new Error(`Payment #${paymentId} not found.`);
    }
    return result.rows[0];
  }

  async function getAllocations(paymentId: number): Promise<AllocationRow[]> {
    const result = await pool.query<AllocationRow>(
      `SELECT visit_charge_id, allocated_amount, status
         FROM payment_allocations
        WHERE payment_id = $1
        ORDER BY visit_charge_id`,
      [paymentId],
    );
    return result.rows;
  }

  async function getGatewayEvents(
    paymentId: number,
  ): Promise<Array<{ external_id: string; outcome: string; transfer_amount: string }>> {
    const result = await pool.query<{
      external_id: string;
      outcome: string;
      transfer_amount: string;
    }>(
      `SELECT external_id, outcome, transfer_amount
         FROM payment_gateway_events
        WHERE payment_id = $1
        ORDER BY id`,
      [paymentId],
    );
    return result.rows;
  }

  async function getExceptions(visitId: number): Promise<ExceptionRow[]> {
    const result = await pool.query<ExceptionRow>(
      `SELECT id, exception_code, hospital_id, category, status, amount,
              payment_id, visit_charge_id
         FROM payment_exceptions
        WHERE visit_id = $1
        ORDER BY id`,
      [visitId],
    );
    return result.rows;
  }

  async function countPaidAllocations(chargeId: number): Promise<number> {
    const result = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count
         FROM payment_allocations
        WHERE visit_charge_id = $1 AND upper(btrim(status)) = 'PAID'`,
      [chargeId],
    );
    return Number(result.rows[0]?.count ?? '0');
  }
});

function authHeader(session: Session) {
  return { Authorization: `Bearer ${session.accessToken}` };
}

async function expectOk(response: APIResponse, label: string) {
  if (!response.ok()) {
    throw new Error(`${label} failed (${response.status()}): ${await response.text()}`);
  }
}

/**
 * Deletes only the visit graph created by this spec, in FK order (same shape as BF-02).
 * Audit logs are append-only evidence and are intentionally retained.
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
      ['DELETE FROM payments WHERE visit_id = $1', [visitId]], // payment_allocations cascade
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

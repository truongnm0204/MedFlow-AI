import { expect, test, type APIRequestContext, type APIResponse, type Page } from '@playwright/test';
import { request as playwrightRequest } from '@playwright/test';
import type { Pool } from 'pg';

import { setDemoClock } from '../fixtures/clock';
import { closeE2EPool, createE2EPool, markFeePaid } from '../fixtures/db';

/**
 * Đợt B — pharmacy dispense workbench (B-pharmacy).
 *
 * Covers the server contracts added by the pharmacy dispense workbench merge (migrations 052-057):
 *   G1 unpaid medicine blocks prepare (MEDICINE_PAYMENT_REQUIRED, no reservation/dispense row)
 *   G2 paid-prepare FEFO auto-allocation → GPP/scan gates → DISPENSED + stock/audit/queue tab
 *   G3 UNPRICED medicine blocks payment/prepare (only-unpriced and mixed prescriptions)
 *   G4 no partial dispensing: per-line shortage is refused; hand-over is all-or-nothing
 *   G5 dispense-queue counts.all/byTab/byPayment match DB-derived counts
 *   G6 workbench stepper locks carry the server disabled-reason; scan unlocks step 3
 *
 * Payments use the real cash endpoint (pharmacy counter). The prescription is seeded through the
 * real API chain (walk-in → exam fee → call-next → open → clinical → diagnosis → issue → complete)
 * copied from BF03-pharmacy/DEMO-06. The DB is reset per scenario, so this spec only cleans its pool.
 */

const API_URL = (process.env.E2E_API_URL ?? 'http://localhost:5168').replace(/\/+$/, '');
const DEMO_PASSWORD = 'Demo@12345';
const CLOCK = '2026-12-01T08:30';
const QUEUE_DATE = '2026-12-01';

const RECEPTION_EMAIL = 'reception01@medflow.test';
const DOCTOR_EMAIL = 'doctor01@medflow.test';
const PHARMACY_EMAIL = 'pharmacy_staff01@medflow.test';

const E2E_PATIENT_CODE = 'PAT-0001';
const E2E_DEPARTMENT_ID = '2';
const E2E_SERVICE_ID = '1';
const E2E_DOCTOR_ID = '1';
const E2E_ROOM_ID = '1';
const E2E_QUEUE_SERVICE_POINT_ID = 1;

// Seeded medicines (migration 003) with effective 15.000đ prices (migration 047).
const UNPRICED_MEDICINE_CODE = 'B-PH-UNPRICED';

interface LoginResponse {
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

interface Session {
  accessToken: string;
  refreshToken: string;
  user: LoginResponse['user'];
}

interface SeededCase {
  visitId: number;
  visitCode: string;
  prescriptionId: number;
  prescriptionCode: string;
  items: Array<{ prescriptionItemId: number; medicineId: number; medicineCode: string; quantity: number }>;
}

interface PaymentInfo {
  status: string;
  total: number;
  paid: number;
  unpaid: number;
  hasUnpricedCharges?: boolean;
  chargeCount?: number;
  paidChargeCount?: number;
}

interface ContextStep {
  code: string;
  label: string;
  state: string;
  canEnter: boolean;
  canProceed: boolean;
  disabledReason: string | null;
  disabledReasonCode: string | null;
}

interface DispenseContext {
  prescriptionId: number;
  prescriptionCode: string;
  visitId: number;
  visitCode: string;
  status: string;
  payment: PaymentInfo;
  reservation: {
    active: boolean;
    isPaidHold: boolean;
    expiresAt: string | null;
    remainingSeconds: number | null;
    holdMinutes: number;
  };
  stock: { sufficient: boolean; shortages: Array<Record<string, unknown>> };
  items: Array<{
    prescriptionItemId: number;
    medicineId: number;
    medicineName: string;
    prescribedQuantity: number;
    preparedQuantity: number | null;
    selectedBatchId: number | null;
    selectedBatchCode: string | null;
    suggestedAllocations: Array<{ medicineBatchId: number; batchCode: string; quantity: number }>;
    availableBatches: Array<{
      medicineBatchId: number;
      batchCode: string;
      expiryDate: string | null;
      availableStock: number;
      isFefoRecommended: boolean;
      isSelectable: boolean;
    }>;
  }>;
  steps: ContextStep[];
  flags: { canCollectPayment: boolean; canPrepare: boolean; canDispense: boolean };
  blockedReasonCode: string | null;
  blockedReasonMessage: string | null;
}

interface PrepareResponse {
  prescriptionId: number;
  prescriptionCode: string;
  dispenseId: number;
  status: string;
  preparedItemCount: number;
  reservationExpiresAt: string | null;
  reservationHoldMinutes: number;
  allocations: Array<{
    prescriptionItemId: number;
    medicineBatchId: number;
    batchCode: string;
    pickedQuantity: number;
    expiryDate: string;
    isFefoOverride: boolean;
  }> | null;
}

interface QueueResponse {
  items: Array<{
    prescriptionId: number;
    prescriptionCode: string;
    status: string;
    tab: string;
    payment: PaymentInfo;
    steps: Array<{ code: string; state: string; canProceed: boolean }>;
  }>;
  totalCount: number;
  counts: {
    all: number;
    byTab: Record<string, number>;
    byPayment: Record<string, number>;
  };
  page: number;
  pageSize: number;
}

interface QueueRowSnapshot {
  id: number;
  raw_status: string;
  item_count: number;
  charge_count: number;
  unpriced_count: number;
  charge_total: string;
  paid_total: string;
  latest_dispense_status: string | null;
  dispensed_today: boolean;
}

test.describe.configure({ mode: 'serial', timeout: 300_000 });

test.describe('B-pharmacy — dispense workbench contracts', () => {
  let pool: Pool;
  let api: APIRequestContext;
  let reception: Session;
  let doctor: Session;
  let pharmacy: Session;

  let unpaid: SeededCase; // G1 + G6 (unpaid lock)
  let paidFlow: SeededCase; // G2 (dispensed)
  let unpricedOnly: SeededCase; // G3a
  let mixedUnpriced: SeededCase; // G3b
  let multiLine: SeededCase; // G4
  let paidOnly: SeededCase; // G5 paid/CHO_SOAN + G6 step-2 lock
  let readyFlow: SeededCase; // G6 scan unlock + GPP lock

  test.beforeAll(async () => {
    pool = createE2EPool();
    api = await playwrightRequest.newContext({ baseURL: API_URL });

    await setDemoClock(CLOCK);
    reception = await login(RECEPTION_EMAIL);
    doctor = await login(DOCTOR_EMAIL);
    pharmacy = await login(PHARMACY_EMAIL);

    await seedUnpricedMedicine();

    unpaid = await seedIssuedPrescription('g1-unpaid', [{ code: 'MED-001', quantity: 10 }]);
    paidFlow = await seedIssuedPrescription('g2-paid-flow', [{ code: 'MED-003', quantity: 10 }]);
    unpricedOnly = await seedIssuedPrescription('g3a-unpriced', [
      { code: UNPRICED_MEDICINE_CODE, quantity: 5 },
    ]);
    mixedUnpriced = await seedIssuedPrescription('g3b-mixed', [
      { code: 'MED-009', quantity: 5 },
      { code: UNPRICED_MEDICINE_CODE, quantity: 5 },
    ]);
    multiLine = await seedIssuedPrescription('g4-multi-line', [
      { code: 'MED-004', quantity: 5 },
      { code: 'MED-005', quantity: 20 },
    ]);
    paidOnly = await seedIssuedPrescription('g5-paid-only', [{ code: 'MED-006', quantity: 5 }]);
    readyFlow = await seedIssuedPrescription('g6-ready', [{ code: 'MED-008', quantity: 5 }]);
  });

  test.afterAll(async () => {
    await api?.dispose();
    await closeE2EPool(pool);
  });

  // -------------------------------------------------------------------------
  // G1 — unpaid medicine blocks prepare
  // -------------------------------------------------------------------------
  test('G1 unpaid medicine: context blocks with PAYMENT_REQUIRED and prepare is rejected', async () => {
    const rx = unpaid;
    const stockBefore = await batchStock('MED-001');

    const contextResponse = await getContext(rx.prescriptionCode);
    expect(contextResponse.status(), await safeText(contextResponse)).toBe(200);
    const context = (await contextResponse.json()) as DispenseContext;
    expect(context.status).toBe('PENDING');
    expect(context.payment.status).toBe('UNPAID');
    expect(context.payment.unpaid).toBeGreaterThan(0);
    expect(context.blockedReasonCode).toBe('PAYMENT_REQUIRED');
    expect(context.blockedReasonMessage).toContain('Chưa thanh toán đủ tiền thuốc');
    expect(context.flags.canPrepare).toBe(false);
    expect(context.flags.canDispense).toBe(false);

    const review = step(context, 'review-payment');
    expect(review.canProceed).toBe(false);
    expect(review.disabledReasonCode).toBe('PAYMENT_REQUIRED');
    const prepareStep = step(context, 'prepare-fefo');
    expect(prepareStep.canEnter).toBe(false);
    expect(prepareStep.disabledReasonCode).toBe('PAYMENT_REQUIRED');
    expect(prepareStep.disabledReason).toBe('Phải thu đủ tiền thuốc trước khi soạn.');

    const prepare = await postPrepare(rx);
    expect(prepare.status(), await safeText(prepare)).toBe(409);
    const failure = await failureBody(prepare);
    expect(failure.code).toBe('MEDICINE_PAYMENT_REQUIRED');
    expect(failure.detail).toContain('[MEDICINE_PAYMENT_REQUIRED]');

    expect(await prescriptionStatus(rx.prescriptionId)).toBe('ISSUED');
    expect(await countDispenses(rx.prescriptionId)).toBe(0);
    expect(await countReservations(rx.prescriptionId)).toBe(0);
    expect(await batchStock(rx.items[0].medicineCode)).toBe(stockBefore);

    // Unpaid medicine cannot be handed over either (status/scan gate follows the payment gate).
    const dispense = await confirmDispense(rx, {
      idempotencyKey: `b-pharmacy-g1-${Date.now()}`,
      scannedCode: rx.prescriptionCode,
      checksConfirmed: true,
    });
    expect(dispense.status(), await safeText(dispense)).toBe(409);
    const dispenseFailure = await failureBody(dispense);
    expect(dispenseFailure.code).toBe('PRESCRIPTION_NOT_PREPARED');
    expect(await prescriptionStatus(rx.prescriptionId)).toBe('ISSUED');
  });

  // -------------------------------------------------------------------------
  // G2 — paid → prepare (FEFO) → GPP/scan gates → dispensed
  // -------------------------------------------------------------------------
  test('G2 happy flow: cash pays medicine, FEFO prepare, GPP+scan gates, dispense moves stock and queue tab', async () => {
    const rx = paidFlow;
    const batch = await batchRowForMedicine('MED-003');
    expect(batch).not.toBeNull();
    const stockBefore = batch!.quantity_on_hand;

    const charges = await medicineCharges(rx.prescriptionId);
    expect(charges).toHaveLength(1);
    expect(charges[0].unit_price).toBe(15000 * 10);

    const pay = await api.post(`/api/v1/visits/${rx.visitCode}/payments/cash`, {
      headers: authHeader(pharmacy),
      data: {
        visitChargeIds: charges.map((charge) => charge.id),
        idempotencyKey: `b-pharmacy-g2-pay-${Date.now()}`,
      },
    });
    expect(pay.status(), await safeText(pay)).toBe(201);
    const paid = (await pay.json()) as { status: string; amount: number; paymentMethod: string };
    expect(paid.status).toBe('PAID');
    expect(paid.amount).toBe(15000 * 10);

    const paidContext = (await (await getContext(rx.prescriptionCode)).json()) as DispenseContext;
    expect(paidContext.payment.status).toBe('PAID');
    expect(paidContext.blockedReasonCode).toBe('NOT_PREPARED');
    expect(paidContext.blockedReasonMessage).toContain('chưa được soạn đủ');
    expect(paidContext.flags.canPrepare).toBe(true);
    expect(step(paidContext, 'review-payment').state).toBe('COMPLETED');
    expect(step(paidContext, 'prepare-fefo').canProceed).toBe(false);
    expect(step(paidContext, 'prepare-fefo').disabledReasonCode).toBe('NOT_PREPARED');

    const prepareResponse = await postPrepare(rx);
    expect(prepareResponse.status(), await safeText(prepareResponse)).toBe(200);
    const prepared = (await prepareResponse.json()) as PrepareResponse;
    expect(prepared.status).toBe('READY');
    expect(prepared.preparedItemCount).toBe(1);
    expect(prepared.reservationHoldMinutes).toBe(60);
    expect(prepared.allocations).not.toBeNull();
    expect(prepared.allocations).toHaveLength(1);
    const allocation = prepared.allocations![0];
    expect(allocation.medicineBatchId).toBe(batch!.id);
    expect(allocation.isFefoOverride).toBe(false);
    expect(allocation.pickedQuantity).toBe(10);

    const preparedContext = (await (await getContext(rx.prescriptionCode)).json()) as DispenseContext;
    expect(preparedContext.status).toBe('READY');
    expect(preparedContext.reservation.active).toBe(true);
    expect(preparedContext.items[0].preparedQuantity).toBe(10);
    expect(preparedContext.items[0].selectedBatchId).toBe(batch!.id);
    expect(preparedContext.items[0].selectedBatchCode).toBe(batch!.batch_number);
    const fefoCandidate = preparedContext.items[0].availableBatches[0];
    expect(fefoCandidate.isFefoRecommended).toBe(true);
    expect(fefoCandidate.medicineBatchId).toBe(batch!.id);
    expect(step(preparedContext, 'review-payment').state).toBe('COMPLETED');
    expect(step(preparedContext, 'prepare-fefo').state).toBe('COMPLETED');
    expect(step(preparedContext, 'verify-counsel').canProceed).toBe(true);
    expect(preparedContext.flags.canDispense).toBe(true);

    // Confirm without the GPP checklist is refused before anything else.
    const noGpp = await confirmDispense(rx, {
      idempotencyKey: `b-pharmacy-g2-nogpp-${Date.now()}`,
      scannedCode: rx.prescriptionCode,
      checksConfirmed: false,
    });
    expect(noGpp.status(), await safeText(noGpp)).toBe(400);
    const noGppFailure = await failureBody(noGpp);
    expect(noGppFailure.code).toBe('GPP_CHECKS_REQUIRED');
    expect(noGppFailure.detail).toContain(
      'Còn mục kiểm tra bắt buộc của Dược sĩ (GPP) chưa được xác nhận.',
    );
    expect(await prescriptionStatus(rx.prescriptionId)).toBe('READY');
    expect(await batchStockById(batch!.id)).toBe(stockBefore);
    expect(await countDispensedItems(rx.prescriptionId)).toBe(0);

    // Wrong scan is refused.
    const wrongScan = await confirmDispense(rx, {
      idempotencyKey: `b-pharmacy-g2-wrongscan-${Date.now()}`,
      scannedCode: 'RX-000000-9999',
      checksConfirmed: true,
    });
    expect(wrongScan.status(), await safeText(wrongScan)).toBe(400);
    const wrongScanFailure = await failureBody(wrongScan);
    expect(wrongScanFailure.code).toBe('SCAN_CODE_MISMATCH');
    expect(wrongScanFailure.detail).toContain('Mã quét không khớp với đơn thuốc đang mở.');
    expect(await prescriptionStatus(rx.prescriptionId)).toBe('READY');

    // Correct scan + GPP checks dispenses the full order.
    const dispensed = await confirmDispense(rx, {
      idempotencyKey: `b-pharmacy-g2-ok-${Date.now()}`,
      scannedCode: rx.prescriptionCode,
      checksConfirmed: true,
    });
    expect(dispensed.status(), await safeText(dispensed)).toBe(200);
    const receipt = (await dispensed.json()) as {
      dispenseCode: string;
      rxCode: string;
      dispenseStatus: string;
    };
    expect(receipt.rxCode).toBe(rx.prescriptionCode);
    expect(receipt.dispenseCode).toMatch(/^DISP-\d{4}-\d{4}-\d{4}$/);

    expect(await prescriptionStatus(rx.prescriptionId)).toBe('DISPENSED');
    expect(await batchStockById(batch!.id)).toBe(stockBefore - 10);

    const dispenseRows = await pool.query<{
      id: string;
      status: string;
      dispensed_by_staff_id: string | null;
      dispensed_at: string | null;
    }>(
      `SELECT id, status, dispensed_by_staff_id, dispensed_at
         FROM medication_dispenses WHERE prescription_id = $1`,
      [rx.prescriptionId],
    );
    expect(dispenseRows.rowCount).toBe(1);
    expect(dispenseRows.rows[0].status).toBe('DISPENSED');
    expect(dispenseRows.rows[0].dispensed_by_staff_id).not.toBeNull();
    expect(dispenseRows.rows[0].dispensed_at).not.toBeNull();

    const dispenseItems = await pool.query<{
      medicine_batch_id: string;
      planned_quantity: string;
      dispensed_quantity: string;
    }>(
      `SELECT medicine_batch_id, planned_quantity, dispensed_quantity
         FROM dispense_items WHERE dispense_id = $1`,
      [dispenseRows.rows[0].id],
    );
    expect(dispenseItems.rowCount).toBe(1);
    expect(Number(dispenseItems.rows[0].medicine_batch_id)).toBe(batch!.id);
    expect(Number(dispenseItems.rows[0].planned_quantity)).toBe(10);
    expect(Number(dispenseItems.rows[0].dispensed_quantity)).toBe(10);

    const stockTx = await pool.query<{ quantity_delta: string; transaction_type: string }>(
      `SELECT quantity_delta, transaction_type
         FROM stock_transactions
        WHERE dispense_item_id IN (SELECT id FROM dispense_items WHERE dispense_id = $1)
        ORDER BY id DESC LIMIT 1`,
      [dispenseRows.rows[0].id],
    );
    expect(stockTx.rowCount).toBe(1);
    expect(stockTx.rows[0].transaction_type).toBe('DISPENSE');
    expect(Number(stockTx.rows[0].quantity_delta)).toBe(-10);

    const result = await api.get(
      `/api/v1/pharmacy/prescriptions/${rx.prescriptionCode}/dispense-result`,
      { headers: authHeader(pharmacy) },
    );
    expect(result.status(), await safeText(result)).toBe(200);
    const resultBody = (await result.json()) as { dispenseCode: string };
    expect(resultBody.dispenseCode).toBe(receipt.dispenseCode);

    const afterContext = (await (await getContext(rx.prescriptionCode)).json()) as DispenseContext;
    expect(afterContext.status).toBe('DISPENSED');
    expect(afterContext.blockedReasonCode).toBe('ALREADY_DISPENSED');
    expect(afterContext.flags.canDispense).toBe(false);
    expect(afterContext.reservation.active).toBe(false);

    const dispensedQueue = await getQueue({ tab: 'DA_PHAT', date: QUEUE_DATE });
    expect(dispensedQueue.status(), await safeText(dispensedQueue)).toBe(200);
    const dispensedBody = (await dispensedQueue.json()) as QueueResponse;
    const dispensedItem = dispensedBody.items.find(
      (item) => item.prescriptionCode === rx.prescriptionCode,
    );
    expect(dispensedItem, 'dispensed order must be listed in the DA_PHAT tab').toBeTruthy();
    expect(dispensedItem!.status).toBe('DISPENSED');
    expect(dispensedItem!.tab).toBe('DA_PHAT');
  });

  // -------------------------------------------------------------------------
  // G3 — UNPRICED medicine blocks payment and dispensing
  // -------------------------------------------------------------------------
  test('G3a only-unpriced medicine: context/collect/prepare all refuse with UNPRICED reason', async () => {
    const rx = unpricedOnly;

    const contextResponse = await getContext(rx.prescriptionCode);
    expect(contextResponse.status(), await safeText(contextResponse)).toBe(200);
    const context = (await contextResponse.json()) as DispenseContext;
    expect(context.payment.status).toBe('UNPRICED');
    expect(context.blockedReasonCode).toBe('UNPRICED_MEDICINE');
    expect(context.blockedReasonMessage).toContain('thiếu giá');
    expect(context.flags.canCollectPayment).toBe(false);
    expect(context.flags.canPrepare).toBe(false);
    expect(step(context, 'review-payment').disabledReasonCode).toBe('UNPRICED_MEDICINE');
    expect(step(context, 'confirm-dispense').disabledReasonCode).toBe('UNPRICED_MEDICINE');

    const charges = await medicineCharges(rx.prescriptionId);
    expect(charges).toHaveLength(0);

    const emptyPay = await api.post(`/api/v1/visits/${rx.visitCode}/payments/cash`, {
      headers: authHeader(pharmacy),
      data: { visitChargeIds: [], idempotencyKey: `b-pharmacy-g3a-${Date.now()}` },
    });
    expect(emptyPay.status(), await safeText(emptyPay)).toBe(400);
    const emptyFailure = await failureBody(emptyPay);
    expect(emptyFailure.detail).toContain('Mã khoản phí cần thanh toán không hợp lệ.');

    const prepare = await postPrepare(rx);
    expect(prepare.status(), await safeText(prepare)).toBe(409);
    const failure = await failureBody(prepare);
    expect(failure.code).toBe('MEDICINE_UNPRICED');
    expect(failure.detail).toContain('Đơn thuốc chưa có khoản phí thuốc (thiếu giá).');

    expect(await prescriptionStatus(rx.prescriptionId)).toBe('ISSUED');
    expect(await countDispenses(rx.prescriptionId)).toBe(0);
    expect(await countReservations(rx.prescriptionId)).toBe(0);
  });

  test('G3b mixed priced+unpriced: paying the priced line must not bypass the UNPRICED line', async () => {
    const rx = mixedUnpriced;
    const context = (await (await getContext(rx.prescriptionCode)).json()) as DispenseContext;
    expect(context.payment.status).toBe('UNPRICED');
    expect(context.blockedReasonCode).toBe('UNPRICED_MEDICINE');

    const charges = await medicineCharges(rx.prescriptionId);
    expect(charges, 'only the priced line may materialise a charge').toHaveLength(1);
    expect(charges[0].unit_price).toBe(15000 * 5);

    const pay = await api.post(`/api/v1/visits/${rx.visitCode}/payments/cash`, {
      headers: authHeader(pharmacy),
      data: {
        visitChargeIds: [charges[0].id],
        idempotencyKey: `b-pharmacy-g3b-pay-${Date.now()}`,
      },
    });

    // Contract: the unpriced line blocks collection of the whole prescription.
    if (pay.status() >= 400) {
      const failure = await failureBody(pay);
      expect(failure.detail.toLowerCase()).toContain('giá');
      expect(await medicinePaymentStatus(rx.prescriptionId)).toBe('UNPRICED');
    } else {
      // BUG: cash collection settles the priced line while the prescription still reports UNPRICED.
      test.fail(
        true,
        'BUG: pharmacy cash collection accepts a priced line when another line of the same prescription has no price; collection must be blocked by UNPRICED_MEDICINE',
      );
      console.log(
        `[G3b] cash accepted unpriced-mixed prescription: ${pay.status()} ${await safeText(pay)}`,
      );
      const bypassPrepare = await postPrepare(rx);
      console.log(
        `[G3b] prepare after mixed cash: ${bypassPrepare.status()} ${await safeText(bypassPrepare)}`,
      );
      expect(bypassPrepare.status(), 'prepare must be blocked while the order is UNPRICED').toBe(409);
    }

    const prepare = await postPrepare(rx);
    expect(prepare.status(), await safeText(prepare)).toBe(409);
    const failure = await failureBody(prepare);
    expect(failure.code).toBe('MEDICINE_UNPRICED');

    expect(await prescriptionStatus(rx.prescriptionId)).toBe('ISSUED');
    expect(await countDispenses(rx.prescriptionId)).toBe(0);
    expect(await countReservations(rx.prescriptionId)).toBe(0);
  });

  // -------------------------------------------------------------------------
  // G4 — no partial dispensing
  // -------------------------------------------------------------------------
  test('G4 no partial dispensing: per-line shortfall refused; hand-over flips the whole order to DISPENSED', async () => {
    const rx = multiLine;
    expect(rx.items).toHaveLength(2);

    // Pay all medicine charges first, then attempt a partial prepare (one line only) → refused.
    const charges = await medicineCharges(rx.prescriptionId);
    expect(charges).toHaveLength(2);
    const pay = await api.post(`/api/v1/visits/${rx.visitCode}/payments/cash`, {
      headers: authHeader(pharmacy),
      data: {
        visitChargeIds: charges.map((charge) => charge.id),
        idempotencyKey: `b-pharmacy-g4-pay-${Date.now()}`,
      },
    });
    expect(pay.status(), await safeText(pay)).toBe(201);

    const partialPrepare = await api.post(
      `/api/v1/pharmacy/prescriptions/${rx.prescriptionCode}/prepare`,
      {
        headers: authHeader(pharmacy),
        data: {
          items: [
            {
              prescriptionItemId: rx.items[0].prescriptionItemId,
              pickedQuantity: rx.items[0].quantity,
            },
          ],
        },
      },
    );
    expect(partialPrepare.status(), await safeText(partialPrepare)).toBe(400);
    const partialFailure = await failureBody(partialPrepare);
    expect(partialFailure.detail).toContain('chưa được soạn đủ');
    expect(await prescriptionStatus(rx.prescriptionId)).toBe('ISSUED');
    expect(await countDispenses(rx.prescriptionId)).toBe(0);

    // Prepare the whole order.

    const prepare = await postPrepare(rx);
    expect(prepare.status(), await safeText(prepare)).toBe(200);
    const prepared = (await prepare.json()) as PrepareResponse;
    expect(prepared.status).toBe('READY');
    expect(prepared.preparedItemCount).toBe(2);

    // A hand-over that claims less than the prescribed quantity of one line is refused as a whole.
    const shortLine = await confirmDispense(rx, {
      idempotencyKey: `b-pharmacy-g4-short-${Date.now()}`,
      scannedCode: rx.prescriptionCode,
      checksConfirmed: true,
      items: [
        {
          prescriptionItemId: rx.items[0].prescriptionItemId,
          dispensedQuantity: 1,
        },
      ],
    });
    expect(shortLine.status(), await safeText(shortLine)).toBe(400);
    const shortFailure = await failureBody(shortLine);
    expect(shortFailure.detail).toContain('Số lượng thực xuất (1) thiếu');
    expect(await prescriptionStatus(rx.prescriptionId)).toBe('READY');
    expect(await countDispensedItems(rx.prescriptionId)).toBe(0);

    // Full hand-over (no scan code supplied) dispenses both lines — there is no PARTIAL state.
    const full = await confirmDispense(rx, {
      idempotencyKey: `b-pharmacy-g4-full-${Date.now()}`,
      checksConfirmed: true,
    });
    expect(full.status(), await safeText(full)).toBe(200);

    expect(await prescriptionStatus(rx.prescriptionId)).toBe('DISPENSED');
    const lineRows = await pool.query<{ planned_quantity: string; dispensed_quantity: string }>(
      `SELECT di.planned_quantity, di.dispensed_quantity
         FROM dispense_items di
         JOIN medication_dispenses md ON md.id = di.dispense_id
        WHERE md.prescription_id = $1
        ORDER BY di.id`,
      [rx.prescriptionId],
    );
    expect(lineRows.rowCount).toBe(2);
    for (const row of lineRows.rows) {
      expect(Number(row.dispensed_quantity)).toBe(Number(row.planned_quantity));
    }

    // The hand-over was performed with no ScannedCode: the path code is used as the effective code.
    // (Contract note: the server does NOT enforce a scan when the path/body code is present.)
    const partialStatuses = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM prescriptions WHERE status = 'PARTIAL'`,
    );
    expect(Number(partialStatuses.rows[0].count)).toBe(0);
  });

  // -------------------------------------------------------------------------
  // G5 — queue counts match the DB
  // -------------------------------------------------------------------------
  test('G5 counts.all/byTab/byPayment equal DB-derived counts for the day', async () => {
    // A second prescription that is paid but not yet prepared (CHO_SOAN), for the counts and G6.
    const paidOnlyCharges = await medicineCharges(paidOnly.prescriptionId);
    expect(paidOnlyCharges).toHaveLength(1);
    const paidOnlyPayment = await api.post(`/api/v1/visits/${paidOnly.visitCode}/payments/cash`, {
      headers: authHeader(pharmacy),
      data: {
        visitChargeIds: paidOnlyCharges.map((charge) => charge.id),
        idempotencyKey: `b-pharmacy-g5-paid-only-${Date.now()}`,
      },
    });
    expect(paidOnlyPayment.status(), await safeText(paidOnlyPayment)).toBe(201);

    const expected = await deriveExpectedCounts();
    const response = await getQueue({ tab: 'ALL', date: QUEUE_DATE, pageSize: 100 });
    expect(response.status(), await safeText(response)).toBe(200);
    const body = (await response.json()) as QueueResponse;

    expect(body.counts.all, 'counts.all').toBe(expected.all);
    for (const tab of ['CHO_THANH_TOAN', 'CHO_SOAN', 'DANG_SOAN', 'SAN_SANG_PHAT', 'DA_PHAT']) {
      expect(body.counts.byTab[tab], `counts.byTab.${tab}`).toBe(expected.byTab[tab]);
    }
    for (const payment of ['UNPRICED', 'PAID', 'PARTIAL', 'UNPAID']) {
      expect(body.counts.byPayment[payment], `counts.byPayment.${payment}`).toBe(
        expected.byPayment[payment],
      );
    }

    // Each seeded case is represented in the tab its current DB state implies.
    const byCode = new Map(body.items.map((item) => [item.prescriptionCode, item]));
    expect(byCode.get(unpaid.prescriptionCode)?.tab).toBe('CHO_THANH_TOAN');
    expect(byCode.get(paidOnly.prescriptionCode)?.tab).toBe('CHO_SOAN');
    expect(byCode.get(readyFlow.prescriptionCode)?.tab).toBe('CHO_THANH_TOAN');
    expect(byCode.get(unpricedOnly.prescriptionCode)?.tab).toBe('CHO_THANH_TOAN');
    expect(byCode.get(mixedUnpriced.prescriptionCode)?.tab).toBe('CHO_THANH_TOAN');
    expect(byCode.get(paidFlow.prescriptionCode)?.tab).toBe('DA_PHAT');
    expect(byCode.get(multiLine.prescriptionCode)?.tab).toBe('DA_PHAT');
  });

  // -------------------------------------------------------------------------
  // G6 — workbench stepper locks (UI)
  // -------------------------------------------------------------------------
  test('G6 workbench: unpaid/payment and NOT_PREPARED locks carry reasons; scan unlocks step 3; GPP lock blocks confirm', async ({
    page,
  }) => {
    await attachSession(page, pharmacy);

    // 1) Unpaid order: step 2 disabled because medicine is not paid.
    await page.goto(
      `/pharmacy/dispense-workbench?tab=CHO_THANH_TOAN&order=${encodeURIComponent(
        unpaid.prescriptionCode,
      )}&step=1`,
    );
    await expect(
      page.getByText(
        'Chưa thể sang bước 2: Chưa thanh toán đủ tiền thuốc của đơn tại quầy thuốc.',
      ),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Tiếp tục soạn thuốc' })).toBeDisabled();
    const lockedPrepareStep = page.getByRole('button', { name: /Soạn \+ lô FEFO/ });
    await expect(lockedPrepareStep).toBeDisabled();
    await expect(lockedPrepareStep).toHaveAttribute(
      'title',
      'Phải thu đủ tiền thuốc trước khi soạn.',
    );

    // 2) Paid but not prepared: step 3 (verify) is locked with NOT_PREPARED.
    await page.goto(
      `/pharmacy/dispense-workbench?tab=CHO_SOAN&order=${encodeURIComponent(
        paidOnly.prescriptionCode,
      )}&step=1`,
    );
    await expect(page.getByRole('button', { name: 'Tiếp tục soạn thuốc' })).toBeEnabled();
    await page.getByRole('button', { name: 'Tiếp tục soạn thuốc' }).click();
    await expect(
      page.getByText('Chưa thể sang bước 3: Chưa xác nhận soạn đủ thuốc và chọn lô FEFO.'),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: /Xác nhận soạn & tiếp tục/ })).toBeDisabled();

    // 3) Paid + prepared via API: scan lock, then GPP lock on the confirm step.
    const readyBatch = await batchRowForMedicine('MED-008');
    expect(readyBatch).not.toBeNull();
    const readyCharges = await medicineCharges(readyFlow.prescriptionId);
    const readyPay = await api.post(`/api/v1/visits/${readyFlow.visitCode}/payments/cash`, {
      headers: authHeader(pharmacy),
      data: {
        visitChargeIds: readyCharges.map((charge) => charge.id),
        idempotencyKey: `b-pharmacy-g6-pay-${Date.now()}`,
      },
    });
    expect(readyPay.status(), await safeText(readyPay)).toBe(201);
    const readyPrepare = await postPrepare(readyFlow);
    expect(readyPrepare.status(), await safeText(readyPrepare)).toBe(200);

    await page.goto(
      `/pharmacy/dispense-workbench?tab=SAN_SANG_PHAT&order=${encodeURIComponent(
        readyFlow.prescriptionCode,
      )}&step=1`,
    );
    // Deep-linking step>1 is clamped to 1 until the context loads, so enter step 3 via the stepper.
    await expect(page.getByRole('button', { name: 'Tiếp tục soạn thuốc' })).toBeEnabled();
    await page.getByRole('button', { name: /3 Đối chiếu & tư vấn/ }).click();
    await expect(page.getByText('Chưa thể sang bước 4: Chưa quét đúng mã đơn')).toBeVisible();
    const nextToConfirm = page.getByRole('button', { name: /Tiếp tục xác nhận/ });
    await expect(nextToConfirm).toBeDisabled();

    // QR/order-code scan unlocks step 4.
    await page.locator('#order-scan-input').fill(readyFlow.prescriptionCode);
    await page.getByRole('button', { name: /Đối chiếu mã đơn/ }).click();
    await expect(page.getByText(`Đã khớp mã đơn ${readyFlow.prescriptionCode}.`)).toBeVisible();
    await expect(nextToConfirm).toBeEnabled();
    await nextToConfirm.click();

    // Confirm is disabled until the GPP checklist is ticked.
    await expect(page.getByRole('heading', { name: '4. Xác nhận phát thuốc' })).toBeVisible();
    await expect(
      page.getByText('Chưa thể xác nhận phát: Chưa tick đủ checklist GPP.'),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: /Xác nhận phát thuốc/ })).toBeDisabled();
  });

  // -------------------------------------------------------------------------
  // G7 — known UI defect: workbench confirm payload is built from a mismatched context schema
  // -------------------------------------------------------------------------
  test('G7 BUG workbench UI: hand-over sends dispensedQuantity=0 (FE schema vs API contract)', async ({
    page,
  }) => {
    test.fail(
      true,
      'BUG-BPH-01: the workbench context normalizer reads prescribedQty/batches while ' +
        'GET /api/v1/pharmacy/dispense-context returns prescribedQuantity/availableBatches, so the ' +
        'confirm payload sends dispensedQuantity=0 and the backend refuses the hand-over.',
    );
    await attachSession(page, pharmacy);
    await page.goto(
      `/pharmacy/dispense-workbench?tab=SAN_SANG_PHAT&order=${encodeURIComponent(
        readyFlow.prescriptionCode,
      )}&step=1`,
    );
    await expect(page.getByRole('button', { name: 'Tiếp tục soạn thuốc' })).toBeEnabled();
    await page.getByRole('button', { name: /2 Soạn \+ lô FEFO/ }).click();
    await page.getByRole('checkbox', { name: /Đúng thuốc, đúng liều/ }).check();
    await page.getByRole('checkbox', { name: /Đúng lô, còn hạn/ }).check();
    await page.getByRole('checkbox', { name: /Nhãn & hướng dẫn/ }).check();
    await page.getByRole('button', { name: /Xác nhận soạn & tiếp tục/ }).click();
    await page.locator('#order-scan-input').fill(readyFlow.prescriptionCode);
    await page.getByRole('button', { name: /Đối chiếu mã đơn/ }).click();
    await page.getByRole('button', { name: /Tiếp tục xác nhận/ }).click();
    await page.getByRole('button', { name: /Xác nhận phát thuốc/ }).click();

    // A working hand-over would render the receipt; the current UI shows the backend's
    // "chưa có số lượng thực xuất" error instead.
    await expect(
      page.getByRole('heading', { name: /XÁC NHẬN BÀN GIAO THUỐC NGOẠI TRÚ THÀNH CÔNG/ }),
    ).toBeVisible({ timeout: 5_000 });
  });

  // ------------------------------------------------------------------------------------------
  // Helpers
  // ------------------------------------------------------------------------------------------

  async function login(email: string): Promise<Session> {
    const response = await api.post('/api/v1/auth/login', {
      data: { email, password: DEMO_PASSWORD },
    });
    if (!response.ok()) {
      throw new Error(`Login ${email} failed (${response.status()}): ${await response.text()}`);
    }
    const body = (await response.json()) as LoginResponse;
    return { accessToken: body.accessToken, refreshToken: body.refreshToken, user: body.user };
  }

  function authHeader(session: Session) {
    return { Authorization: `Bearer ${session.accessToken}` };
  }

  async function attachSession(page: Page, session: Session): Promise<void> {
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
      {
        accessToken: session.accessToken,
        refreshToken: session.refreshToken,
        user: session.user,
      },
    );
  }

  function step(context: DispenseContext, code: string): ContextStep {
    const found = context.steps.find((item) => item.code === code);
    if (!found) {
      throw new Error(`Missing step ${code} in dispense context`);
    }
    return found;
  }

  async function getContext(codeOrId: string): Promise<APIResponse> {
    return api.get(`/api/v1/pharmacy/dispense-context/${encodeURIComponent(codeOrId)}`, {
      headers: authHeader(pharmacy),
    });
  }

  async function getQueue(params: Record<string, string | number>): Promise<APIResponse> {
    const query = new URLSearchParams(
      Object.entries(params).map(([key, value]) => [key, String(value)]),
    ).toString();
    return api.get(`/api/v1/pharmacy/dispense-queue?${query}`, {
      headers: authHeader(pharmacy),
    });
  }

  async function postPrepare(rx: SeededCase): Promise<APIResponse> {
    return api.post(`/api/v1/pharmacy/prescriptions/${rx.prescriptionCode}/prepare`, {
      headers: authHeader(pharmacy),
      data: {
        items: rx.items.map((item) => ({
          prescriptionItemId: item.prescriptionItemId,
          pickedQuantity: item.quantity,
        })),
      },
    });
  }

  async function confirmDispense(
    rx: SeededCase,
    options: {
      idempotencyKey: string;
      checksConfirmed: boolean;
      scannedCode?: string;
      items?: Array<{ prescriptionItemId: number; dispensedQuantity: number }>;
    },
  ): Promise<APIResponse> {
    return api.post(`/api/v1/pharmacy/prescriptions/${rx.prescriptionCode}/dispense`, {
      headers: authHeader(pharmacy),
      data: {
        prescriptionIdOrCode: rx.prescriptionCode,
        receiverName: 'Nguyễn Văn An (Chính chủ người bệnh)',
        relationship: 'Bản thân',
        isIdentityVerified: true,
        checksConfirmed: options.checksConfirmed,
        idempotencyKey: options.idempotencyKey,
        ...(options.scannedCode ? { scannedCode: options.scannedCode } : {}),
        ...(options.items ? { items: options.items } : {}),
      },
    });
  }

  async function failureBody(
    response: APIResponse,
  ): Promise<{ detail: string; code?: string; title?: string }> {
    try {
      const body = (await response.json()) as {
        detail?: string;
        Detail?: string;
        code?: string;
        title?: string;
      };
      return { detail: body.detail ?? body.Detail ?? '', code: body.code, title: body.title };
    } catch {
      return { detail: '' };
    }
  }

  async function safeText(response: APIResponse): Promise<string> {
    try {
      return await response.text();
    } catch {
      return '<no body>';
    }
  }

  async function prescriptionStatus(prescriptionId: number): Promise<string | null> {
    const result = await pool.query<{ status: string | null }>(
      `SELECT status FROM prescriptions WHERE id = $1`,
      [prescriptionId],
    );
    return result.rows[0]?.status ?? null;
  }

  async function medicineCharges(prescriptionId: number) {
    const result = await pool.query<{
      id: number;
      unit_price: string | null;
      quantity: string;
      status: string;
    }>(
      `SELECT id, unit_price, quantity, status
         FROM visit_charges
        WHERE prescription_id = $1
          AND upper(coalesce(charge_type, '')) = 'MEDICINE'
          AND (status IS NULL OR upper(status) = 'ACTIVE')
        ORDER BY id`,
      [prescriptionId],
    );
    return result.rows.map((row) => ({
      id: Number(row.id),
      unit_price: row.unit_price === null ? null : Number(row.unit_price),
      quantity: Number(row.quantity),
      status: row.status,
    }));
  }

  async function medicinePaymentStatus(prescriptionId: number): Promise<string> {
    const row = await pool.query<{ item_count: string; charge_count: string }>(
      `SELECT
         (SELECT count(*) FROM prescription_items WHERE prescription_id = $1)::text AS item_count,
         (SELECT count(*) FROM visit_charges
           WHERE prescription_id = $1
             AND upper(coalesce(charge_type, '')) = 'MEDICINE'
             AND (status IS NULL OR upper(status) = 'ACTIVE'))::text AS charge_count`,
      [prescriptionId],
    );
    return Number(row.rows[0].charge_count) < Number(row.rows[0].item_count)
      ? 'UNPRICED'
      : 'PRICED';
  }

  async function countDispenses(prescriptionId: number): Promise<number> {
    const row = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM medication_dispenses WHERE prescription_id = $1`,
      [prescriptionId],
    );
    return Number(row.rows[0].count);
  }

  async function countReservations(prescriptionId: number): Promise<number> {
    const row = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count
         FROM medicine_stock_reservations
        WHERE prescription_id = $1 AND status = 'ACTIVE'`,
      [prescriptionId],
    );
    return Number(row.rows[0].count);
  }

  async function countDispensedItems(prescriptionId: number): Promise<number> {
    const row = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count
         FROM dispense_items di
         JOIN medication_dispenses md ON md.id = di.dispense_id
        WHERE md.prescription_id = $1 AND di.dispensed_quantity IS NOT NULL`,
      [prescriptionId],
    );
    return Number(row.rows[0].count);
  }

  async function batchRowForMedicine(
    medicineCode: string,
  ): Promise<{ id: number; batch_number: string; quantity_on_hand: number } | null> {
    const row = await pool.query<{
      id: string;
      batch_number: string;
      quantity_on_hand: string;
    }>(
      `SELECT b.id, b.batch_number, b.quantity_on_hand
         FROM medicine_batches b
         JOIN medicines m ON m.id = b.medicine_id
        WHERE m.medicine_code = $1 AND m.hospital_id = 1
        ORDER BY b.expiry_date, b.id
        LIMIT 1`,
      [medicineCode],
    );
    if (row.rowCount !== 1) {
      return null;
    }
    return {
      id: Number(row.rows[0].id),
      batch_number: row.rows[0].batch_number,
      quantity_on_hand: Number(row.rows[0].quantity_on_hand),
    };
  }

  async function batchStockById(batchId: number): Promise<number> {
    const row = await pool.query<{ quantity_on_hand: string }>(
      `SELECT quantity_on_hand FROM medicine_batches WHERE id = $1`,
      [batchId],
    );
    return Number(row.rows[0]?.quantity_on_hand ?? 0);
  }

  async function batchStock(medicineCode: string): Promise<number> {
    const batch = await batchRowForMedicine(medicineCode);
    return batch?.quantity_on_hand ?? 0;
  }

  async function seedUnpricedMedicine(): Promise<void> {
    const medicine = await pool.query<{ id: string }>(
      `INSERT INTO medicines
         (hospital_id, medicine_code, name, active_ingredient, strength, dosage_form,
          dispensing_unit, content_quantity, content_unit, is_active)
       VALUES (1, $1, 'Thuốc chưa cấu hình giá (B-pharmacy)', 'Test ingredient', '10 mg',
               'Viên nén', 'Viên', 1, 'viên', true)
       RETURNING id`,
      [UNPRICED_MEDICINE_CODE],
    );
    await pool.query(
      `INSERT INTO medicine_batches
         (medicine_id, batch_number, received_at, expiry_date, quantity_on_hand, is_blocked)
       VALUES ($1, 'B-PH-UNPRICED-BATCH', '2026-10-01 08:00:00', '2028-12-31', 100, false)`,
      [Number(medicine.rows[0].id)],
    );
  }

  /**
   * Builds a complete issued prescription through the real API (same chain as BF03/DEMO-06):
   * walk-in → exam fee → call-next → open → clinical exam → diagnosis → issued prescription →
   * complete visit (frees the patient/day and doctor queue point for the next walk-in).
   */
  async function seedIssuedPrescription(
    label: string,
    lines: Array<{ code: string; quantity: number }>,
  ): Promise<SeededCase> {
    const walkIn = await api.post('/api/v1/reception/visits/walk-in', {
      headers: authHeader(reception),
      data: {
        PatientCode: E2E_PATIENT_CODE,
        DepartmentId: E2E_DEPARTMENT_ID,
        ServiceId: E2E_SERVICE_ID,
        ReasonForVisit: `Đau thượng vị — B-pharmacy ${label}`,
        Priority: 'NORMAL',
        PaymentMethod: 'CASHIER',
        IsIdentityVerified: true,
        DoctorId: E2E_DOCTOR_ID,
        ExaminationRoomId: E2E_ROOM_ID,
      },
    });
    if (walkIn.status() !== 201) {
      throw new Error(`[${label}] Walk-in failed (${walkIn.status()}): ${await walkIn.text()}`);
    }
    const created = (await walkIn.json()) as { visitId: number; visitCode: string };
    const { visitId, visitCode } = created;

    const examPayment = await markFeePaid(pool, { visitCode });
    if (examPayment.amount <= 0) {
      throw new Error(`[${label}] Expected an unpaid examination charge for ${visitCode}.`);
    }

    const called = await api.post(
      `/api/v1/queue/service-points/${E2E_QUEUE_SERVICE_POINT_ID}/call-next`,
      { headers: authHeader(reception), data: {} },
    );
    await expectOk(called, `[${label}] call-next`);
    const calledBody = (await called.json()) as { calledEntry?: { visitCode?: string } };
    if (calledBody.calledEntry?.visitCode !== visitCode) {
      throw new Error(
        `[${label}] call-next returned ${calledBody.calledEntry?.visitCode ?? 'no entry'}, expected ${visitCode}.`,
      );
    }

    await expectOk(
      await api.post(`/api/v1/doctor/consultation/${visitCode}/open`, {
        headers: authHeader(doctor),
        data: {},
      }),
      `[${label}] open consultation`,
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
      `[${label}] clinical examination`,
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
      `[${label}] diagnosis`,
    );

    const prescriptionResponse = await api.put(
      `/api/v1/doctor/consultation/${visitCode}/prescription`,
      {
        headers: authHeader(doctor),
        data: {
          items: lines.map((line) => ({
            medicineCode: line.code,
            prescribedQuantity: line.quantity,
            doseScheduleText: 'Uống 1 viên x 2 lần/ngày sau ăn',
            instructions: 'Uống với nước, sau ăn sáng và tối',
          })),
          fulfillmentChoice: 'HOSPITAL',
          issueImmediately: true,
        },
      },
    );
    await expectOk(prescriptionResponse, `[${label}] issue prescription`);
    const prescriptionBody = (await prescriptionResponse.json()) as {
      clinicalContext: {
        prescriptionSummary: {
          latestPrescriptionCode: string | null;
          latestPrescriptionStatus: string | null;
          itemCount: number;
        };
      };
    };
    const summary = prescriptionBody.clinicalContext.prescriptionSummary;
    const prescriptionCode = summary.latestPrescriptionCode ?? '';
    expect(prescriptionCode, `[${label}] prescription code`).toMatch(/^RX-\d{6}-\d{4}$/);
    expect(summary.latestPrescriptionStatus).toBe('ISSUED');
    expect(summary.itemCount).toBe(lines.length);

    const completed = await api.post(`/api/v1/doctor/consultation/${visitCode}/complete`, {
      headers: authHeader(doctor),
      data: {
        clinicalConclusion: 'Viêm dạ dày mạn tính, điều trị ức chế bơm proton',
        dischargeInstructions: 'Uống thuốc đúng liều, ăn đúng giờ',
        confirmNoPrescription: false,
      },
    });
    await expectOk(completed, `[${label}] complete visit`);
    const completedBody = (await completed.json()) as { visit: { status: string } };
    expect(completedBody.visit.status).toBe('COMPLETED');

    const rx = await pool.query<{ id: string; status: string }>(
      `SELECT id, status FROM prescriptions WHERE prescription_code = $1`,
      [prescriptionCode],
    );
    if (rx.rowCount !== 1) {
      throw new Error(`[${label}] prescription ${prescriptionCode} not found in DB.`);
    }
    const prescriptionId = Number(rx.rows[0].id);
    expect(rx.rows[0].status).toBe('ISSUED');

    const items = await pool.query<{
      id: string;
      medicine_id: string;
      prescribed_quantity: string;
      medicine_code: string;
    }>(
      `SELECT pi.id, pi.medicine_id, pi.prescribed_quantity, m.medicine_code
         FROM prescription_items pi
         JOIN medicines m ON m.id = pi.medicine_id
        WHERE pi.prescription_id = $1
        ORDER BY pi.id`,
      [prescriptionId],
    );
    expect(items.rowCount).toBe(lines.length);

    return {
      visitId,
      visitCode,
      prescriptionId,
      prescriptionCode,
      items: items.rows.map((row) => ({
        prescriptionItemId: Number(row.id),
        medicineId: Number(row.medicine_id),
        medicineCode: row.medicine_code,
        quantity: Number(row.prescribed_quantity),
      })),
    };
  }

  async function expectOk(response: APIResponse, label: string): Promise<void> {
    if (!response.ok()) {
      throw new Error(`${label} failed (${response.status()}): ${await response.text()}`);
    }
  }

  /**
   * DB-derived counts mirroring PharmacyDispenseQueueService (no keyword/payment/status filter):
   * eligibility (HOSPITAL fulfillment, 4 statuses, live visit, not superseded, hospital medicines),
   * payment state from ACTIVE MEDICINE visit_charges + PAID allocations/payments, and the
   * raw-status tab mapping (DA_PHAT limited to the requested date).
   */
  async function deriveExpectedCounts(): Promise<{
    all: number;
    byTab: Record<string, number>;
    byPayment: Record<string, number>;
  }> {
    const dateStart = `${QUEUE_DATE} 00:00:00`;
    const rows = await pool.query<QueueRowSnapshot>(
      `SELECT
         p.id,
         p.status AS raw_status,
         (SELECT count(*) FROM prescription_items pi WHERE pi.prescription_id = p.id)::int
           AS item_count,
         (SELECT count(*) FROM visit_charges c
           WHERE c.prescription_id = p.id
             AND upper(coalesce(c.charge_type, '')) = 'MEDICINE'
             AND (c.status IS NULL OR upper(c.status) = 'ACTIVE'))::int AS charge_count,
         (SELECT count(*) FROM visit_charges c
           WHERE c.prescription_id = p.id
             AND upper(coalesce(c.charge_type, '')) = 'MEDICINE'
             AND (c.status IS NULL OR upper(c.status) = 'ACTIVE')
             AND c.unit_price IS NULL)::int AS unpriced_count,
         (SELECT coalesce(sum(c.unit_price), 0) FROM visit_charges c
           WHERE c.prescription_id = p.id
             AND upper(coalesce(c.charge_type, '')) = 'MEDICINE'
             AND (c.status IS NULL OR upper(c.status) = 'ACTIVE'))::text AS charge_total,
         (SELECT coalesce(sum(pa.allocated_amount), 0)
            FROM visit_charges c
            JOIN payment_allocations pa ON pa.visit_charge_id = c.id
                 AND upper(coalesce(pa.status, '')) = 'PAID'
            JOIN payments pay ON pay.id = pa.payment_id
                 AND upper(coalesce(pay.status, '')) = 'PAID'
           WHERE c.prescription_id = p.id
             AND upper(coalesce(c.charge_type, '')) = 'MEDICINE'
             AND (c.status IS NULL OR upper(c.status) = 'ACTIVE'))::text AS paid_total,
         (SELECT md.status FROM medication_dispenses md
           WHERE md.prescription_id = p.id
           ORDER BY coalesce(md.dispensed_at, md.prepared_at) DESC NULLS LAST, md.id DESC
           LIMIT 1) AS latest_dispense_status,
         coalesce((SELECT coalesce(md.dispensed_at, md.prepared_at)
                     FROM medication_dispenses md
                    WHERE md.prescription_id = p.id
                    ORDER BY coalesce(md.dispensed_at, md.prepared_at) DESC NULLS LAST, md.id DESC
                    LIMIT 1) >= $1::timestamp
                  AND (SELECT coalesce(md.dispensed_at, md.prepared_at)
                         FROM medication_dispenses md
                        WHERE md.prescription_id = p.id
                        ORDER BY coalesce(md.dispensed_at, md.prepared_at) DESC NULLS LAST, md.id DESC
                        LIMIT 1) < ($1::timestamp + interval '1 day'), false) AS dispensed_today
       FROM prescriptions p
       JOIN visits v ON v.id = p.visit_id
      WHERE upper(coalesce(p.fulfillment_choice, '')) IN ('HOSPITAL', 'HOSPITAL_PHARMACY')
        AND upper(coalesce(p.status, '')) IN ('ISSUED', 'PREPARING', 'READY', 'DISPENSED')
        AND upper(coalesce(v.status, '')) NOT IN ('CANCELLED', 'NO_SHOW')
        AND NOT EXISTS (
              SELECT 1 FROM prescriptions r
               WHERE r.replaces_prescription_id = p.id
                 AND upper(coalesce(r.status, '')) <> 'CANCELLED')
        AND NOT EXISTS (
              SELECT 1 FROM prescription_items pi
               WHERE pi.prescription_id = p.id
                 AND (pi.medicine_id IS NULL OR NOT EXISTS (
                       SELECT 1 FROM medicines m
                        WHERE m.id = pi.medicine_id AND m.hospital_id = 1)))`,
      [dateStart],
    );

    const byTab: Record<string, number> = {
      CHO_THANH_TOAN: 0,
      CHO_SOAN: 0,
      DANG_SOAN: 0,
      SAN_SANG_PHAT: 0,
      DA_PHAT: 0,
    };
    const byPayment: Record<string, number> = {
      UNPRICED: 0,
      PAID: 0,
      PARTIAL: 0,
      UNPAID: 0,
    };

    for (const row of rows.rows) {
      const raw = (row.raw_status ?? '').toUpperCase();
      const total = Number(row.charge_total);
      const paidTotal = Number(row.paid_total);
      const unpriced =
        (row.charge_count === 0 && row.item_count > 0) ||
        row.unpriced_count > 0 ||
        row.charge_count < row.item_count;
      const paid = !unpriced && (total === 0 || paidTotal >= total);
      const partial = !unpriced && total > 0 && paidTotal > 0 && paidTotal < total;
      const unpaid = !unpriced && total > 0 && paidTotal === 0;

      if (unpriced) byPayment.UNPRICED += 1;
      else if (paid) byPayment.PAID += 1;
      else if (partial) byPayment.PARTIAL += 1;
      else if (unpaid) byPayment.UNPAID += 1;

      if (raw !== 'DISPENSED' && !paid) byTab.CHO_THANH_TOAN += 1;
      if (raw === 'ISSUED' && paid) byTab.CHO_SOAN += 1;
      if (raw === 'PREPARING' && paid) byTab.DANG_SOAN += 1;
      if (raw === 'READY' && paid) byTab.SAN_SANG_PHAT += 1;
      if (raw === 'DISPENSED' && row.dispensed_today) byTab.DA_PHAT += 1;
    }

    return { all: rows.rowCount ?? 0, byTab, byPayment };
  }
});

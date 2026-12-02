import { expect, test, type APIResponse, type APIRequestContext } from '@playwright/test';
import { request as playwrightRequest } from '@playwright/test';
import type { Pool } from 'pg';

import { setDemoClock } from '../fixtures/clock';
import { closeE2EPool, createE2EPool, markFeePaid } from '../fixtures/db';

/**
 * BF-03 Pharmacy — business baseline criteria 16, 17, 21.
 *
 *   16. Full stock check: a prescription whose required quantity exceeds the available batch stock
 *       must be rejected by prepare/dispense with a clear insufficient-stock outcome and no stock
 *       deducted. (#16)
 *   17. FEFO + stock reservation: with several batches of one medicine, the earliest-expiring valid
 *       batch is the FEFO pick, the prepared quantity is reserved in the DB, and expired/locked
 *       batches are never selected. (#17)
 *   21. No partial dispensing (BR-BF03-03): a multi-line prescription with one short line dispenses
 *       no line at all. (#21)
 *
 * Backend behaviour verified in `MedFlow.Application/Services/Pharmacy/`:
 *  - PrepareMedicinesService: per-batch available stock = quantity_on_hand - active reservations of
 *    OTHER prescriptions; expired/blocked batches rejected; 100% picked-quantity rule.
 *  - FefoBatchSelectionService: FEFO-recommended = earliest expiry among selectable batches;
 *    expired/locked batches are listed as unselectable.
 *  - ConfirmMedicineDispensingService: per-line 100% rule + unconditional aggregate stock check.
 *  - StockReservationService: prepare writes ACTIVE medicine_stock_reservations for 60 minutes.
 *
 * Seeding goes through the real HTTP API (walk-in -> exam fee -> call-next -> open -> exam ->
 * diagnosis -> issued prescription -> visit complete) and is copied from DEMO-06/DEMO-05. Batch
 * quantities/expiries are controlled directly in the DB because no inventory API exists in the E2E
 * surface. Payment is simulated through `fixtures/db.ts` `markFeePaid()` (no SePay in e2e).
 *
 * Prerequisites: isolated lane (`run-e2e-isolated.ps1`), DemoClock enabled, fresh DB.
 */

const API_URL = (process.env.E2E_API_URL ?? 'http://localhost:5168').replace(/\/+$/, '');
const DEMO_PASSWORD = 'Demo@12345';

const RECEPTION_EMAIL = 'reception01@medflow.test';
const DOCTOR_EMAIL = 'doctor01@medflow.test';
const PHARMACY_EMAIL = 'pharmacy_staff01@medflow.test';

const E2E_PATIENT_CODE = 'PAT-0001';
const E2E_DEPARTMENT_ID = '2';
const E2E_SERVICE_ID = '1';
const E2E_DOCTOR_ID = '1';
const E2E_ROOM_ID = '1';
const E2E_QUEUE_SERVICE_POINT_ID = 1;
const WALK_IN_CLOCK = '2026-12-01T08:30';

const MED_001 = { id: 1, code: 'MED-001', batchId: 1 }; // Omeprazole, seeded batch 186 units / 2028-12-30
const MED_002 = { id: 2, code: 'MED-002', batchId: 2 }; // Simethicone, seeded batch 186 units / 2028-12-30

const FEFO_BATCH = { code: 'BF03-FEFO-20261220', expiry: '2026-12-20', quantity: 60 };
const LATER_BATCH = { code: 'BF03-LATER-20270315', expiry: '2027-03-15', quantity: 60 };
const EXPIRED_BATCH = { code: 'BF03-EXPIRED-20261115', expiry: '2026-11-15', quantity: 60 };
const BLOCKED_BATCH = { code: 'BF03-BLOCKED-20261210', expiry: '2026-12-10', quantity: 60 };

interface LoginResponse {
  accessToken: string;
  user: { id: number; email: string; roles: string[] };
}

interface Session {
  accessToken: string;
  user: LoginResponse['user'];
}

interface SeededCase {
  visitId: number;
  visitCode: string;
  prescriptionId: number;
  prescriptionCode: string;
  items: Array<{ prescriptionItemId: number; medicineId: number; quantity: number }>;
}

interface PrepareContext {
  prescriptionId: number;
  rxCode: string;
  status: string;
  items: Array<{
    id: number;
    prescribedQty: number;
    pickedQty: number;
    selectedBatchId: number | null;
    selectedBatchCode: string | null;
    isPrepared: boolean;
    availableBatches: Array<{
      batchId: number;
      batchCode: string;
      expiryDate: string;
      availableStock: number;
      isFefoRecommended: boolean;
    }>;
  }>;
}

interface FefoContext {
  prescriptionId: number;
  todayHospitalDate: string;
  items: Array<{
    prescriptionItemId: number;
    requiredQuantity: number;
    selectedBatchId: number | null;
    selectedBatchCode: string | null;
    batches: Array<{
      batchId: number;
      batchCode: string;
      expiryDateIso: string | null;
      availableStock: number;
      status: string;
      isFefoRecommended: boolean;
      isSelectable: boolean;
      blockReason: string | null;
    }>;
  }>;
}

interface PrepareResponse {
  prescriptionId: number;
  prescriptionCode: string;
  dispenseId: number;
  status: string;
  preparedItemCount: number;
  reservationExpiresAt: string | null;
  reservationHoldMinutes: number;
}

interface ReservationRow {
  id: string;
  medicine_batch_id: string;
  quantity: string;
  status: string;
  is_paid_hold: boolean;
  hold_seconds: string;
}

test.describe.configure({ mode: 'serial' });

test.describe('BF-03 Pharmacy — stock check, FEFO/reservation, no partial dispensing', () => {
  let pool: Pool;
  let api: APIRequestContext;
  let reception: Session;
  let doctor: Session;
  let pharmacy: Session;

  let batchIds: Record<string, number> = {};
  const stockTxBaseline = new Map<number, number>();
  let case16: SeededCase;
  let case17: SeededCase;
  let case21: SeededCase;

  test.beforeAll(async () => {
    pool = createE2EPool();
    api = await playwrightRequest.newContext({ baseURL: API_URL });

    await setDemoClock(WALK_IN_CLOCK);

    reception = await login(RECEPTION_EMAIL);
    doctor = await login(DOCTOR_EMAIL);
    pharmacy = await login(PHARMACY_EMAIL);

    // Inventory control for criterion 17: four extra batches of MED-001, each with a distinct
    // expiry date. BF03-FEFO-20261220 is the earliest *valid* batch; BF03-BLOCKED has an earlier
    // expiry but is locked, BF03-EXPIRED is already expired.
    batchIds = {
      fefo: await insertBatch(MED_001.id, FEFO_BATCH.code, FEFO_BATCH.expiry, FEFO_BATCH.quantity, false),
      later: await insertBatch(MED_001.id, LATER_BATCH.code, LATER_BATCH.expiry, LATER_BATCH.quantity, false),
      expired: await insertBatch(MED_001.id, EXPIRED_BATCH.code, EXPIRED_BATCH.expiry, EXPIRED_BATCH.quantity, false),
      blocked: await insertBatch(MED_001.id, BLOCKED_BATCH.code, BLOCKED_BATCH.expiry, BLOCKED_BATCH.quantity, true),
    };

    // Seeded stock_transactions already exist for the demo batches (historical dispenses); only a
    // change from this baseline means one of our calls actually moved stock.
    for (const batchId of [MED_001.batchId, MED_002.batchId, batchIds.fefo, batchIds.later]) {
      stockTxBaseline.set(batchId, await countStockTransactions(batchId));
    }

    // One issued prescription per criterion, each on its own completed visit so the doctor's queue
    // point is free for the next walk-in.
    case16 = await seedIssuedPrescription('insufficient', [
      { medicineCode: MED_001.code, quantity: 2000 },
    ]);
    case17 = await seedIssuedPrescription('fefo', [{ medicineCode: MED_001.code, quantity: 10 }]);
    case21 = await seedIssuedPrescription('no-partial', [
      { medicineCode: MED_001.code, quantity: 5 },
      { medicineCode: MED_002.code, quantity: 500 },
    ]);
  });

  test.afterAll(async () => {
    try {
      await cleanupOwnData();
    } finally {
      await api?.dispose();
      await closeE2EPool(pool);
    }
  });

  test('16 insufficient stock: prepare and dispense are rejected; no stock deducted', async () => {
    const rx = case16;
    const stockBefore = await batchQty(MED_001.batchId);

    // New dispense flow: collection precedes preparation, so settle the medicine bill first.
    await markFeePaid(pool, { visitCode: rx.visitCode });

    // Required quantity (2000) exceeds the on-hand stock of every MED-001 batch.
    const prepare = await api.post(`/api/v1/pharmacy/prescriptions/${rx.prescriptionCode}/prepare`, {
      headers: authHeader(pharmacy),
      data: {
        items: rx.items.map((item) => ({
          prescriptionItemId: item.prescriptionItemId,
          medicineBatchId: MED_001.batchId,
          pickedQuantity: item.quantity,
        })),
        notes: 'BF03-16 insufficient stock attempt',
      },
    });

    expect(prepare.status(), await safeText(prepare)).toBe(409);
    const prepareDetail = await failureDetail(prepare);
    expect(prepareDetail).toContain('không đủ tồn kho khả dụng');
    expect(prepareDetail).toContain('Omeprazole');

    // Rejected prepare must not prepare, reserve or deduct anything.
    expect(await batchQty(MED_001.batchId)).toBe(stockBefore);
    expect(await countRows('medicine_stock_reservations', rx.prescriptionId)).toBe(0);
    expect(await countRows('medication_dispenses', rx.prescriptionId)).toBe(0);
    expect(await countRows('dispense_items', rx.prescriptionId)).toBe(0);
    await expectNoNewStockTx(MED_001.batchId);
    expect(await prescriptionStatus(rx.prescriptionId)).toBe('ISSUED');

    // The hand-over path enforces the same all-or-nothing rule server-side (not only the prepare
    // screen): the order is still ISSUED because preparation never succeeded, so hand-over is
    // refused as NOT_PREPARED and no stock moves.
    const dispense = await api.post(`/api/v1/pharmacy/prescriptions/${rx.prescriptionCode}/dispense`, {
      headers: authHeader(pharmacy),
      data: dispensePayload(rx, 'bf03-16-insufficient-stock', []),
    });

    expect(dispense.status(), await safeText(dispense)).toBe(409);
    expect(await failureDetail(dispense)).toContain('[PRESCRIPTION_NOT_PREPARED]');

    expect(await batchQty(MED_001.batchId)).toBe(stockBefore);
    expect(await countRows('medication_dispenses', rx.prescriptionId)).toBe(0);
    expect(await countRows('dispense_items', rx.prescriptionId)).toBe(0);
    await expectNoNewStockTx(MED_001.batchId);
    expect(await prescriptionStatus(rx.prescriptionId)).toBe('ISSUED');
  });

  test('17 FEFO selects the earliest valid batch and reserves the prepared quantity', async () => {
    const rx = case17;
    const item = rx.items[0];

    // New dispense flow: paid preparation is required before the FEFO/prepare step runs.
    await markFeePaid(pool, { visitCode: rx.visitCode });

    // ---- FEFO candidate list: expired and locked batches are never selectable ----------------
    const fefoResponse = await api.get(
      `/api/v1/pharmacy/prescriptions/${rx.prescriptionCode}/fefo-batches?includeUnavailable=true`,
      { headers: authHeader(pharmacy) },
    );
    expect(fefoResponse.status(), await safeText(fefoResponse)).toBe(200);
    const fefo = (await fefoResponse.json()) as FefoContext;
    expect(fefo.todayHospitalDate).toBe('2026-12-01');

    const fefoItem = fefo.items.find((i) => i.prescriptionItemId === item.prescriptionItemId);
    expect(fefoItem, 'FEFO context must contain the prescribed line').toBeTruthy();
    const batchesById = new Map(fefoItem!.batches.map((b) => [b.batchId, b]));

    const fefoCandidate = batchesById.get(batchIds.fefo);
    const laterCandidate = batchesById.get(batchIds.later);
    const expiredCandidate = batchesById.get(batchIds.expired);
    const blockedCandidate = batchesById.get(batchIds.blocked);

    expect(fefoCandidate, 'earliest valid batch must be listed').toBeTruthy();
    expect(fefoCandidate!.isSelectable).toBe(true);
    expect(fefoCandidate!.isFefoRecommended).toBe(true);
    expect(fefoCandidate!.expiryDateIso).toBe(FEFO_BATCH.expiry);

    expect(laterCandidate, 'later batch must be listed').toBeTruthy();
    expect(laterCandidate!.isSelectable).toBe(true);
    expect(laterCandidate!.isFefoRecommended).toBe(false);

    expect(expiredCandidate, 'expired batch must be listed as unavailable').toBeTruthy();
    expect(expiredCandidate!.isSelectable).toBe(false);
    expect(expiredCandidate!.status).toBe('EXPIRED');
    expect(expiredCandidate!.blockReason ?? '').toContain('quá hạn sử dụng');

    expect(blockedCandidate, 'locked batch must be listed as unavailable').toBeTruthy();
    expect(blockedCandidate!.isSelectable).toBe(false);
    expect(blockedCandidate!.status).toBe('BLOCKED');
    expect(blockedCandidate!.blockReason ?? '').toContain('khóa');

    // The earliest *valid* batch wins, not the earlier-but-blocked / expired ones.
    expect(fefoItem!.selectedBatchId).toBe(batchIds.fefo);
    expect(fefoItem!.selectedBatchCode).toBe(FEFO_BATCH.code);

    // ---- Prepare context preselects the FEFO batch and hides unusable batches ----------------
    const contextResponse = await api.get(
      `/api/v1/pharmacy/prescriptions/${rx.prescriptionCode}/prepare`,
      { headers: authHeader(pharmacy) },
    );
    expect(contextResponse.status(), await safeText(contextResponse)).toBe(200);
    const context = (await contextResponse.json()) as PrepareContext;
    const contextLine = context.items.find((i) => i.id === item.prescriptionItemId);
    expect(contextLine, 'prepare context must contain the prescribed line').toBeTruthy();
    expect(contextLine!.prescribedQty).toBe(10);
    expect(contextLine!.selectedBatchId).toBe(batchIds.fefo);
    // The context pre-allocates the full prescribed quantity to the FEFO batch (read-only hint;
    // `isPrepared` is derived from that pre-allocation, not from a persisted preparation).
    expect(contextLine!.pickedQty).toBe(10);

    const optionIds = contextLine!.availableBatches.map((b) => b.batchId);
    expect(optionIds).not.toContain(batchIds.expired);
    expect(optionIds).not.toContain(batchIds.blocked);
    expect(contextLine!.availableBatches[0].batchId).toBe(batchIds.fefo);
    expect(contextLine!.availableBatches[0].isFefoRecommended).toBe(true);

    // ---- Expired / locked batches are refused by prepare ------------------------------------
    const expiredPrepare = await postPrepare(rx, batchIds.expired, 10);
    expect(expiredPrepare.status(), await safeText(expiredPrepare)).toBe(409);
    expect(await failureDetail(expiredPrepare)).toContain('đã hết hạn sử dụng');

    const blockedPrepare = await postPrepare(rx, batchIds.blocked, 10);
    expect(blockedPrepare.status(), await safeText(blockedPrepare)).toBe(409);
    expect(await failureDetail(blockedPrepare)).toContain('đang bị tạm khóa');

    // ---- Silently leaving FEFO is impossible: a later batch needs an explicit reason --------
    const laterPrepare = await postPrepare(rx, batchIds.later, 10);
    expect(laterPrepare.status(), await safeText(laterPrepare)).toBe(400);
    expect(await failureDetail(laterPrepare)).toContain('lý do hợp lệ');

    // All three rejected attempts roll back completely.
    expect(await countRows('medicine_stock_reservations', rx.prescriptionId)).toBe(0);
    expect(await countRows('medication_dispenses', rx.prescriptionId)).toBe(0);
    expect(await prescriptionStatus(rx.prescriptionId)).toBe('ISSUED');
    expect(await batchQty(batchIds.fefo)).toBe(FEFO_BATCH.quantity);

    // ---- Preparing the FEFO batch succeeds and records an ACTIVE reservation ----------------
    const prepare = await postPrepare(rx, batchIds.fefo, 10);
    expect(prepare.status(), await safeText(prepare)).toBe(200);
    const prepared = (await prepare.json()) as PrepareResponse;
    expect(prepared.status).toBe('READY');
    expect(prepared.preparedItemCount).toBe(1);
    expect(prepared.reservationHoldMinutes).toBe(60);
    expect(prepared.reservationExpiresAt).not.toBeNull();

    const reservations = await pool.query<ReservationRow>(
      `SELECT id, medicine_batch_id, quantity, status, is_paid_hold,
              EXTRACT(EPOCH FROM (expires_at - reserved_at))::text AS hold_seconds
         FROM medicine_stock_reservations
        WHERE prescription_id = $1
        ORDER BY id`,
      [rx.prescriptionId],
    );
    expect(reservations.rowCount).toBe(1);
    expect(Number(reservations.rows[0].medicine_batch_id)).toBe(batchIds.fefo);
    expect(Number(reservations.rows[0].quantity)).toBe(10);
    expect(reservations.rows[0].status).toBe('ACTIVE');
    expect(reservations.rows[0].is_paid_hold).toBe(true);
    expect(Number(reservations.rows[0].hold_seconds)).toBe(60 * 60);

    const dispenseRow = await pool.query<{ status: string }>(
      `SELECT status FROM medication_dispenses WHERE prescription_id = $1`,
      [rx.prescriptionId],
    );
    expect(dispenseRow.rowCount).toBe(1);
    expect(dispenseRow.rows[0].status).toBe('READY');

    const dispenseItems = await pool.query<{
      medicine_batch_id: string;
      planned_quantity: string;
      dispensed_quantity: string | null;
    }>(
      `SELECT di.medicine_batch_id, di.planned_quantity, di.dispensed_quantity
         FROM dispense_items di
         JOIN medication_dispenses md ON md.id = di.dispense_id
        WHERE md.prescription_id = $1`,
      [rx.prescriptionId],
    );
    expect(dispenseItems.rowCount).toBe(1);
    expect(Number(dispenseItems.rows[0].medicine_batch_id)).toBe(batchIds.fefo);
    expect(Number(dispenseItems.rows[0].planned_quantity)).toBe(10);
    expect(dispenseItems.rows[0].dispensed_quantity).toBeNull();

    expect(await prescriptionStatus(rx.prescriptionId)).toBe('READY');
    // Preparation reserves stock, it never deducts it — on_hand only changes at hand-over.
    expect(await batchQty(batchIds.fefo)).toBe(FEFO_BATCH.quantity);
    await expectNoNewStockTx(batchIds.fefo);

    // Re-reading the preparation context keeps the same FEFO batch and shows the line as prepared.
    const rereadResponse = await api.get(
      `/api/v1/pharmacy/prescriptions/${rx.prescriptionCode}/prepare`,
      { headers: authHeader(pharmacy) },
    );
    expect(rereadResponse.status(), await safeText(rereadResponse)).toBe(200);
    const reread = (await rereadResponse.json()) as PrepareContext;
    const rereadLine = reread.items.find((i) => i.id === item.prescriptionItemId);
    expect(rereadLine!.selectedBatchId).toBe(batchIds.fefo);
    expect(rereadLine!.isPrepared).toBe(true);
  });

  test('21 no partial dispensing: one short line blocks every line of the prescription', async () => {
    const rx = case21;
    const med1StockBefore = await batchQty(MED_001.batchId);
    const med2StockBefore = await batchQty(MED_002.batchId);

    // New dispense flow: collection precedes preparation.
    await markFeePaid(pool, { visitCode: rx.visitCode });

    const med1Item = rx.items.find((i) => i.medicineId === MED_001.id)!;
    const med2Item = rx.items.find((i) => i.medicineId === MED_002.id)!;
    expect(med1Item.quantity).toBe(5);
    expect(med2Item.quantity).toBe(500);
    expect(med2StockBefore).toBeLessThan(med2Item.quantity);

    // Med-1 is fully available, med-2 is short: prepare must reject the whole prescription.
    const prepare = await api.post(`/api/v1/pharmacy/prescriptions/${rx.prescriptionCode}/prepare`, {
      headers: authHeader(pharmacy),
      data: {
        items: [
          {
            prescriptionItemId: med1Item.prescriptionItemId,
            medicineBatchId: MED_001.batchId,
            pickedQuantity: med1Item.quantity,
          },
          {
            prescriptionItemId: med2Item.prescriptionItemId,
            medicineBatchId: MED_002.batchId,
            pickedQuantity: med2Item.quantity,
          },
        ],
        notes: 'BF03-21 multi-line shortage attempt',
      },
    });

    expect(prepare.status(), await safeText(prepare)).toBe(409);
    const prepareDetail = await failureDetail(prepare);
    expect(prepareDetail).toContain('không đủ tồn kho khả dụng');
    expect(prepareDetail).toContain('Simethicone');

    // BR-BF03-03 all-or-nothing: the available line is not prepared either.
    expect(await countRows('medicine_stock_reservations', rx.prescriptionId)).toBe(0);
    expect(await countRows('medication_dispenses', rx.prescriptionId)).toBe(0);
    expect(await countRows('dispense_items', rx.prescriptionId)).toBe(0);
    expect(await batchQty(MED_001.batchId)).toBe(med1StockBefore);
    expect(await batchQty(MED_002.batchId)).toBe(med2StockBefore);
    await expectNoNewStockTx(MED_001.batchId);
    await expectNoNewStockTx(MED_002.batchId);
    expect(await prescriptionStatus(rx.prescriptionId)).toBe('ISSUED');

    // The hand-over API rejects the same prescription: preparation never succeeded, so no line is
    // dispensed and no stock is moved.
    const dispense = await api.post(`/api/v1/pharmacy/prescriptions/${rx.prescriptionCode}/dispense`, {
      headers: authHeader(pharmacy),
      data: dispensePayload(rx, 'bf03-21-no-partial', []),
    });

    expect(dispense.status(), await safeText(dispense)).toBe(409);
    expect(await failureDetail(dispense)).toContain('[PRESCRIPTION_NOT_PREPARED]');

    expect(await batchQty(MED_001.batchId)).toBe(med1StockBefore);
    expect(await batchQty(MED_002.batchId)).toBe(med2StockBefore);
    expect(await countRows('medication_dispenses', rx.prescriptionId)).toBe(0);
    expect(await countRows('dispense_items', rx.prescriptionId)).toBe(0);
    await expectNoNewStockTx(MED_001.batchId);
    await expectNoNewStockTx(MED_002.batchId);
    expect(await prescriptionStatus(rx.prescriptionId)).toBe('ISSUED');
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
    return { accessToken: body.accessToken, user: body.user };
  }

  async function expectOk(response: APIResponse, label: string): Promise<void> {
    if (!response.ok()) {
      throw new Error(`${label} failed (${response.status()}): ${await response.text()}`);
    }
  }

  async function insertBatch(
    medicineId: number,
    batchNumber: string,
    expiryDate: string,
    quantity: number,
    isBlocked: boolean,
  ): Promise<number> {
    const result = await pool.query<{ id: string }>(
      `INSERT INTO medicine_batches
         (medicine_id, batch_number, received_at, expiry_date, quantity_on_hand, is_blocked)
       VALUES ($1, $2, '2026-10-01 08:00:00', $3::date, $4, $5)
       RETURNING id`,
      [medicineId, batchNumber, expiryDate, quantity, isBlocked],
    );
    return Number(result.rows[0].id);
  }

  async function batchQty(batchId: number): Promise<number> {
    const row = await pool.query<{ quantity_on_hand: string }>(
      `SELECT quantity_on_hand FROM medicine_batches WHERE id = $1`,
      [batchId],
    );
    return Number(row.rows[0]?.quantity_on_hand ?? 0);
  }

  async function prescriptionStatus(prescriptionId: number): Promise<string | null> {
    const row = await pool.query<{ status: string | null }>(
      `SELECT status FROM prescriptions WHERE id = $1`,
      [prescriptionId],
    );
    return row.rows[0]?.status ?? null;
  }

  async function countRows(table: string, prescriptionId: number): Promise<number> {
    const filter: Record<string, string> = {
      medicine_stock_reservations: 'prescription_id = $1',
      medication_dispenses: 'prescription_id = $1',
      dispense_items:
        'dispense_id IN (SELECT md.id FROM medication_dispenses md WHERE md.prescription_id = $1)',
    };
    const predicate = filter[table];
    if (!predicate) {
      throw new Error(`countRows: unsupported table ${table}`);
    }
    const row = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM ${table} WHERE ${predicate}`,
      [prescriptionId],
    );
    return Number(row.rows[0]?.count ?? 0);
  }

  async function countStockTransactions(batchId: number): Promise<number> {
    const row = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM stock_transactions WHERE medicine_batch_id = $1`,
      [batchId],
    );
    return Number(row.rows[0]?.count ?? 0);
  }

  async function expectNoNewStockTx(batchId: number): Promise<void> {
    expect(
      await countStockTransactions(batchId),
      `no stock transaction may be written for batch ${batchId}`,
    ).toBe(stockTxBaseline.get(batchId) ?? 0);
  }

  function authHeader(session: Session) {
    return { Authorization: `Bearer ${session.accessToken}` };
  }

  /**
   * `notes` is deliberately optional: PrepareMedicinesService treats request notes as the FEFO
   * override reason (`OverrideReason ?? request.Notes`), so a note on a non-FEFO batch would make
   * the deviation legal. Rejected-attempt calls pass no notes.
   */
  function postPrepare(
    rx: SeededCase,
    batchId: number,
    quantity: number,
    notes?: string,
  ): Promise<APIResponse> {
    return api.post(`/api/v1/pharmacy/prescriptions/${rx.prescriptionCode}/prepare`, {
      headers: authHeader(pharmacy),
      data: {
        items: [
          {
            prescriptionItemId: rx.items[0].prescriptionItemId,
            medicineBatchId: batchId,
            pickedQuantity: quantity,
          },
        ],
        ...(notes ? { notes } : {}),
      },
    });
  }

  function dispensePayload(
    rx: SeededCase,
    idempotencyKey: string,
    items: Array<{ prescriptionItemId: number; medicineBatchId: number; dispensedQuantity: number }>,
  ) {
    return {
      prescriptionIdOrCode: rx.prescriptionCode,
      receiverName: 'Nguyễn Văn An (Chính chủ người bệnh)',
      relationship: 'Bản thân',
      isIdentityVerified: true,
      checksConfirmed: true,
      idempotencyKey,
      items,
    };
  }

  /**
   * Error responses are JSON with Unicode escapes, so the Vietnamese message can only be compared
   * after decoding: the middleware serialises `detail` (camelCase) on every ProblemDetails.
   */
  async function failureDetail(response: APIResponse): Promise<string> {
    try {
      const body = (await response.json()) as { detail?: string; Detail?: string };
      return body.detail ?? body.Detail ?? '';
    } catch {
      return '';
    }
  }

  async function safeText(response: APIResponse): Promise<string> {
    try {
      return await response.text();
    } catch {
      return '<no body>';
    }
  }

  /**
   * Builds a complete issued prescription through the real API (same chain as DEMO-06):
   * walk-in -> exam fee -> call-next at doctor point 1 -> open -> clinical exam -> diagnosis ->
   * issued prescription -> complete visit (frees the queue point for the next walk-in).
   */
  async function seedIssuedPrescription(
    label: string,
    lines: Array<{ medicineCode: string; quantity: number }>,
  ): Promise<SeededCase> {
    const walkIn = await api.post('/api/v1/reception/visits/walk-in', {
      headers: authHeader(reception),
      data: {
        PatientCode: E2E_PATIENT_CODE,
        DepartmentId: E2E_DEPARTMENT_ID,
        ServiceId: E2E_SERVICE_ID,
        ReasonForVisit: `Đau thượng vị — BF03 ${label}`,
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
    const visitId = created.visitId;
    const visitCode = created.visitCode;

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
            medicineCode: line.medicineCode,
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
    }>(
      `SELECT id, medicine_id, prescribed_quantity
         FROM prescription_items
        WHERE prescription_id = $1
        ORDER BY id`,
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
        quantity: Number(row.prescribed_quantity),
      })),
    };
  }

  async function cleanupOwnData(): Promise<void> {
    const visits = [case16, case17, case21].filter((c): c is SeededCase => !!c);
    if (visits.length === 0 && Object.keys(batchIds).length === 0) {
      return;
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      for (const rx of visits) {
        const cleanupStatements = [
          `DELETE FROM stock_transactions
            WHERE dispense_item_id IN (
              SELECT di.id FROM dispense_items di
              JOIN medication_dispenses md ON md.id = di.dispense_id
              WHERE md.prescription_id = $1)`,
          `DELETE FROM dispense_items
            WHERE dispense_id IN (SELECT md.id FROM medication_dispenses md WHERE md.prescription_id = $1)`,
          `DELETE FROM medication_dispenses WHERE prescription_id = $1`,
          `DELETE FROM payment_allocations WHERE visit_id = $1`,
          `DELETE FROM payments WHERE visit_id = $1`,
          `DELETE FROM clinical_session_recovery_requests WHERE visit_id = $1`,
          `DELETE FROM payment_enrollment_intents
            WHERE queue_entry_id IN (SELECT id FROM queue_entries WHERE visit_id = $1)`,
          `UPDATE queue_fairness_states
              SET last_started_queue_entry_id = NULL
            WHERE last_started_queue_entry_id IN (SELECT id FROM queue_entries WHERE visit_id = $1)`,
          `DELETE FROM queue_entries WHERE visit_id = $1`,
          `DELETE FROM visit_charges WHERE visit_id = $1`,
          `DELETE FROM prescription_items
            WHERE prescription_id IN (SELECT id FROM prescriptions WHERE visit_id = $1)`,
          `DELETE FROM prescriptions WHERE visit_id = $1`,
          `DELETE FROM medical_record_revisions
            WHERE medical_record_id IN (SELECT id FROM medical_records WHERE visit_id = $1)`,
          `DELETE FROM visit_diagnoses WHERE visit_id = $1`,
          `DELETE FROM medical_records WHERE visit_id = $1`,
          `DELETE FROM clinical_addenda WHERE visit_id = $1`,
          `DELETE FROM visit_return_schedules WHERE visit_id = $1`,
          `DELETE FROM notifications WHERE visit_id = $1`,
          `DELETE FROM visits WHERE id = $1`,
        ];

        for (const sql of cleanupStatements) {
          await client.query('SAVEPOINT cleanup_stmt');
          try {
            await client.query(sql, [rx.visitId]);
            await client.query('RELEASE SAVEPOINT cleanup_stmt');
          } catch {
            await client.query('ROLLBACK TO SAVEPOINT cleanup_stmt');
          }
        }
      }

      await client.query(`DELETE FROM medicine_batches WHERE batch_number LIKE 'BF03-%'`);

      await client.query('COMMIT');
    } catch {
      await client.query('ROLLBACK');
    } finally {
      client.release();
    }
  }
});

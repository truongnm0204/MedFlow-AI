import { expect, test, type APIResponse, type Page } from '@playwright/test';
import { request as playwrightRequest, type APIRequestContext } from '@playwright/test';
import type { Pool } from 'pg';

import { closeE2EPool, createE2EPool, markFeePaid } from '../fixtures/db';

/**
 * DEMO-06 — doctor prescribes → prescription billed → (simulated) payment → pharmacy dispenses.
 *
 * Scope decisions:
 *  - Backstage setup (walk-in registration, exam-fee payment, queue call, opening the clinical
 *    session, clinical exam and ICD-10 diagnosis) goes through the real HTTP API. DEMO-06 focuses on
 *    the prescription/medicine-bill/dispensing hand-off, not on re-proving DEMO-01/03/04.
 *  - The doctor's prescription form and the pharmacy hand-over screen are driven through the UI.
 *  - Payment is simulated through `fixtures/db.ts` `markFeePaid()` (no SePay/VietQR in e2e).
 *  - Selectors: the doctor/prescription pages have no data-testid for medicine lines, and the
 *    pharmacy feature has no data-testid at all. Locators are the verified labels in
 *    `doctor-create-prescription-page.tsx` / `dispense-confirm-page.tsx`.
 *
 * Prerequisites: `medflow_e2e` is built, backend is on localhost:5168 with DemoClock enabled,
 * frontend dev server is on localhost:5173. Playwright starts neither server.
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
const E2E_MEDICINE_CODE = 'MED-001';
const E2E_MEDICINE_ID = 1;
const E2E_MEDICINE_BATCH_ID = 1;
const E2E_MEDICINE_PRICE = 15_000;
const E2E_PRESCRIBED_QUANTITY = 10;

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
  user: LoginResponse['user'];
}

interface WalkInVisitResponse {
  visitId: number;
  visitCode: string;
}

interface DispenseContext {
  prescriptionId: number;
  rxCode: string;
  visitCode: string;
  paymentStatus: string;
  canDispense: boolean;
  disabledReason: string | null;
  dispenseStatus: string;
  medications: Array<{
    id: string;
    prescriptionItemId: number;
    batchId: number | null;
    prescribedQuantity: number;
    dispensedQuantity: number;
  }>;
  checks: Array<{ id: string; label: string; checked: boolean }>;
}

interface DispenseResult {
  dispenseCode: string;
  status: string;
}

interface BatchStockRow {
  id: number;
  quantity_on_hand: string;
}

test.describe.configure({ mode: 'serial' });

test.describe('DEMO-06 — prescribe → pay → dispense', () => {
  let pool: Pool;
  let api: APIRequestContext;
  let reception: Session;
  let doctor: Session;
  let pharmacy: Session;

  let visitId = 0;
  let visitCode = '';
  let prescriptionId = 0;
  let prescriptionCode = '';
  let medicineChargeId = 0;
  let dispenseIdempotencyKey = '';
  let insertedMedicinePriceId: number | null = null;
  let initialBatchOnHand = 0;

  test.beforeAll(async () => {
    pool = createE2EPool();
    api = await playwrightRequest.newContext({ baseURL: API_URL });

    reception = await login(RECEPTION_EMAIL);
    doctor = await login(DOCTOR_EMAIL);
    pharmacy = await login(PHARMACY_EMAIL);

    // The seed ships medicines/batches without `medicine_prices`; without an effective price the
    // issue step creates no medicine charge and the pay-before-dispense gate cannot be exercised.
    const price = await pool.query<{ id: string }>(
      `SELECT id FROM medicine_prices
        WHERE hospital_id = 1 AND medicine_id = $1
        ORDER BY effective_from DESC, id DESC
        LIMIT 1`,
      [E2E_MEDICINE_ID],
    );
    if (price.rowCount === 0) {
      const inserted = await pool.query<{ id: string }>(
        `INSERT INTO medicine_prices
           (hospital_id, medicine_id, price_amount, effective_from, effective_to,
            decision_number, applied_by, note, created_at)
         VALUES (1, $1, $2, '2026-01-01 00:00:00', NULL, 'E2E-DEMO06', 'E2E', 'e2e DEMO-06 fixture', now())
         RETURNING id`,
        [E2E_MEDICINE_ID, E2E_MEDICINE_PRICE],
      );
      insertedMedicinePriceId = Number(inserted.rows[0].id);
    }

    const batch = await pool.query<{ quantity_on_hand: string }>(
      `SELECT quantity_on_hand FROM medicine_batches WHERE id = $1`,
      [E2E_MEDICINE_BATCH_ID],
    );
    initialBatchOnHand = Number(batch.rows[0]?.quantity_on_hand ?? 0);

    // 1. Walk-in visit at reception, already routed to doctor 1 / room 1.
    const walkIn = await api.post('/api/v1/reception/visits/walk-in', {
      headers: authHeader(reception),
      data: {
        PatientCode: E2E_PATIENT_CODE,
        DepartmentId: E2E_DEPARTMENT_ID,
        ServiceId: E2E_SERVICE_ID,
        ReasonForVisit: 'Đau thượng vị kéo dài 3 ngày',
        Priority: 'NORMAL',
        PaymentMethod: 'CASHIER',
        IsIdentityVerified: true,
        DoctorId: E2E_DOCTOR_ID,
        ExaminationRoomId: E2E_ROOM_ID,
      },
    });
    if (walkIn.status() !== 201) {
      throw new Error(`Walk-in creation failed (${walkIn.status()}): ${await walkIn.text()}`);
    }
    const created = (await walkIn.json()) as WalkInVisitResponse;
    visitId = created.visitId;
    visitCode = created.visitCode;

    // 2. Settle the examination fee (simulated payment) so the doctor can be called.
    const examPayment = await markFeePaid(pool, { visitCode });
    if (examPayment.amount <= 0) {
      throw new Error(`Expected an unpaid examination charge for ${visitCode}.`);
    }

    // 3. Reception calls the walk-in at doctor 1's service point.
    const called = await api.post(
      `/api/v1/queue/service-points/${E2E_QUEUE_SERVICE_POINT_ID}/call-next`,
      { headers: authHeader(reception), data: {} },
    );
    if (called.status() !== 200) {
      throw new Error(`Call-next failed (${called.status()}): ${await called.text()}`);
    }
    const calledBody = (await called.json()) as { calledEntry?: { visitCode?: string } };
    if (calledBody.calledEntry?.visitCode !== visitCode) {
      throw new Error(
        `Call-next returned ${calledBody.calledEntry?.visitCode ?? 'no entry'}, expected ${visitCode}. ` +
          'The queue was not empty; rerun on a fresh medflow_e2e database.',
      );
    }

    // 4. Doctor opens the session and records the clinical exam + primary diagnosis.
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
  });

  test.afterAll(async () => {
    try {
      await cleanupOwnData();
    } finally {
      await api?.dispose();
      await closeE2EPool(pool);
    }
  });

  test('edge: a prescription with no medication lines is rejected', async () => {
    const response = await api.put(`/api/v1/doctor/consultation/${visitCode}/prescription`, {
      headers: authHeader(doctor),
      data: { items: [], fulfillmentChoice: 'HOSPITAL' },
    });

    expect(response.status()).toBe(400);
    const body = (await response.json()) as { detail?: string };
    expect(body.detail).toBe('Đơn thuốc phải có ít nhất một thuốc.');

    // The rejected request must not leave a draft behind.
    const drafts = await pool.query(
      `SELECT 1 FROM prescriptions WHERE visit_id = $1`,
      [visitId],
    );
    expect(drafts.rowCount).toBe(0);
  });

  test('doctor writes a 1-line prescription; visit completion issues it and bills the medicine', async ({
    page,
  }) => {
    await attachSession(page, doctor);
    await page.goto(`/doctor/consultation/${visitCode}/prescription`);

    await expect(
      page.getByRole('heading', { name: /Kê đơn thuốc ngoại trú \(SCR-RX-01\)/ }),
    ).toBeVisible();
    await expect(page.getByText(`${visitCode}`).first()).toBeVisible();
    await expect(page.getByText('K29.5 — Viêm dạ dày mạn tính')).toBeVisible();

    // Medicine line 1 — labels come from the verified prescription form.
    await page.getByLabel('Mã thuốc dòng 1').fill(E2E_MEDICINE_CODE);
    await page.getByLabel('Số lượng dòng 1').fill(String(E2E_PRESCRIBED_QUANTITY));
    await page
      .getByLabel('Lịch dùng dòng 1')
      .fill('Uống 1 viên x 2 lần/ngày sau ăn sáng và tối');

    const saveResponse = page.waitForResponse(
      (res) =>
        res.url().includes(`/api/v1/doctor/consultation/${visitCode}/prescription`) &&
        res.request().method() === 'PUT' &&
        res.status() === 200,
    );
    await page.getByRole('button', { name: 'Lưu đơn nháp' }).click();
    const saved = (await (await saveResponse).json()) as {
      clinicalContext: {
        prescriptionSummary: {
          latestPrescriptionCode: string | null;
          latestPrescriptionStatus: string | null;
          itemCount: number;
        };
      };
    };

    prescriptionCode = saved.clinicalContext.prescriptionSummary.latestPrescriptionCode ?? '';
    expect(prescriptionCode).toMatch(/^RX-\d{6}-\d{4}$/);
    expect(saved.clinicalContext.prescriptionSummary.latestPrescriptionStatus).toBe('DRAFT');
    expect(saved.clinicalContext.prescriptionSummary.itemCount).toBe(1);

    await expect(page.getByText(/Đã lưu đơn nháp/)).toContainText(prescriptionCode);
    await expect(page.getByText('DRAFT', { exact: true })).toBeVisible();

    // UC38 completes the visit and issues the draft → MEDICINE charges are materialised.
    const completed = await api.post(`/api/v1/doctor/consultation/${visitCode}/complete`, {
      headers: authHeader(doctor),
      data: {
        clinicalConclusion: 'Viêm dạ dày mạn tính, điều trị ức chế bơm proton',
        dischargeInstructions: 'Uống thuốc đúng liều, ăn đúng giờ',
        confirmNoPrescription: false,
      },
    });
    await expectOk(completed, 'complete visit');
    const completedBody = (await completed.json()) as {
      visit: { status: string };
      clinicalContext: {
        prescriptionSummary: { latestPrescriptionStatus: string | null };
      };
    };
    expect(completedBody.visit.status).toBe('COMPLETED');
    expect(completedBody.clinicalContext.prescriptionSummary.latestPrescriptionStatus).toBe(
      'ISSUED',
    );

    const rx = await pool.query<{ id: string; status: string }>(
      `SELECT id, status FROM prescriptions WHERE prescription_code = $1`,
      [prescriptionCode],
    );
    expect(rx.rowCount).toBe(1);
    prescriptionId = Number(rx.rows[0].id);
    expect(rx.rows[0].status).toBe('ISSUED');

    const charges = await pool.query<{
      id: string;
      charge_type: string;
      status: string;
      unit_price: string;
      quantity: string;
    }>(
      `SELECT id, charge_type, status, unit_price, quantity
         FROM visit_charges
        WHERE visit_id = $1 AND prescription_id = $2
        ORDER BY id`,
      [visitId, prescriptionId],
    );
    expect(charges.rowCount).toBe(1);
    expect(charges.rows[0].charge_type).toBe('MEDICINE');
    expect(charges.rows[0].status).toBe('ACTIVE');
    expect(Number(charges.rows[0].quantity)).toBe(E2E_PRESCRIBED_QUANTITY);
    expect(Number(charges.rows[0].unit_price)).toBe(
      E2E_MEDICINE_PRICE * E2E_PRESCRIBED_QUANTITY,
    );
    medicineChargeId = Number(charges.rows[0].id);
  });

  test('edge: pharmacy cannot dispense before the medicine bill is paid', async ({ page }) => {
    await attachSession(page, pharmacy);
    await page.goto(`/pharmacy/prescriptions/${prescriptionCode}/dispense`);

    await expect(
      page.getByRole('heading', { name: /SCR-PHA-03: Xác nhận Bàn giao Thuốc/ }),
    ).toBeVisible();
    await expect(page.getByText('Chưa thanh toán tiền thuốc')).toBeVisible();
    await expect(
      page.getByRole('button', { name: /Xác nhận Hoàn tất Bàn giao/ }),
    ).toBeDisabled();
    await expect(page.getByText('Chờ thanh toán')).toBeVisible();

    const context = await getDispenseContext();
    expect(context.canDispense).toBe(false);
    expect(context.paymentStatus).toBe('PENDING');
    expect(context.disabledReason).toContain('[MEDICINE_PAYMENT_REQUIRED]');

    // The same gate is enforced server-side, not only by the disabled button.
    const blocked = await api.post(
      `/api/v1/pharmacy/prescriptions/${prescriptionCode}/dispense`,
      {
        headers: authHeader(pharmacy),
        data: dispensePayload(context, 'demo06-unpaid-attempt'),
      },
    );
    expect(blocked.status()).toBe(409);
    const blockedBody = (await blocked.json()) as { detail?: string };
    expect(blockedBody.detail).toContain('[MEDICINE_PAYMENT_REQUIRED]');

    const rx = await pool.query<{ status: string }>(
      `SELECT status FROM prescriptions WHERE id = $1`,
      [prescriptionId],
    );
    expect(rx.rows[0].status).toBe('ISSUED');
  });

  test('happy: simulated payment unlocks dispensing; stock is deducted and status becomes DISPENSED', async ({
    page,
  }) => {
    const payment = await markFeePaid(pool, { visitCode });
    expect(payment.chargeIds).toContain(medicineChargeId);
    expect(payment.amount).toBe(E2E_MEDICINE_PRICE * E2E_PRESCRIBED_QUANTITY);

    await attachSession(page, pharmacy);
    await page.goto(`/pharmacy/prescriptions/${prescriptionCode}/dispense`);

    await expect(page.getByText('Chưa thanh toán tiền thuốc')).toHaveCount(0);
    await expect(page.getByText('Chờ thanh toán')).toHaveCount(0);
    const confirmButton = page.getByRole('button', {
      name: /Xác nhận Hoàn tất Bàn giao/,
    });
    await expect(confirmButton).toBeEnabled();

    // Identity + mandatory GPP hand-over checklist.
    await page.getByRole('checkbox', { name: /ĐÃ ĐỐI CHIẾU TRÙNG KHỚP/ }).check();
    await page.getByRole('checkbox', { name: /^1\. Đã đối chiếu/ }).check();
    await page.getByRole('checkbox', { name: /^2\. Người nhận thuốc đã nghe rõ/ }).check();
    await page.getByRole('checkbox', { name: /^3\. Đã kiểm tra niêm phong/ }).check();

    const dispenseRequest = page.waitForRequest(
      (req) =>
        req.url().includes(`/api/v1/pharmacy/prescriptions/${prescriptionCode}/dispense`) &&
        req.method() === 'POST',
    );
    const dispenseResponse = page.waitForResponse(
      (res) =>
        res.url().includes(`/api/v1/pharmacy/prescriptions/${prescriptionCode}/dispense`) &&
        res.request().method() === 'POST' &&
        res.status() === 200,
    );
    await confirmButton.click();

    const requestBody = (await (await dispenseRequest).postDataJSON()) as {
      idempotencyKey?: string;
    };
    dispenseIdempotencyKey = requestBody.idempotencyKey ?? '';
    expect(dispenseIdempotencyKey.length).toBeGreaterThan(0);

    const result = (await (await dispenseResponse).json()) as DispenseResult;
    expect(result.dispenseCode).toMatch(/^DISP-/);

    await expect(
      page.getByRole('status').filter({ hasText: 'Đã hoàn tất bàn giao đơn thuốc' }),
    ).toBeVisible();
    await expect(page.getByText('ĐÃ BÀN GIAO & ĐÓNG CA')).toBeVisible();
    await expect(
      page.getByRole('button', { name: /Đã hoàn tất bàn giao & Đóng lượt \(DISPENSED\)/ }),
    ).toBeDisabled();

    const context = await getDispenseContext();
    expect(context.dispenseStatus).toBe('DISPENSED');
    expect(context.canDispense).toBe(false);

    const rx = await pool.query<{ status: string }>(
      `SELECT status FROM prescriptions WHERE id = $1`,
      [prescriptionId],
    );
    expect(rx.rows[0].status).toBe('DISPENSED');

    const dispense = await pool.query<{
      id: string;
      status: string;
      dispensed_by_staff_id: string | null;
      dispensed_at: string | null;
    }>(
      `SELECT id, status, dispensed_by_staff_id, dispensed_at
         FROM medication_dispenses
        WHERE prescription_id = $1`,
      [prescriptionId],
    );
    expect(dispense.rowCount).toBe(1);
    expect(dispense.rows[0].status).toBe('DISPENSED');
    expect(dispense.rows[0].dispensed_by_staff_id).not.toBeNull();
    expect(dispense.rows[0].dispensed_at).not.toBeNull();
    // The receipt code is derived (`DISP-yyyy-MMdd-<dispenseId>`), not stored on the row.
    expect(result.dispenseCode).toMatch(/^DISP-\d{4}-\d{4}-\d{4}$/);
    expect(result.dispenseCode.endsWith(String(Number(dispense.rows[0].id)).padStart(4, '0'))).toBe(
      true,
    );

    const items = await pool.query<{
      prescription_item_id: string;
      medicine_batch_id: string;
      planned_quantity: string;
      dispensed_quantity: string;
    }>(
      `SELECT prescription_item_id, medicine_batch_id, planned_quantity, dispensed_quantity
         FROM dispense_items
        WHERE dispense_id = $1`,
      [dispense.rows[0].id],
    );
    expect(items.rowCount).toBe(1);
    expect(Number(items.rows[0].medicine_batch_id)).toBe(E2E_MEDICINE_BATCH_ID);
    expect(Number(items.rows[0].planned_quantity)).toBe(E2E_PRESCRIBED_QUANTITY);
    expect(Number(items.rows[0].dispensed_quantity)).toBe(E2E_PRESCRIBED_QUANTITY);

    const stock = await getBatchStock();
    expect(stock).toBe(initialBatchOnHand - E2E_PRESCRIBED_QUANTITY);

    const dispenseItem = await pool.query<{ id: string }>(
      `SELECT id FROM dispense_items WHERE dispense_id = $1`,
      [dispense.rows[0].id],
    );
    const movement = await pool.query<{ quantity_delta: string }>(
      `SELECT quantity_delta
         FROM stock_transactions
        WHERE dispense_item_id = $1
        ORDER BY id DESC
        LIMIT 1`,
      [dispenseItem.rows[0].id],
    );
    expect(movement.rowCount).toBe(1);
    expect(Number(movement.rows[0].quantity_delta)).toBe(-E2E_PRESCRIBED_QUANTITY);
  });

  test('edge: double dispense is blocked; same-idempotency replay is a no-op', async ({ page }) => {
    await attachSession(page, pharmacy);
    await page.goto(`/pharmacy/prescriptions/${prescriptionCode}/dispense`);

    await expect(page.getByText('ĐÃ BÀN GIAO & ĐÓNG CA')).toBeVisible();
    await expect(
      page.getByRole('button', { name: /Đã hoàn tất bàn giao & Đóng lượt \(DISPENSED\)/ }),
    ).toBeDisabled();

    const context = await getDispenseContext();
    expect(context.dispenseStatus).toBe('DISPENSED');
    expect(context.canDispense).toBe(false);

    // Different idempotency key = a genuinely new hand-over attempt → rejected.
    const blocked = await api.post(
      `/api/v1/pharmacy/prescriptions/${prescriptionCode}/dispense`,
      {
        headers: authHeader(pharmacy),
        data: dispensePayload(context, 'demo06-double-dispense'),
      },
    );
    expect(blocked.status()).toBe(409);
    const blockedBody = (await blocked.json()) as { detail?: string };
    expect(blockedBody.detail).toBe('Đơn thuốc đã được hoàn tất cấp phát trước đó.');

    // Same idempotency key = retry of the original commit → returns the same receipt, no re-deduct.
    const replay = await api.post(
      `/api/v1/pharmacy/prescriptions/${prescriptionCode}/dispense`,
      {
        headers: authHeader(pharmacy),
        data: dispensePayload(context, dispenseIdempotencyKey),
      },
    );
    expect(replay.status()).toBe(200);
    const replayBody = (await replay.json()) as DispenseResult;
    expect(replayBody.dispenseCode).toMatch(/^DISP-/);

    const dispenseCount = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM medication_dispenses WHERE prescription_id = $1`,
      [prescriptionId],
    );
    expect(Number(dispenseCount.rows[0].count)).toBe(1);

    const stock = await getBatchStock();
    expect(stock).toBe(initialBatchOnHand - E2E_PRESCRIBED_QUANTITY);

    const rx = await pool.query<{ status: string }>(
      `SELECT status FROM prescriptions WHERE id = $1`,
      [prescriptionId],
    );
    expect(rx.rows[0].status).toBe('DISPENSED');
  });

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

  async function getDispenseContext(): Promise<DispenseContext> {
    const response = await api.get(
      `/api/v1/pharmacy/prescriptions/${prescriptionCode}/dispense`,
      { headers: authHeader(pharmacy) },
    );
    await expectOk(response, 'get dispense context');
    return (await response.json()) as DispenseContext;
  }

  async function getBatchStock(): Promise<number> {
    const row = await pool.query<BatchStockRow>(
      `SELECT id, quantity_on_hand FROM medicine_batches WHERE id = $1`,
      [E2E_MEDICINE_BATCH_ID],
    );
    return Number(row.rows[0]?.quantity_on_hand ?? 0);
  }

  function dispensePayload(context: DispenseContext, idempotencyKey: string) {
    return {
      prescriptionIdOrCode: prescriptionCode,
      receiverName: 'Nguyễn Văn An (Chính chủ người bệnh)',
      relationship: 'Bản thân',
      isIdentityVerified: true,
      checksConfirmed: true,
      idempotencyKey,
      items: context.medications.map((med) => ({
        prescriptionItemId: med.prescriptionItemId,
        medicineBatchId: med.batchId,
        dispensedQuantity: med.dispensedQuantity,
      })),
    };
  }

  async function cleanupOwnData(): Promise<void> {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      if (visitId > 0) {
        // Restore stock consumed by our own dispense rows before deleting them.
        const consumed = await client.query<{ total: string }>(
          `SELECT coalesce(sum(di.dispensed_quantity), 0)::text AS total
             FROM dispense_items di
             JOIN medication_dispenses md ON md.id = di.dispense_id
            WHERE md.prescription_id IN (SELECT id FROM prescriptions WHERE visit_id = $1)`,
          [visitId],
        );
        const restore = Number(consumed.rows[0]?.total ?? 0);
        if (restore > 0) {
          await client.query(
            `UPDATE medicine_batches
                SET quantity_on_hand = quantity_on_hand + $1
              WHERE id = $2`,
            [restore, E2E_MEDICINE_BATCH_ID],
          );
        }

        const cleanupStatements = [
          `DELETE FROM stock_transactions
            WHERE dispense_item_id IN (
              SELECT di.id FROM dispense_items di
              JOIN medication_dispenses md ON md.id = di.dispense_id
              JOIN prescriptions p ON p.id = md.prescription_id
              WHERE p.visit_id = $1)`,
          `DELETE FROM dispense_items
            WHERE dispense_id IN (
              SELECT md.id FROM medication_dispenses md
              JOIN prescriptions p ON p.id = md.prescription_id
              WHERE p.visit_id = $1)`,
          `DELETE FROM medication_dispenses
            WHERE prescription_id IN (SELECT id FROM prescriptions WHERE visit_id = $1)`,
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
            await client.query(sql, [visitId]);
            await client.query('RELEASE SAVEPOINT cleanup_stmt');
          } catch {
            // Optional history tables / FK blockers on older schemas must not abort the whole cleanup.
            await client.query('ROLLBACK TO SAVEPOINT cleanup_stmt');
          }
        }
      }

      if (insertedMedicinePriceId !== null) {
        await client.query(`DELETE FROM medicine_prices WHERE id = $1`, [insertedMedicinePriceId]);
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

function authHeader(session: Session) {
  return { Authorization: `Bearer ${session.accessToken}` };
}

async function expectOk(response: APIResponse, label: string) {
  if (!response.ok()) {
    throw new Error(`${label} failed (${response.status()}): ${await response.text()}`);
  }
}

/**
 * Seeds the same localStorage shape Zustand persist expects (`medflow.auth`) plus the raw token
 * keys read by the axios interceptor (same contract as DEMO-01).
 */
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
      refreshToken: 'e2e-refresh-token',
      user: session.user,
    },
  );
}

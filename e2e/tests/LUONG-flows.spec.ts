import { expect, test, type APIRequestContext, type APIResponse } from '@playwright/test';
import type { Pool } from 'pg';

import { resetDemoClock, setDemoClock } from '../fixtures/clock';
import { closeE2EPool, createE2EPool } from '../fixtures/db';
import {
  ACCOUNTS,
  IDS,
  apiOk,
  assignDiagnosticStaffToAllPoints,
  authHeader,
  deleteAppointmentRows,
  deleteVisitGraph,
  expectSingleCurrentStage,
  getAppointmentJourney,
  getPortalTimeline,
  login,
  newApiContext,
  openPortalTimeline,
  removeStaleByMarker,
  seedVietQrAccountIfMissing,
  stage,
  useSession,
  type Session,
} from '../fixtures/journey';

/**
 * LUONG-flows — the three short complete paths next to the golden path:
 *   B. no CLS -> step 4 jumps straight to conclusion in the same visit (with a prescription);
 *   C. conclusion without a prescription -> step 12;
 *   D. patient refuses hospital medicine ("Không lấy thuốc tại viện") -> NOT_COLLECTED -> step 12.
 *
 * Flow D is expected to fail today: the frontend calls
 * `POST /patients/me/prescriptions/{code}/not-collected`, but no backend route exists. The test
 * is marked test.fail with the GAP reason instead of being weakened.
 */

const MARKER = 'E2E LUONG-FLOWS';
const SLOT_ISO = '2026-12-01 09:00:00';

interface FlowState {
  appointmentId: number;
  visitId: number;
  visitCode: string;
  examChargeId: number;
  prescriptionCode: string;
  prescriptionId: number;
  medicineChargeId: number;
  initialized: boolean;
}

interface ChargesResponse {
  charges: Array<{
    chargeId: number;
    chargeType: string;
    lineSettlementStatus: string;
    unitPrice: number | null;
  }>;
}

let pool: Pool;
let api: APIRequestContext;
let patient: Session;
let reception: Session;
let doctor: Session;
let pharmacy: Session;
let active: FlowState;
let clockMoved = false;

test.describe.configure({ mode: 'serial' });

test.describe('LUONG-flows — short complete outpatient paths (B/C/D)', () => {
  test.beforeAll(async () => {
    pool = createE2EPool();
    api = await newApiContext();
    await assignDiagnosticStaffToAllPoints(pool);
    await seedVietQrAccountIfMissing(pool);
    await removeStaleByMarker(pool, MARKER);
    await setDemoClock('2026-12-01T08:30', api);
    clockMoved = true;

    [patient, reception, doctor, pharmacy] = await Promise.all([
      login(api, ACCOUNTS.patient2),
      login(api, ACCOUNTS.reception),
      login(api, ACCOUNTS.doctor),
      login(api, ACCOUNTS.pharmacy),
    ]);
  });

  test.afterEach(async () => {
    if (!active?.initialized) return;
    try {
      if (active.visitId > 0) await deleteVisitGraph(pool, active.visitId);
      if (active.appointmentId > 0) await deleteAppointmentRows(pool, active.appointmentId);
    } catch (error) {
      console.warn(`LUONG-flows cleanup skipped: ${String(error)}`);
    }
    active.initialized = false;
  });

  test.afterAll(async () => {
    if (pool) {
      await removeStaleByMarker(pool, MARKER);
      await closeE2EPool(pool);
    }
    await api?.dispose();
    if (clockMoved) await resetDemoClock();
  });

  // ---------------------------------------------------------------------------
  // FLOW B — no CLS at step 4 -> step 9 in the same visit, then pharmacy.
  // ---------------------------------------------------------------------------
  test('Luồng B — không CLS: bước 4 sang thẳng kết luận trong cùng lượt rồi hoàn tất', async ({
    page,
  }) => {
    active = await beginVisit('B');
    const { visitCode } = active;

    const noOrders = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM diagnostic_orders WHERE visit_id = $1`,
      [active.visitId],
    );
    expect(Number(noOrders.rows[0].count)).toBe(0);

    const beforeConclusion = await getAppointmentJourney(api, patient, active.appointmentId);
    expect(beforeConclusion?.currentStep).toBe('IN_CONSULTATION');

    await recordDiagnosisAndPrescription(visitCode, { prescribe: true });
    await completeVisit(visitCode, { confirmNoPrescription: false });

    const journey = await getAppointmentJourney(api, patient, active.appointmentId);
    expect(journey?.currentStep).toBe('PRESCRIPTION_PAYMENT_PENDING');

    const timeline = await getPortalTimeline(api, patient, visitCode);
    expectSingleCurrentStage(timeline);
    expect(stage(timeline, 'CLS_PAYMENT').state).toBe('SKIPPED');
    expect(stage(timeline, 'CLS_PAYMENT').note).toContain('Không có chỉ định cận lâm sàng');
    expect(stage(timeline, 'EXAM_1').state).toBe('DONE');
    expect(stage(timeline, 'CONCLUSION_PRESCRIBE').state).toBe('DONE');

    await payMedicineAndDispense();
    const done = await getAppointmentJourney(api, patient, active.appointmentId);
    expect(done?.currentStep).toBe('COMPLETED');

    await useSession(page, patient, '/patient/home');
    await openPortalTimeline(page, visitCode);
    await expect(page.getByText('Hoàn tất').first()).toBeVisible();
  });

  // ---------------------------------------------------------------------------
  // FLOW C — conclusion without prescription -> visit closes at step 12.
  // ---------------------------------------------------------------------------
  test('Luồng C — kết luận không kê đơn: lượt khám đóng ngay, không phát sinh nhà thuốc', async ({
    page,
  }) => {
    active = await beginVisit('C');
    const { visitCode } = active;

    await recordDiagnosisAndPrescription(visitCode, { prescribe: false });
    await completeVisit(visitCode, { confirmNoPrescription: true });

    const visit = await pool.query<{ status: string; completed_at: string | null }>(
      `SELECT status, completed_at FROM visits WHERE id = $1`,
      [active.visitId],
    );
    expect(visit.rows[0].status).toBe('COMPLETED');
    expect(visit.rows[0].completed_at).not.toBeNull();

    const rx = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM prescriptions WHERE visit_id = $1`,
      [active.visitId],
    );
    expect(Number(rx.rows[0].count)).toBe(0);
    const medicine = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM visit_charges
        WHERE visit_id = $1 AND charge_type = 'MEDICINE'`,
      [active.visitId],
    );
    expect(Number(medicine.rows[0].count)).toBe(0);

    const journey = await getAppointmentJourney(api, patient, active.appointmentId);
    expect(journey?.currentStep).toBe('COMPLETED');

    const timeline = await getPortalTimeline(api, patient, visitCode);
    expect(timeline.currentStageCode).toBe('COMPLETED');
    expect(stage(timeline, 'CONCLUSION_PRESCRIBE').note).toContain('Không có đơn thuốc');
    expect(stage(timeline, 'PHARMACY_PAYMENT').state).toBe('SKIPPED');
    expect(stage(timeline, 'PHARMACY_RECEIVE').state).toBe('SKIPPED');
    expect(stage(timeline, 'COMPLETED').state).toBe('DONE');

    await useSession(page, patient, '/patient/home');
    await openPortalTimeline(page, visitCode);
    await expect(page.getByText('Hoàn tất').first()).toBeVisible();
  });

  // ---------------------------------------------------------------------------
  // FLOW D — patient refuses hospital medicine. Backend contract is missing.
  // ---------------------------------------------------------------------------
  test('Luồng D — BN "Không lấy thuốc tại viện" -> NOT_COLLECTED -> đóng lượt', async () => {
    test.fail(
      true,
      'GAP: the patient/pharmacy not-collected endpoints do not exist in this backend; both POST /patients/me/prescriptions/{code}/not-collected and POST /pharmacy/prescriptions/{code}/not-collected return 404, so a prescription can never become NOT_COLLECTED.',
    );
    active = await beginVisit('D');
    const { visitCode } = active;

    await recordDiagnosisAndPrescription(visitCode, { prescribe: true });
    await completeVisit(visitCode, { confirmNoPrescription: false });

    const response = await api.post(
      `/api/v1/patients/me/prescriptions/${active.prescriptionCode}/not-collected`,
      {
        headers: authHeader(patient),
        data: {
          reason: 'Bệnh nhân mua thuốc ngoài theo yêu cầu',
          note: `${MARKER}: không lấy thuốc tại viện`,
        },
      },
    );
    expect(response.status(), await response.text()).toBe(200);
    const body = (await response.json()) as {
      status: string;
      visitStatus: string | null;
      closedAt: string | null;
    };
    expect(body.status).toBe('NOT_COLLECTED');
    expect(body.visitStatus).toBe('COMPLETED');
    expect(body.closedAt).not.toBeNull();

    const pharmacyAttempt = await api.post(
      `/api/v1/pharmacy/prescriptions/${active.prescriptionCode}/not-collected`,
      {
        headers: authHeader(pharmacy),
        data: { reason: 'Bệnh nhân từ chối nhận thuốc tại viện' },
      },
    );
    expect(pharmacyAttempt.status(), await pharmacyAttempt.text()).toBe(200);

    const journey = await getAppointmentJourney(api, patient, active.appointmentId);
    expect(journey?.currentStep).toBe('COMPLETED');
  });

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------

  async function beginVisit(tag: string): Promise<FlowState> {
    const slot = await pool.query<{ id: string }>(
      `SELECT id FROM examination_slots
        WHERE starts_at = $1::timestamp AND doctor_id = $2 AND status = 'OPEN'
        ORDER BY id LIMIT 1`,
      [SLOT_ISO, IDS.examDoctor],
    );
    if (slot.rowCount !== 1) throw new Error(`Seed slot ${SLOT_ISO} is missing.`);

    const appointmentCode = `APT-E2E-LF-${tag}-${Date.now().toString(36).toUpperCase()}`;
    const appointment = await pool.query<{ id: string }>(
      `INSERT INTO appointments
         (appointment_code, patient_id, slot_id, booking_channel, status, booked_at, reason_for_visit)
       VALUES ($1, 2, $2, 'RECEPTION', 'BOOKED', now(), $3)
       RETURNING id`,
      [appointmentCode, Number(slot.rows[0].id), `${MARKER} ${tag}`],
    );
    const appointmentId = Number(appointment.rows[0].id);

    const checkedIn = await api.post(
      `/api/v1/reception/appointments/${appointmentId}/check-in`,
      {
        headers: authHeader(reception),
        data: { isIdentityVerified: true, reasonForVisit: `${MARKER} ${tag}` },
      },
    );
    expect(checkedIn.status(), await checkedIn.text()).toBe(200);
    const checkIn = (await checkedIn.json()) as { visitId: number; visitCode: string };

    const charges = await apiOk<ChargesResponse>(
      api,
      'GET',
      `/api/v1/reception/visits/${checkIn.visitCode}/charges`,
      reception,
    );
    const exam = charges.charges.find((line) => line.chargeType === 'EXAMINATION');
    expect(exam, 'exam charge after check-in').toBeTruthy();
    const cash = await api.post(
      `/api/v1/reception/visits/${checkIn.visitCode}/payments/cash`,
      {
        headers: authHeader(reception),
        data: {
          visitChargeIds: [exam!.chargeId],
          idempotencyKey: `luong-flows-exam-${tag}-${Date.now()}`,
        },
      },
    );
    expect([200, 201], await cash.text()).toContain(cash.status());

    await expectOk(
      await api.post(`/api/v1/queue/service-points/${IDS.examServicePoint}/call-next`, {
        headers: authHeader(reception),
        data: {},
      }),
      'call next',
    );
    await expectOk(
      await api.post(`/api/v1/doctor/consultation/${checkIn.visitCode}/open`, {
        headers: authHeader(doctor),
        data: {},
      }),
      'open consultation',
    );
    await expectOk(
      await api.post(`/api/v1/doctor/consultation/${checkIn.visitCode}/clinical-examination`, {
        headers: authHeader(doctor),
        data: {
          presentingComplaint: 'Đau thượng vị',
          symptomHistory: 'Đau sau ăn',
          bpSystolicMmhg: 120,
          bpDiastolicMmhg: 80,
          pulseBpm: 76,
          temperatureC: 36.7,
          clinicalFindings: 'Bụng mềm, ấn đau nhẹ',
          clinicalConclusion: 'Theo dõi viêm dạ dày',
          isConfirmed: true,
        },
      }),
      'clinical examination',
    );

    return {
      appointmentId,
      visitId: checkIn.visitId,
      visitCode: checkIn.visitCode,
      examChargeId: exam!.chargeId,
      prescriptionCode: '',
      prescriptionId: 0,
      medicineChargeId: 0,
      initialized: true,
    };
  }

  async function recordDiagnosisAndPrescription(
    visitCode: string,
    input: { prescribe: boolean },
  ): Promise<void> {
    await expectOk(
      await api.post(`/api/v1/doctor/consultation/${visitCode}/diagnosis`, {
        headers: authHeader(doctor),
        data: {
          primaryIcd10Code: 'K29.5',
          primaryClinicalDiagnosis: 'Viêm dạ dày mạn tính',
          clinicalConclusion: `${MARKER}: viêm dạ dày mạn tính, không biến chứng`,
          isConfirmed: true,
        },
      }),
      'diagnosis',
    );

    if (!input.prescribe) return;

    const prescription = await api.post(
      `/api/v1/doctor/consultation/${visitCode}/prescriptions`,
      {
        headers: authHeader(doctor),
        data: {
          fulfillmentChoice: 'HOSPITAL',
          items: [
            {
              medicineCode: 'MED-001',
              prescribedQuantity: 10,
              doseScheduleText: 'Uống 1 viên x 2 lần/ngày sau ăn',
            },
          ],
        },
      },
    );
    expect(prescription.status(), await prescription.text()).toBe(200);
    const body = (await prescription.json()) as {
      clinicalContext: {
        prescriptionSummary: { latestPrescriptionCode: string | null };
      };
    };
    active.prescriptionCode =
      body.clinicalContext.prescriptionSummary.latestPrescriptionCode ?? '';
    expect(active.prescriptionCode).toMatch(/^RX-\d{6}-\d{4}$/);
    const rx = await pool.query<{ id: string }>(
      `SELECT id FROM prescriptions WHERE prescription_code = $1`,
      [active.prescriptionCode],
    );
    active.prescriptionId = Number(rx.rows[0].id);
  }

  async function completeVisit(
    visitCode: string,
    input: { confirmNoPrescription: boolean },
  ): Promise<void> {
    const response = await api.post(`/api/v1/doctor/consultation/${visitCode}/complete`, {
      headers: authHeader(doctor),
      data: {
        clinicalConclusion: `${MARKER}: hoàn tất lượt khám`,
        confirmNoPrescription: input.confirmNoPrescription,
      },
    });
    expect(response.status(), await response.text()).toBe(200);

    if (input.confirmNoPrescription) return;
    const medicine = await pool.query<{ id: string }>(
      `SELECT id FROM visit_charges
        WHERE visit_id = $1 AND prescription_id = $2 AND charge_type = 'MEDICINE'
        ORDER BY id LIMIT 1`,
      [active.visitId, active.prescriptionId],
    );
    expect(medicine.rowCount).toBe(1);
    active.medicineChargeId = Number(medicine.rows[0].id);
  }

  async function payMedicineAndDispense(): Promise<void> {
    const cash = await api.post(`/api/v1/pharmacy/visits/${active.visitCode}/payments/cash`, {
      headers: authHeader(pharmacy),
      data: {
        visitChargeIds: [active.medicineChargeId],
        idempotencyKey: `luong-flows-medicine-${Date.now()}`,
      },
    });
    expect([200, 201], await cash.text()).toContain(cash.status());

    const items = await pool.query<{ id: string }>(
      `SELECT id FROM prescription_items WHERE prescription_id = $1 ORDER BY id`,
      [active.prescriptionId],
    );
    await expectOk(
      await api.post(`/api/v1/pharmacy/prescriptions/${active.prescriptionCode}/prepare`, {
        headers: authHeader(pharmacy),
        data: {
          items: items.rows.map((row) => ({
            prescriptionItemId: Number(row.id),
            pickedQuantity: 10,
          })),
        },
      }),
      'prepare medicine',
    );
    const dispense = await api.post(
      `/api/v1/pharmacy/prescriptions/${active.prescriptionCode}/dispense`,
      {
        headers: authHeader(pharmacy),
        data: {
          prescriptionIdOrCode: active.prescriptionCode,
          receiverName: 'Bệnh nhân tự nhận thuốc',
          relationship: 'Bản thân',
          isIdentityVerified: true,
          checksConfirmed: true,
          scannedCode: active.prescriptionCode,
          idempotencyKey: `luong-flows-dispense-${Date.now()}`,
        },
      },
    );
    expect(dispense.status(), await dispense.text()).toBe(200);
  }

  async function expectOk(response: APIResponse, label: string): Promise<void> {
    expect(response.status(), `${label}: ${await response.text()}`).toBe(200);
  }
});

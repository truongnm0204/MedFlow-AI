import { expect, request as playwrightRequest, test, type APIRequestContext } from '@playwright/test';
import type { Pool } from 'pg';

import { resetDemoClock, setDemoClock } from '../fixtures/clock';
import { closeE2EPool, createE2EPool } from '../fixtures/db';

/**
 * B-pricing — examination price frames + doctor-specific prices + booked-price snapshot
 * (B3 / #98, migration 053).
 *
 * Contracts asserted here (re-read from source before asserting):
 *  - PUT /api/v1/admin/examination-services/{idOrCode}/price-range          (Hospital Admin)
 *  - PUT /api/v1/admin/doctors/{doctorIdOrCode}/service-prices              (Hospital Admin)
 *  - GET /api/v1/doctors/{idOrCode}                                         (public catalogue price)
 *  - POST /api/v1/appointments (mode doctor|service) → priceSource + confirmedPriceAmount
 *  - POST /api/v1/reception/appointments/{id}/check-in → visit confirmed price + charge
 *  - POST /api/v1/reception/visits/{visit}/assign-doctor                    (HOSPITAL change)
 *
 * Owner decisions (#98):
 *  1. doctor price must sit inside the service frame (400 otherwise);
 *  2. booking snapshots the price (source SERVICE_DEFAULT | DOCTOR_SERVICE) and later flows
 *     read the snapshot — never re-resolve the current schedule;
 *  3. a service-mode booking keeps the service price when the hospital later assigns a
 *     doctor with a different doctor price;
 *  4. lowering the frame below an existing doctor price is blocked and lists the doctors.
 *
 * One scenario = one freshly reset medflow_e2e DB; the demo clock is pinned to the seeded
 * demo day and only moves forward inside the day.
 */

const API_URL = (process.env.E2E_API_URL ?? 'http://localhost:5168').replace(/\/+$/, '');
const DEMO_PASSWORD = 'Demo@12345';
const REASON_MARKER = 'E2E B-pricing snapshot';

const HOSPITAL_ADMIN_EMAIL = 'hospital_admin01@medflow.test';
const RECEPTION_EMAIL = 'reception01@medflow.test';
const PATIENT01_EMAIL = 'patient01@medflow.test';
const PATIENT02_EMAIL = 'patient02@medflow.test';

const SERVICE_ID = 1; // EX-GI-01, seeded default 200,000
const DOCTOR_A = 1; // DOC-001, seeded doctor price 200,000
const DOCTOR_C = 3; // DOC-003, seeded doctor price 200,000 for service 1
const PATIENT01 = '1';
const PATIENT02 = '2';
const PATIENT03 = '3';
const PATIENT04 = '4';

const FRAME_MIN = 100000;
const FRAME_MAX = 500000;
const DOCTOR_PRICE_A = 300000;
const DOCTOR_PRICE_C = 250000;
const NEW_SERVICE_PRICE = 250000;

interface LoginResponse {
  accessToken: string;
  user: { id: number; email: string; roles: string[]; patientCode: string | null };
}

interface ProblemDetailsBody {
  status?: number;
  detail?: string;
  code?: string;
}

interface CreateAppointmentResponse {
  appointmentId: string;
  appointmentCode: string;
  priceSource: string | null;
  confirmedPriceAmount: number | null;
}

interface CheckInResponse {
  visitId: number;
  visitCode: string;
}

interface DoctorDetailResponse {
  id: string;
  doctorCode: string;
  price: number | null;
  priceSource: string | null;
}

interface PriceRangeResponse {
  serviceId: number;
  minPrice: number | null;
  maxPrice: number | null;
  hasActiveRange: boolean;
}

interface AppointmentSnapshotRow {
  quoted_price_amount: string | null;
  quoted_price_source: string | null;
  quoted_price_mode: string | null;
  quoted_price_doctor_id: string | null;
}

interface VisitPriceRow {
  confirmed_price_amount: string | null;
  confirmed_price_source: string | null;
  charge_amount: string | null;
  charge_price_source: string | null;
  visit_status: string;
}

let pool: Pool;
let api: APIRequestContext;
let admin: LoginResponse;
let reception: LoginResponse;
let patient01: LoginResponse;
let patient02: LoginResponse;

const createdAppointmentIds: number[] = [];
let demoDate: string;

let appointmentDoctorA: CreateAppointmentResponse;
let appointmentDoctorC: CreateAppointmentResponse;
let appointmentServiceMode: CreateAppointmentResponse;
let appointmentNonRetroactive: CreateAppointmentResponse;

test.describe.configure({ mode: 'serial' });

test.describe('B-pricing — frame, doctor prices, confirmed-price snapshot', () => {
  test.beforeAll(async () => {
    pool = createE2EPool();
    api = await playwrightRequest.newContext({ baseURL: API_URL });

    // The seeded demo day owns the full doctor/slot matrix (12-02+ is generator-filled and has
    // no doctor-specific slots), so pin the business date explicitly instead of using realtoday.
    demoDate = '2026-12-01';

    [admin, reception, patient01, patient02] = await Promise.all([
      login(HOSPITAL_ADMIN_EMAIL),
      login(RECEPTION_EMAIL),
      login(PATIENT01_EMAIL),
      login(PATIENT02_EMAIL),
    ]);

    // Pin the business day and a known frame far wider than every seeded price.
    const clockResponse = await setDemoClock(`${demoDate}T08:30`);
    expect(clockResponse.status).toBe(200);
    await setPriceRange(FRAME_MIN, FRAME_MAX);

    await setDoctorPrice(DOCTOR_A, DOCTOR_PRICE_A);

    // 1. doctor-mode booking at the doctor price, money snapshot in the appointment row.
    appointmentDoctorA = await bookAsDoctor(patient01, PATIENT01, DOCTOR_A, await slotAt(DOCTOR_A, '13:30'));
    createdAppointmentIds.push(Number(appointmentDoctorA.appointmentId));
    expect(appointmentDoctorA.priceSource).toBe('DOCTOR_SERVICE');
    expect(Number(appointmentDoctorA.confirmedPriceAmount)).toBe(DOCTOR_PRICE_A);

    // 3. doctor C has no effective doctor price for service 1 → service default.
    await pool.query(
      `UPDATE doctor_service_prices
          SET effective_to = $2::timestamp
        WHERE doctor_id = $1 AND service_id = $3 AND effective_to IS NULL`,
      [DOCTOR_C, `${demoDate} 00:00:00`, SERVICE_ID],
    );
    appointmentDoctorC = await bookAsDoctor(
      patient02,
      PATIENT02,
      DOCTOR_C,
      await slotAt(DOCTOR_C, '13:30'),
    );
    createdAppointmentIds.push(Number(appointmentDoctorC.appointmentId));
    expect(appointmentDoctorC.priceSource).toBe('SERVICE_DEFAULT');
    expect(Number(appointmentDoctorC.confirmedPriceAmount)).toBe(200000);

    // 4. service-mode booking (no doctor chosen) → service default snapshot.
    appointmentServiceMode = await bookAsService(
      patient01,
      PATIENT03,
      await slotAt(DOCTOR_A, '14:00'),
    );
    createdAppointmentIds.push(Number(appointmentServiceMode.appointmentId));
    expect(appointmentServiceMode.priceSource).toBe('SERVICE_DEFAULT');
    expect(Number(appointmentServiceMode.confirmedPriceAmount)).toBe(200000);

    // 5. book at doctor A's price before the service price list changes.
    appointmentNonRetroactive = await bookAsDoctor(
      patient02,
      PATIENT04,
      DOCTOR_A,
      await slotAt(DOCTOR_A, '14:30'),
    );
    createdAppointmentIds.push(Number(appointmentNonRetroactive.appointmentId));
    expect(appointmentNonRetroactive.priceSource).toBe('DOCTOR_SERVICE');
    expect(Number(appointmentNonRetroactive.confirmedPriceAmount)).toBe(DOCTOR_PRICE_A);
  });

  test.afterAll(async () => {
    try {
      await resetDemoClock(api);
    } finally {
      await closeE2EPool(pool);
      await api.dispose();
    }
  });

  test('1. in-frame doctor price is quoted, shown to the patient and snapshotted', async () => {
    const snapshot = await getAppointmentSnapshot(appointmentDoctorA.appointmentId);
    expect(Number(snapshot.quoted_price_amount)).toBe(DOCTOR_PRICE_A);
    expect(snapshot.quoted_price_source).toBe('DOCTOR_SERVICE');
    expect(snapshot.quoted_price_mode).toBe('DOCTOR');
    expect(Number(snapshot.quoted_price_doctor_id)).toBe(DOCTOR_A);

    // Patient-facing catalogue read resolves doctor+service price, not the service default.
    const doctor = await getDoctor(DOCTOR_A);
    expect(Number(doctor.price)).toBe(DOCTOR_PRICE_A);
    expect(doctor.priceSource).toBe('DOCTOR_SERVICE');
  });

  test('2. doctor price outside the frame is rejected and not saved', async () => {
    const response = await api.put(
      `/api/v1/admin/doctors/${DOCTOR_A}/service-prices`,
      {
        headers: authHeaders(admin),
        data: { serviceId: String(SERVICE_ID), priceAmount: 600000, reason: REASON_MARKER },
      },
    );
    expect(response.status(), await response.text()).toBe(400);
    const problem = (await response.json()) as ProblemDetailsBody;
    // Source message: "Giá khám của bác sĩ phải nằm trong khung giá của dịch vụ...".
    expect(problem.detail).toContain('phải nằm trong khung giá của dịch vụ');
    expect(problem.detail).toContain('Khung hiện hành');

    const stored = await pool.query<{ price_amount: string }>(
      `SELECT price_amount::text
         FROM doctor_service_prices
        WHERE doctor_id = $1 AND service_id = $2 AND effective_to IS NULL`,
      [DOCTOR_A, SERVICE_ID],
    );
    expect(stored.rowCount).toBe(1);
    expect(Number(stored.rows[0].price_amount)).toBe(DOCTOR_PRICE_A);
  });

  test('3. doctor without a doctor price falls back to the service default snapshot', async () => {
    const snapshot = await getAppointmentSnapshot(appointmentDoctorC.appointmentId);
    expect(Number(snapshot.quoted_price_amount)).toBe(200000);
    expect(snapshot.quoted_price_source).toBe('SERVICE_DEFAULT');
    expect(snapshot.quoted_price_mode).toBe('DOCTOR');
    expect(snapshot.quoted_price_doctor_id).toBeNull();
  });

  test('4. service-mode booking keeps the service price after a doctor is assigned', async () => {
    // Give doctor C a different price after the service-mode booking was confirmed.
    await setDoctorPrice(DOCTOR_C, DOCTOR_PRICE_C);

    const beforeAssign = await getAppointmentSnapshot(appointmentServiceMode.appointmentId);
    expect(Number(beforeAssign.quoted_price_amount)).toBe(200000);
    expect(beforeAssign.quoted_price_source).toBe('SERVICE_DEFAULT');
    expect(beforeAssign.quoted_price_mode).toBe('SERVICE');

    // Same-day check-in inside 052's early window (14:00 slot, clock 13:00).
    expect((await setDemoClock(`${demoDate}T13:00`)).status).toBe(200);
    const checkInResult = await checkInAppointment(appointmentServiceMode.appointmentId);
    expect(checkInResult.visitCode).toMatch(/^VIS-\d{6}-\d{4}$/);

    const assign = await api.post(
      `/api/v1/reception/visits/${checkInResult.visitCode}/assign-doctor`,
      {
        headers: authHeaders(reception),
        data: { doctorId: DOCTOR_C, changeSource: 'HOSPITAL', reason: REASON_MARKER },
      },
    );
    expect(assign.status(), await assign.text()).toBe(200);

    const visit = await getVisitPrice(checkInResult.visitCode);
    expect(Number(visit.confirmed_price_amount)).toBe(200000);
    expect(visit.confirmed_price_source).toBe('SERVICE_DEFAULT');
    expect(Number(visit.charge_amount)).toBe(200000);
    expect(visit.charge_price_source).toBe('SERVICE_DEFAULT');
  });

  test('5. a confirmed price is not retroactively re-resolved when the price list changes', async () => {
    // Admin changes the service default after the booking was confirmed at 300,000.
    const update = await api.put(`/api/v1/admin/examination-services/${SERVICE_ID}/prices`, {
      headers: authHeaders(admin),
      data: { priceAmount: NEW_SERVICE_PRICE, reason: REASON_MARKER },
    });
    expect(update.status(), await update.text()).toBe(200);

    const snapshot = await getAppointmentSnapshot(appointmentNonRetroactive.appointmentId);
    expect(Number(snapshot.quoted_price_amount)).toBe(DOCTOR_PRICE_A);
    expect(snapshot.quoted_price_source).toBe('DOCTOR_SERVICE');

    // Check-in at 14:00 for the 14:30 slot (inside the 120-minute window).
    expect((await setDemoClock(`${demoDate}T14:00`)).status).toBe(200);
    const checkInResult = await checkInAppointment(appointmentNonRetroactive.appointmentId);

    const visit = await getVisitPrice(checkInResult.visitCode);
    expect(Number(visit.confirmed_price_amount)).toBe(DOCTOR_PRICE_A);
    expect(visit.confirmed_price_source).toBe('DOCTOR_SERVICE');
    expect(Number(visit.charge_amount)).toBe(DOCTOR_PRICE_A);
    expect(visit.charge_price_source).toBe('DOCTOR_SERVICE');
  });

  test('6. lowering the frame below an existing doctor price is blocked', async () => {
    const response = await api.put(`/api/v1/admin/examination-services/${SERVICE_ID}/price-range`, {
      headers: authHeaders(admin),
      data: { minPrice: 100000, maxPrice: 250000, reason: REASON_MARKER },
    });
    expect(response.status(), await response.text()).toBe(400);
    const problem = (await response.json()) as ProblemDetailsBody;
    expect(problem.detail).toContain('Không thể lưu khung giá');
    expect(problem.detail).toContain('ngoài khung mới');
    expect(problem.detail).toContain('DOC-001');

    const range = await getPriceRange();
    expect(Number(range.minPrice)).toBe(FRAME_MIN);
    expect(Number(range.maxPrice)).toBe(FRAME_MAX);
  });

  test('7. a non-hospital-admin role cannot change the price frame', async () => {
    const response = await api.put(`/api/v1/admin/examination-services/${SERVICE_ID}/price-range`, {
      headers: authHeaders(reception),
      data: { minPrice: 100000, maxPrice: 200000, reason: REASON_MARKER },
    });
    expect(response.status(), await response.text()).toBe(403);
  });

  // --- helpers -------------------------------------------------------------

  async function login(email: string): Promise<LoginResponse> {
    const response = await api.post('/api/v1/auth/login', {
      data: { email, password: DEMO_PASSWORD },
    });
    const body = await response.text();
    if (!response.ok()) {
      throw new Error(`Login ${email} failed (${response.status()}): ${body}`);
    }
    return JSON.parse(body) as LoginResponse;
  }

  function authHeaders(session: LoginResponse): Record<string, string> {
    return { Authorization: `Bearer ${session.accessToken}` };
  }

  async function setPriceRange(minPrice: number, maxPrice: number): Promise<void> {
    const response = await api.put(`/api/v1/admin/examination-services/${SERVICE_ID}/price-range`, {
      headers: authHeaders(admin),
      data: { minPrice, maxPrice, reason: REASON_MARKER },
    });
    if (!response.ok()) {
      throw new Error(`set price range failed (${response.status()}): ${await response.text()}`);
    }
  }

  async function getPriceRange(): Promise<PriceRangeResponse> {
    const response = await api.get(`/api/v1/admin/examination-services/${SERVICE_ID}/price-range`, {
      headers: authHeaders(admin),
    });
    const body = await response.text();
    if (!response.ok()) {
      throw new Error(`get price range failed (${response.status()}): ${body}`);
    }
    return JSON.parse(body) as PriceRangeResponse;
  }

  async function setDoctorPrice(doctorId: number, priceAmount: number): Promise<void> {
    const response = await api.put(`/api/v1/admin/doctors/${doctorId}/service-prices`, {
      headers: authHeaders(admin),
      data: { serviceId: String(SERVICE_ID), priceAmount, reason: REASON_MARKER },
    });
    if (!response.ok()) {
      throw new Error(
        `set doctor ${doctorId} price failed (${response.status()}): ${await response.text()}`,
      );
    }
  }

  async function getDoctor(doctorId: number): Promise<DoctorDetailResponse> {
    const response = await api.get(`/api/v1/doctors/${doctorId}`);
    const body = await response.text();
    if (!response.ok()) {
      throw new Error(`get doctor ${doctorId} failed (${response.status()}): ${body}`);
    }
    return JSON.parse(body) as DoctorDetailResponse;
  }

  async function slotAt(doctorId: number, time: string): Promise<string> {
    const result = await pool.query<{ id: string }>(
      `SELECT id
         FROM examination_slots
        WHERE doctor_id = $1
          AND service_id = $2
          AND starts_at::date = $3::date
          AND to_char(starts_at, 'HH24:MI') = $4
          AND status = 'OPEN'
          AND capacity > 0
        ORDER BY id
        LIMIT 1`,
      [doctorId, SERVICE_ID, demoDate, time],
    );
    if (result.rowCount !== 1) {
      throw new Error(`No OPEN slot for doctor ${doctorId} service ${SERVICE_ID} at ${time} on ${demoDate}.`);
    }
    return result.rows[0].id;
  }

  async function bookAsDoctor(
    session: LoginResponse,
    patientId: string,
    doctorId: number,
    slotId: string,
  ): Promise<CreateAppointmentResponse> {
    const response = await api.post('/api/v1/appointments', {
      headers: authHeaders(session),
      data: {
        mode: 'DOCTOR',
        patientId,
        doctorId: String(doctorId),
        serviceId: String(SERVICE_ID),
        dateIso: demoDate,
        slotOrShiftId: slotId,
        symptomNote: REASON_MARKER,
      },
    });
    const body = await response.text();
    if (response.status() !== 201) {
      throw new Error(`doctor booking failed (${response.status()}): ${body}`);
    }
    return JSON.parse(body) as CreateAppointmentResponse;
  }

  async function bookAsService(
    session: LoginResponse,
    patientId: string,
    slotId: string,
  ): Promise<CreateAppointmentResponse> {
    const response = await api.post('/api/v1/appointments', {
      headers: authHeaders(session),
      data: {
        mode: 'SERVICE',
        patientId,
        serviceId: String(SERVICE_ID),
        dateIso: demoDate,
        slotOrShiftId: slotId,
        symptomNote: REASON_MARKER,
      },
    });
    const body = await response.text();
    if (response.status() !== 201) {
      throw new Error(`service booking failed (${response.status()}): ${body}`);
    }
    return JSON.parse(body) as CreateAppointmentResponse;
  }

  async function checkInAppointment(appointmentId: string): Promise<CheckInResponse> {
    const response = await api.post(
      `/api/v1/reception/appointments/${appointmentId}/check-in`,
      {
        headers: authHeaders(reception),
        data: {
          reasonForVisit: `${REASON_MARKER}: đau thượng vị tái phát`,
          isIdentityVerified: true,
          isInsuranceVerified: false,
          priority: 'NORMAL',
        },
      },
    );
    const body = await response.text();
    if (!response.ok()) {
      throw new Error(`check-in ${appointmentId} failed (${response.status()}): ${body}`);
    }
    return JSON.parse(body) as CheckInResponse;
  }

  async function getAppointmentSnapshot(appointmentId: string): Promise<AppointmentSnapshotRow> {
    const result = await pool.query<AppointmentSnapshotRow>(
      `SELECT quoted_price_amount::text AS quoted_price_amount,
              quoted_price_source,
              quoted_price_mode,
              quoted_price_doctor_id::text AS quoted_price_doctor_id
         FROM appointments
        WHERE id = $1`,
      [Number(appointmentId)],
    );
    if (result.rowCount !== 1) {
      throw new Error(`Appointment ${appointmentId} not found.`);
    }
    return result.rows[0];
  }

  async function getVisitPrice(visitCode: string): Promise<VisitPriceRow> {
    const result = await pool.query<VisitPriceRow>(
      `SELECT v.confirmed_price_amount::text AS confirmed_price_amount,
              v.confirmed_price_source,
              vc.unit_price::text AS charge_amount,
              vc.price_source AS charge_price_source,
              v.status AS visit_status
         FROM visits v
         LEFT JOIN visit_charges vc
           ON vc.visit_id = v.id
          AND vc.charge_type = 'EXAMINATION'
          AND vc.status = 'ACTIVE'
        WHERE v.visit_code = $1
        ORDER BY vc.id
        LIMIT 1`,
      [visitCode],
    );
    if (result.rowCount !== 1) {
      throw new Error(`Visit ${visitCode} / examination charge not found.`);
    }
    return result.rows[0];
  }
});

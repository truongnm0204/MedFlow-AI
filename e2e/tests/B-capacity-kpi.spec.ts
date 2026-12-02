import { expect, request as playwrightRequest, test, type APIRequestContext } from '@playwright/test';
import type { Pool } from 'pg';

import { resetDemoClock, setDemoClock } from '../fixtures/clock';
import { closeE2EPool, createE2EPool } from '../fixtures/db';

/**
 * B-capacity-kpi — per-doctor daily/shift capacity gate (migration 054) and the three KPI
 * dashboards (#99), plus the doctor's own schedule/profile.
 *
 * Contracts asserted (re-read from source before asserting):
 *  - PUT /api/v1/admin/doctors/{doctorId}/capacity   {dailyPatientLimit, shiftPatientLimit}
 *  - GET /api/v1/admin/doctors/{doctorId}/capacity   → TodayDailyUsed / TodayShiftUsed
 *  - 409 ProblemDetails code DOCTOR_DAILY_CAPACITY_REACHED / DOCTOR_SHIFT_CAPACITY_REACHED
 *    (ExceptionMiddleware extracts the "[CODE] ..." prefix into `code`)
 *  - GET /api/v1/doctor/kpi-dashboard, /reception/kpi-dashboard, /admin/kpi-dashboard
 *  - GET /api/v1/doctor/me/schedule, /schedule/{shiftId}/patients, /profile
 *
 * Capacity units are Appointments (effective doctor = visit doctor once assigned, else the
 * slot doctor) plus walk-in Visits. Queue entries are never capacity units, so an Early
 * Backfill / Late Recovery / Return Consultation ticket cannot double-count a patient.
 *
 * One scenario = one freshly reset medflow_e2e DB, demo clock pinned to the seeded demo day.
 */

const API_URL = (process.env.E2E_API_URL ?? 'http://localhost:5168').replace(/\/+$/, '');
const DEMO_PASSWORD = 'Demo@12345';
const REASON_MARKER = 'E2E B-capacity KPI';

const HOSPITAL_ADMIN_EMAIL = 'hospital_admin01@medflow.test';
const RECEPTION_EMAIL = 'reception01@medflow.test';
const DOCTOR01_EMAIL = 'doctor01@medflow.test';
const DOCTOR03_EMAIL = 'doctor03@medflow.test';
const PATIENT01_EMAIL = 'patient01@medflow.test';
const PATIENT02_EMAIL = 'patient02@medflow.test';

const SERVICE_GI = 1;
const SERVICE_CARD = 2;
const DEPARTMENT_GI = 2;
const DEPARTMENT_CARD = 3;
const ROOM_GI = 1;
const ROOM_CARD = 3;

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
}

interface CheckInResponse {
  visitId: number;
  visitCode: string;
  arrivalClass: string;
}

interface WalkInVisit {
  visitId: number;
  visitCode: string;
}

interface CapacitySettingResponse {
  doctorId: number;
  dailyPatientLimit: number | null;
  shiftPatientLimit: number | null;
  todayDailyUsed: number | null;
  todayShiftUsed: number | null;
  todayShiftCode: string | null;
}

interface KpiRange {
  fromDate: string;
  toDate: string;
  period: string;
  generatedAtUtc: string;
  generatedAtLocal: string;
}

interface KpiHourPoint {
  hour: number;
  label: string;
  count: number;
}

interface DoctorKpiResponse {
  doctorId: number;
  doctorCode: string;
  doctorName: string;
  hospitalId: number;
  hospitalCode: string;
  hospitalName: string;
  range: KpiRange;
  stats: {
    assignedPatients: number;
    waitingNow: number;
    inDiagnosticsNow: number;
    averageConsultationMinutes: number | null;
    averageWaitMinutes: number | null;
    completedInPeriod: number;
    diagnosticOrderRatePercent: number;
    diagnosticVisitCount: number;
    assignedVisitCount: number;
    visitsByHour: KpiHourPoint[];
  };
}

interface ReceptionKpiResponse {
  hospitalId: number;
  range: KpiRange;
  stats: {
    appointmentsAwaitingCheckIn: number;
    intakeCapacity: {
      slotCapacity: number;
      bookedAppointments: number;
      intakeVisits: number;
      utilizationPercent: number;
    };
    earlyBackfillCount: number;
    lateRecoveryCount: number;
    dueAppointments: number;
    noShowAppointments: number;
    noShowRatePercent: number;
    walkInVisits: number;
    scheduledVisits: number;
    arrivalBreakdown: { early: number; onTimeOrGrace: number; late: number };
    checkInsByHour: KpiHourPoint[];
    paymentsCollected: {
      count: number;
      totalAmount: number;
      cashAmount: number;
      vietQrAmount: number;
      otherAmount: number;
    };
  };
}

interface AdminKpiResponse {
  hospitalId: number;
  range: KpiRange;
  stats: {
    roomUtilization: {
      activeRooms: number;
      roomsUsed: number;
      utilizationPercent: number;
    };
    doctorCapacity: {
      activeDoctors: number;
      doctorsWithSlots: number;
      slotCapacity: number;
      bookedAppointments: number;
      slotUtilizationPercent: number;
      completedVisits: number;
      completedVisitsPerDoctor: number;
    };
  };
}

interface DoctorScheduleResponse {
  doctorId: number;
  doctorCode: string;
  doctorName: string;
  fromDate: string;
  toDate: string;
  shifts: Array<{
    shiftId: number;
    shiftCode: string;
    date: string;
    startTime: string;
    endTime: string;
    capacity: number;
    bookedCount: number;
    status: string;
  }>;
}

interface ShiftPatientsResponse {
  shiftId: number;
  doctorId: number;
  patients: Array<{
    appointmentId: number;
    appointmentCode: string;
    patientCode: string;
    patientName: string;
    status: string;
    appointmentStatus: string;
    scheduledTime: string;
  }>;
}

interface DoctorProfileResponse {
  doctorId: number;
  doctorCode: string;
  fullName: string;
  email: string | null;
  isActive: boolean;
}

let pool: Pool;
let api: APIRequestContext;
let admin: LoginResponse;
let reception: LoginResponse;
let doctor01: LoginResponse;
let doctor03: LoginResponse;
let patient01: LoginResponse;
let patient02: LoginResponse;

let demoDate: string;
let walkInDoctor1: WalkInVisit;
let walkInDoctor2: WalkInVisit;
let scheduledDoctor3: CreateAppointmentResponse;
let lateCheckIn: CheckInResponse;

test.describe.configure({ mode: 'serial' });

test.describe('B-capacity-kpi — doctor capacity gate + dashboards', () => {
  test.beforeAll(async () => {
    pool = createE2EPool();
    api = await playwrightRequest.newContext({ baseURL: API_URL });

    // The seeded demo day owns the full doctor/slot matrix; pin the business date explicitly.
    demoDate = '2026-12-01';

    [admin, reception, doctor01, doctor03, patient01, patient02] = await Promise.all([
      login(HOSPITAL_ADMIN_EMAIL),
      login(RECEPTION_EMAIL),
      login(DOCTOR01_EMAIL),
      login(DOCTOR03_EMAIL),
      login(PATIENT01_EMAIL),
      login(PATIENT02_EMAIL),
    ]);

    expect((await setDemoClock(`${demoDate}T08:30`)).status).toBe(200);

    // 1. daily limit = 1 on doctor 1: first walk-in fits, second is refused with the code.
    await setCapacity(1, { dailyPatientLimit: 1, shiftPatientLimit: null });
    walkInDoctor1 = await createWalkIn('PAT-0005', SERVICE_GI, DEPARTMENT_GI, ROOM_GI, 1);

    // 2. shift limit = 1 on doctor 2 (daily unlimited): second morning walk-in is refused.
    await setCapacity(2, { dailyPatientLimit: null, shiftPatientLimit: 1 });
    walkInDoctor2 = await createWalkIn('PAT-0007', SERVICE_CARD, DEPARTMENT_CARD, ROOM_CARD, 2);

    // 3. no double counting: doctor 3, daily limit 2, one scheduled late check-in + one booking.
    await setCapacity(3, { dailyPatientLimit: 2, shiftPatientLimit: null });
    scheduledDoctor3 = await bookAsDoctor(patient01, '1', 3, await slotAt(3, '13:30'));
    await bookAsDoctor(patient02, '2', 3, await slotAt(3, '16:00'));
  });

  test.afterAll(async () => {
    try {
      await resetDemoClock(api);
    } finally {
      await closeE2EPool(pool);
      await api.dispose();
    }
  });

  test('1. exceeding the doctor daily limit is refused with DOCTOR_DAILY_CAPACITY_REACHED', async () => {
    expect(walkInDoctor1.visitCode).toMatch(/^VIS-\d{6}-\d{4}$/);

    const response = await postWalkIn('PAT-0006', SERVICE_GI, DEPARTMENT_GI, ROOM_GI, 1);
    expect(response.status(), await response.text()).toBe(409);
    const problem = (await response.json()) as ProblemDetailsBody;
    expect(problem.code).toBe('DOCTOR_DAILY_CAPACITY_REACHED');
    expect(problem.detail).toContain('[DOCTOR_DAILY_CAPACITY_REACHED]');
    expect(problem.detail).toContain('giới hạn 1 bệnh nhân/ngày');

    // The refused walk-in created no visit for that patient.
    const refused = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count
         FROM visits
        WHERE patient_id = (SELECT id FROM patients WHERE patient_code = 'PAT-0006')
          AND checked_in_at::date = $1::date`,
      [demoDate],
    );
    expect(Number(refused.rows[0].count)).toBe(0);

    const setting = await getCapacity(1);
    expect(setting.dailyPatientLimit).toBe(1);
    expect(setting.todayDailyUsed).toBe(1);
  });

  test('2. exceeding the doctor shift limit is refused with DOCTOR_SHIFT_CAPACITY_REACHED', async () => {
    expect(walkInDoctor2.visitCode).toMatch(/^VIS-\d{6}-\d{4}$/);

    const response = await postWalkIn('PAT-0008', SERVICE_CARD, DEPARTMENT_CARD, ROOM_CARD, 2);
    expect(response.status(), await response.text()).toBe(409);
    const problem = (await response.json()) as ProblemDetailsBody;
    expect(problem.code).toBe('DOCTOR_SHIFT_CAPACITY_REACHED');
    expect(problem.detail).toContain('[DOCTOR_SHIFT_CAPACITY_REACHED]');
    expect(problem.detail).toContain('giới hạn 1 bệnh nhân/ca sáng');

    const setting = await getCapacity(2);
    expect(setting.shiftPatientLimit).toBe(1);
    expect(setting.todayShiftCode).toBe('MORNING');
    expect(setting.todayShiftUsed).toBe(1);
  });

  test('3. a late check-in does not double-count the same patient against capacity', async () => {
    // 13:50 is 20 minutes past the 13:30 slot → LATE arrival class; check-in stays same-day.
    expect((await setDemoClock(`${demoDate}T13:50`)).status).toBe(200);
    lateCheckIn = await checkIn(scheduledDoctor3.appointmentId);
    expect(lateCheckIn.arrivalClass).toBe('LATE');

    const beforeSecond = await getCapacity(3);
    // Two appointments are capacity units; the Visit/Queue Entry from the late check-in is not.
    expect(beforeSecond.todayDailyUsed).toBe(2);

    // The queue entry exists (Late Recovery) but is still not a capacity unit.
    const queueRows = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count
         FROM queue_entries
        WHERE visit_id = $1`,
      [lateCheckIn.visitId],
    );
    expect(Number(queueRows.rows[0].count)).toBeGreaterThan(0);

    // A third booking for the same doctor/day hits the daily limit (16:00 is exactly the 2h lead).
    const third = await api.post('/api/v1/appointments', {
      headers: authHeaders(patient01),
      data: {
        mode: 'DOCTOR',
        patientId: '3',
        doctorId: '3',
        serviceId: String(SERVICE_GI),
        dateIso: demoDate,
        slotOrShiftId: await slotAt(3, '16:00'),
        symptomNote: REASON_MARKER,
      },
    });
    expect(third.status(), await third.text()).toBe(409);
    const problem = (await third.json()) as ProblemDetailsBody;
    expect(problem.code).toBe('DOCTOR_DAILY_CAPACITY_REACHED');

    const afterThird = await getCapacity(3);
    expect(afterThird.todayDailyUsed).toBe(2);
  });

  test('4. doctor KPI dashboard matches the database and returns 24 hourly points', async () => {
    const kpi = await getDoctorKpi(doctor01);
    expect(kpi.doctorCode).toBe('DOC-001');
    expect(kpi.range.period).toBe('DAY');
    expect(kpi.range.fromDate).toBe(demoDate);
    expect(kpi.range.toDate).toBe(demoDate);
    expect(kpi.stats.visitsByHour).toHaveLength(24);
    expect(kpi.stats.visitsByHour.map((point) => point.hour)).toEqual(
      Array.from({ length: 24 }, (_, hour) => hour),
    );
    expect(typeof kpi.stats.diagnosticOrderRatePercent).toBe('number');
    expect(kpi.stats.completedInPeriod).toBe(0);

    const expected = await doctorKpiDbCounts(1);
    expect(kpi.stats.assignedPatients).toBe(expected.assignedPatients);
    expect(kpi.stats.waitingNow).toBe(expected.waitingNow);
    expect(kpi.stats.inDiagnosticsNow).toBe(0);
    expect(kpi.stats.assignedPatients).toBe(1);
    expect(kpi.stats.waitingNow).toBe(1);
  });

  test('5. reception KPI dashboard matches the database', async () => {
    const kpi = await getReceptionKpi();
    expect(kpi.range.fromDate).toBe(demoDate);
    expect(kpi.stats.checkInsByHour).toHaveLength(24);

    const expected = await receptionKpiDbCounts();
    expect(kpi.stats.appointmentsAwaitingCheckIn).toBe(expected.awaitingCheckIn);
    expect(kpi.stats.intakeCapacity.intakeVisits).toBe(expected.intakeVisits);
    expect(kpi.stats.intakeCapacity.slotCapacity).toBe(expected.slotCapacity);
    expect(kpi.stats.intakeCapacity.bookedAppointments).toBe(expected.bookedAppointments);
    expect(kpi.stats.dueAppointments).toBe(expected.dueAppointments);
    expect(kpi.stats.noShowAppointments).toBe(expected.noShowAppointments);
    expect(kpi.stats.walkInVisits).toBe(2);
    expect(kpi.stats.scheduledVisits).toBe(1);
    expect(kpi.stats.lateRecoveryCount).toBe(1);
    expect(kpi.stats.arrivalBreakdown.late).toBe(1);
    expect(
      Math.round((1000 * kpi.stats.intakeCapacity.intakeVisits) / expected.slotCapacity) / 10,
    ).toBe(kpi.stats.intakeCapacity.utilizationPercent);

    expect(kpi.stats.paymentsCollected.count).toBe(0);
    expect(kpi.stats.paymentsCollected.totalAmount).toBe(0);
  });

  test('6. admin KPI dashboard matches room and doctor capacity data', async () => {
    const kpi = await getAdminKpi();
    expect(kpi.range.fromDate).toBe(demoDate);

    const expected = await adminKpiDbCounts();
    expect(kpi.stats.roomUtilization.activeRooms).toBe(expected.activeRooms);
    expect(kpi.stats.roomUtilization.roomsUsed).toBe(expected.roomsUsed);
    expect(kpi.stats.doctorCapacity.activeDoctors).toBe(3);
    expect(kpi.stats.doctorCapacity.doctorsWithSlots).toBe(expected.doctorsWithSlots);
    expect(kpi.stats.doctorCapacity.slotCapacity).toBe(expected.slotCapacity);
    expect(kpi.stats.doctorCapacity.bookedAppointments).toBe(2);
    expect(kpi.stats.doctorCapacity.completedVisits).toBe(0);
  });

  test('7. doctor schedule, shift patients and profile are readable', async () => {
    const scheduleResponse = await api.get(
      `/api/v1/doctor/me/schedule?fromDate=${demoDate}&toDate=${demoDate}`,
      { headers: authHeaders(doctor01) },
    );
    const scheduleBody = await scheduleResponse.text();
    expect(scheduleResponse.status(), scheduleBody).toBe(200);
    const schedule = JSON.parse(scheduleBody) as DoctorScheduleResponse;
    expect(schedule.doctorCode).toBe('DOC-001');
    expect(schedule.shifts.length).toBeGreaterThan(0);
    for (const shift of schedule.shifts) {
      expect(shift.date).toBe(demoDate);
      expect(shift.capacity).toBeGreaterThan(0);
    }

    const firstShift = schedule.shifts[0];
    const patientsResponse = await api.get(
      `/api/v1/doctor/me/schedule/${firstShift.shiftId}/patients`,
      { headers: authHeaders(doctor01) },
    );
    const patientsBody = await patientsResponse.text();
    expect(patientsResponse.status(), patientsBody).toBe(200);
    const patientList = JSON.parse(patientsBody) as ShiftPatientsResponse;
    expect(patientList.shiftId).toBe(firstShift.shiftId);
    expect(Array.isArray(patientList.patients)).toBe(true);

    // Doctor 3 owns the two scheduled appointments; its 13:30 shift lists PAT-0001.
    const doctor3Schedule = await getSchedule(doctor03);
    const shift1330 = doctor3Schedule.shifts.find((shift) => shift.startTime.startsWith('13:30'));
    expect(shift1330, 'doctor 3 13:30 shift').toBeTruthy();
    const doctor3Patients = await getShiftPatients(doctor03, shift1330!.shiftId);
    const scheduledPatient = doctor3Patients.patients.find(
      (patient) => patient.appointmentCode === scheduledDoctor3.appointmentCode,
    );
    expect(scheduledPatient, 'PAT-0001 appointment on doctor 3 13:30 shift').toBeTruthy();
    expect(scheduledPatient!.patientCode).toBe('PAT-0001');

    const profileResponse = await api.get('/api/v1/doctor/me/profile', {
      headers: authHeaders(doctor01),
    });
    const profileBody = await profileResponse.text();
    expect(profileResponse.status(), profileBody).toBe(200);
    const profile = JSON.parse(profileBody) as DoctorProfileResponse;
    expect(profile.doctorCode).toBe('DOC-001');
    expect(profile.email).toBe(DOCTOR01_EMAIL);
    expect(profile.isActive).toBe(true);
    expect(profile.fullName.trim().length).toBeGreaterThan(0);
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

  async function setCapacity(
    doctorId: number,
    limits: { dailyPatientLimit: number | null; shiftPatientLimit: number | null },
  ): Promise<void> {
    const response = await api.put(`/api/v1/admin/doctors/${doctorId}/capacity`, {
      headers: authHeaders(admin),
      data: limits,
    });
    if (!response.ok()) {
      throw new Error(
        `set capacity doctor ${doctorId} failed (${response.status()}): ${await response.text()}`,
      );
    }
  }

  async function getCapacity(doctorId: number): Promise<CapacitySettingResponse> {
    const response = await api.get(`/api/v1/admin/doctors/${doctorId}/capacity`, {
      headers: authHeaders(admin),
    });
    const body = await response.text();
    if (!response.ok()) {
      throw new Error(`get capacity doctor ${doctorId} failed (${response.status()}): ${body}`);
    }
    return JSON.parse(body) as CapacitySettingResponse;
  }

  function postWalkIn(
    patientCode: string,
    serviceId: number,
    departmentId: number,
    roomId: number,
    doctorId: number,
  ) {
    return api.post('/api/v1/reception/visits/walk-in', {
      headers: authHeaders(reception),
      data: {
        PatientCode: patientCode,
        DepartmentId: String(departmentId),
        ServiceId: String(serviceId),
        ReasonForVisit: `${REASON_MARKER}: đau ngực khi gắng sức`,
        Priority: 'NORMAL',
        PaymentMethod: 'CASHIER',
        IsIdentityVerified: true,
        DoctorId: String(doctorId),
        ExaminationRoomId: String(roomId),
      },
    });
  }

  async function createWalkIn(
    patientCode: string,
    serviceId: number,
    departmentId: number,
    roomId: number,
    doctorId: number,
  ): Promise<WalkInVisit> {
    const response = await postWalkIn(patientCode, serviceId, departmentId, roomId, doctorId);
    const body = await response.text();
    if (!response.ok()) {
      throw new Error(`walk-in ${patientCode} failed (${response.status()}): ${body}`);
    }
    return JSON.parse(body) as WalkInVisit;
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
      [doctorId, SERVICE_GI, demoDate, time],
    );
    if (result.rowCount !== 1) {
      throw new Error(`No OPEN slot for doctor ${doctorId} service ${SERVICE_GI} at ${time} on ${demoDate}.`);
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
        serviceId: String(SERVICE_GI),
        dateIso: demoDate,
        slotOrShiftId: slotId,
        symptomNote: REASON_MARKER,
      },
    });
    const body = await response.text();
    if (response.status() !== 201) {
      throw new Error(`booking failed (${response.status()}): ${body}`);
    }
    return JSON.parse(body) as CreateAppointmentResponse;
  }

  async function checkIn(appointmentId: string): Promise<CheckInResponse> {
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

  async function getDoctorKpi(session: LoginResponse): Promise<DoctorKpiResponse> {
    const response = await api.get(
      `/api/v1/doctor/kpi-dashboard?period=DAY&date=${demoDate}`,
      { headers: authHeaders(session) },
    );
    const body = await response.text();
    if (!response.ok()) {
      throw new Error(`doctor kpi failed (${response.status()}): ${body}`);
    }
    return JSON.parse(body) as DoctorKpiResponse;
  }

  async function getReceptionKpi(): Promise<ReceptionKpiResponse> {
    const response = await api.get(
      `/api/v1/reception/kpi-dashboard?period=DAY&date=${demoDate}`,
      { headers: authHeaders(reception) },
    );
    const body = await response.text();
    if (!response.ok()) {
      throw new Error(`reception kpi failed (${response.status()}): ${body}`);
    }
    return JSON.parse(body) as ReceptionKpiResponse;
  }

  async function getAdminKpi(): Promise<AdminKpiResponse> {
    const response = await api.get(
      `/api/v1/admin/kpi-dashboard?period=DAY&date=${demoDate}`,
      { headers: authHeaders(admin) },
    );
    const body = await response.text();
    if (!response.ok()) {
      throw new Error(`admin kpi failed (${response.status()}): ${body}`);
    }
    return JSON.parse(body) as AdminKpiResponse;
  }

  async function getSchedule(session: LoginResponse): Promise<DoctorScheduleResponse> {
    const response = await api.get(
      `/api/v1/doctor/me/schedule?fromDate=${demoDate}&toDate=${demoDate}`,
      { headers: authHeaders(session) },
    );
    const body = await response.text();
    if (!response.ok()) {
      throw new Error(`schedule failed (${response.status()}): ${body}`);
    }
    return JSON.parse(body) as DoctorScheduleResponse;
  }

  async function getShiftPatients(
    session: LoginResponse,
    shiftId: number,
  ): Promise<ShiftPatientsResponse> {
    const response = await api.get(`/api/v1/doctor/me/schedule/${shiftId}/patients`, {
      headers: authHeaders(session),
    });
    const body = await response.text();
    if (!response.ok()) {
      throw new Error(`shift ${shiftId} patients failed (${response.status()}): ${body}`);
    }
    return JSON.parse(body) as ShiftPatientsResponse;
  }

  async function doctorKpiDbCounts(doctorId: number) {
    const assigned = await pool.query<{ count: number }>(
      `SELECT count(DISTINCT v.patient_id)::int AS count
         FROM visits v
        WHERE v.assigned_doctor_id = $1
          AND upper(coalesce(v.status, '')) NOT IN ('CANCELLED', 'NO_SHOW')
          AND v.checked_in_at >= $2::date
          AND v.checked_in_at < ($2::date + interval '1 day')`,
      [doctorId, demoDate],
    );
    const waiting = await pool.query<{ count: number }>(
      `SELECT count(DISTINCT qe.id)::int AS count
         FROM queue_entries qe
         JOIN visits v ON v.id = qe.visit_id
        WHERE v.assigned_doctor_id = $1
          AND qe.queue_date = $2::date
          AND qe.status IN ('WAITING', 'READY')
          AND (qe.queue_type IS NULL
               OR upper(qe.queue_type) IN ('EXAMINATION', 'RETURN_CONSULTATION'))`,
      [doctorId, demoDate],
    );
    return {
      assignedPatients: assigned.rows[0].count,
      waitingNow: waiting.rows[0].count,
    };
  }

  async function receptionKpiDbCounts() {
    const validVisit = `upper(coalesce(v.status, '')) NOT IN ('CANCELLED', 'NO_SHOW')`;
    const intake = await pool.query<{ count: number }>(
      `SELECT count(*)::int AS count
         FROM visits v
        WHERE ${validVisit}
          AND v.checked_in_at >= $1::date
          AND v.checked_in_at < ($1::date + interval '1 day')`,
      [demoDate],
    );
    const capacity = await pool.query<{ slot_capacity: number }>(
      `SELECT coalesce(sum(s.capacity), 0)::int AS slot_capacity
         FROM examination_slots s
        WHERE s.starts_at::date = $1::date
          AND upper(coalesce(s.status, '')) = 'OPEN'
          AND s.capacity > 0`,
      [demoDate],
    );
    const booked = await pool.query<{ count: number }>(
      `SELECT count(*)::int AS count
         FROM appointments a
         JOIN examination_slots s ON s.id = a.slot_id
        WHERE s.starts_at::date = $1::date
          AND upper(coalesce(s.status, '')) = 'OPEN'
          AND s.capacity > 0
          AND upper(coalesce(a.status, '')) <> 'CANCELLED'`,
      [demoDate],
    );
    const awaiting = await pool.query<{ count: number }>(
      `SELECT count(*)::int AS count
         FROM appointments a
         JOIN examination_slots s ON s.id = a.slot_id
        WHERE s.starts_at::date = $1::date
          AND (a.status IS NULL OR upper(a.status) IN ('', 'BOOKED', 'CONFIRMED'))
          AND NOT EXISTS (
                SELECT 1 FROM visits v
                 WHERE v.appointment_id = a.id
                   AND upper(coalesce(v.status, '')) NOT IN ('CANCELLED', 'NO_SHOW'))`,
      [demoDate],
    );
    const due = await pool.query<{ due: number; no_show: number }>(
      `SELECT count(*) FILTER (
                WHERE upper(coalesce(a.status, '')) <> 'CANCELLED'
              )::int AS due,
              count(*) FILTER (
                WHERE upper(coalesce(a.status, '')) = 'NO_SHOW'
              )::int AS no_show
         FROM appointments a
         JOIN examination_slots s ON s.id = a.slot_id
        WHERE s.starts_at::date = $1::date
          AND s.starts_at < $2::timestamp`,
      [demoDate, `${demoDate} 13:50:00`],
    );
    return {
      intakeVisits: intake.rows[0].count,
      slotCapacity: capacity.rows[0].slot_capacity,
      bookedAppointments: booked.rows[0].count,
      awaitingCheckIn: awaiting.rows[0].count,
      dueAppointments: due.rows[0].due,
      noShowAppointments: due.rows[0].no_show,
    };
  }

  async function adminKpiDbCounts() {
    const rooms = await pool.query<{ active_rooms: number; rooms_used: number }>(
      `SELECT count(*) FILTER (WHERE upper(coalesce(status, '')) = 'ACTIVE')::int AS active_rooms,
              (SELECT count(DISTINCT v.examination_room_id)::int
                 FROM visits v
                WHERE v.examination_room_id IS NOT NULL
                  AND upper(coalesce(v.status, '')) NOT IN ('CANCELLED', 'NO_SHOW')
                  AND v.checked_in_at >= $1::date
                  AND v.checked_in_at < ($1::date + interval '1 day')) AS rooms_used
         FROM hospital_rooms
        WHERE hospital_id = 1`,
      [demoDate],
    );
    const capacity = await pool.query<{
      slot_capacity: number;
      doctors_with_slots: number;
    }>(
      `SELECT coalesce(sum(s.capacity), 0)::int AS slot_capacity,
              count(DISTINCT s.doctor_id)::int AS doctors_with_slots
         FROM examination_slots s
        WHERE s.starts_at::date = $1::date
          AND upper(coalesce(s.status, '')) = 'OPEN'
          AND s.capacity > 0
          AND s.doctor_id IN (
                SELECT d.id FROM doctors d
                JOIN staff st ON st.id = d.staff_id
                WHERE d.hospital_id = 1 AND d.is_active = true AND st.status = 'ACTIVE')`,
      [demoDate],
    );
    const booked = await pool.query<{ count: number }>(
      `SELECT count(*)::int AS count
         FROM appointments a
         JOIN examination_slots s ON s.id = a.slot_id
        WHERE s.starts_at::date = $1::date
          AND upper(coalesce(s.status, '')) = 'OPEN'
          AND s.capacity > 0
          AND s.doctor_id IN (
                SELECT d.id FROM doctors d
                JOIN staff st ON st.id = d.staff_id
                WHERE d.hospital_id = 1 AND d.is_active = true AND st.status = 'ACTIVE')
          AND upper(coalesce(a.status, '')) <> 'CANCELLED'`,
      [demoDate],
    );
    return {
      activeRooms: rooms.rows[0].active_rooms,
      roomsUsed: rooms.rows[0].rooms_used,
      slotCapacity: capacity.rows[0].slot_capacity,
      bookedAppointments: booked.rows[0].count,
      doctorsWithSlots: capacity.rows[0].doctors_with_slots,
    };
  }
});

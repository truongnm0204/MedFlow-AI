import { expect, test, type BrowserContext } from '@playwright/test';
import type { Pool } from 'pg';

import { setDemoClock } from '../fixtures/clock';
import { closeE2EPool, createE2EPool } from '../fixtures/db';

/**
 * DEMO-07 — walk-in patient (bệnh nhân không đặt lịch).
 *
 * Product flow (verified against `features/reception`):
 *   1. reception dashboard → "Tạo hồ sơ bệnh nhân" (identity intake, because the walk-in
 *      screen itself only *selects* an existing patient);
 *   2. `/reception/walk-in?patientCode=...` → department/service/reason → create visit;
 *   3. `/reception/routing?visitId=...` → assign doctor;
 *   4. `/reception/assign-room?visitId=...` → assign examination room (queue number);
 *   5. `/doctor/assigned-queue` → the walk-in row (`Walk-in` badge, ticket, serving order).
 *
 * Selector note: these screens have no page-level data-testid except `selected-summary` and
 * `reception-stat-*`. Locators below use verified roles/labels; the two existing `#id` form
 * controls (`#departmentSelect`, `#reasonForVisit`) are the only id selectors used.
 *
 * Run prerequisites: `medflow_e2e` is built, backend on :5168 with the demo clock enabled,
 * frontend on :5173. Playwright starts neither. The suite pins the demo clock to
 * 2026-12-01T08:30 VN (inside the 07:30-11:30 morning reception window) so walk-ins are
 * accepted; the out-of-hours edge test moves it to the 12:00 lunch break and back.
 */

const API_URL = (process.env.E2E_API_URL ?? 'http://localhost:5168').replace(/\/+$/, '');
const BASE_URL = (process.env.E2E_BASE_URL ?? 'http://localhost:5173').replace(/\/+$/, '');
const DEMO_PASSWORD = 'Demo@12345';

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

interface CreatePatientResponse {
  patientCode: string;
  fullName: string;
}

interface CreateWalkInResponse {
  visitId: number;
  visitCode: string;
  ticketNo: string;
  patientName: string;
  queueNumber: number;
  queueStatus: string;
  departmentName: string;
}

interface AssignRoomResponse {
  roomName: string;
  queueNumber: number | null;
}

interface DoctorQueueEntry {
  visitCode: string;
  patientCode: string;
  patientName: string;
  visitType: string;
  ticketNo: string;
  queueNumber: number;
  servingOrder: number;
}

interface DoctorQueueResponse {
  queueDate: string;
  servicePoints: Array<{ entries: DoctorQueueEntry[] }>;
}

interface BrowserStorageState {
  cookies: Array<{
    name: string;
    value: string;
    domain: string;
    path: string;
    expires: number;
    httpOnly: boolean;
    secure: boolean;
    sameSite: 'Lax';
  }>;
  origins: Array<{
    origin: string;
    localStorage: Array<{ name: string; value: string }>;
  }>;
}

const WALK_IN_CLOCK = '2026-12-01T08:30';
const OUTSIDE_WORKING_HOURS_CLOCK = '2026-12-01T12:00'; // lunch break between the two windows
const SEEDED_PATIENT_CODE = 'PAT-0001';

const RUN_TAG = Date.now().toString().slice(-6);
const NEW_PATIENT = {
  fullName: `BN Vãng lai E2E ${RUN_TAG}`,
  dateOfBirth: '01/01/1990',
  gender: 'MALE',
  phone: `09${String(Date.now()).slice(-8)}`,
  cccd: `079${String(Date.now()).slice(-9)}`,
  address: 'Số 1 đường E2E, Quận 1, TP.HCM',
};
const DUPLICATE_PHONE = `08${String(Date.now() + 17).slice(-8)}`;

test.describe.configure({ mode: 'serial' });

test.describe('DEMO-07 — walk-in registration + queue', () => {
  let pool: Pool;
  let receptionSession: LoginResponse;
  let receptionState: BrowserStorageState;
  let doctorState: BrowserStorageState;
  let createdPatientId: number | null = null;
  let createdVisitId: number | null = null;
  let ticketNo = '';
  let visitCode = '';

  test.beforeAll(async () => {
    pool = createE2EPool();
    // Walk-in registration is refused outside reception working hours
    // (07:30-11:30 / 13:30-16:30); keep every walk-in test inside the morning window.
    await setDemoClock(WALK_IN_CLOCK);
    const reception = await apiLogin('reception01@medflow.test');
    const doctor = await apiLogin('doctor01@medflow.test');
    receptionSession = reception;
    receptionState = storageStateFor(reception);
    doctorState = storageStateFor(doctor);
  });

  test.afterAll(async () => {
    // Clean only rows this spec created; seeded PAT-* data is untouched.
    try {
      if (createdVisitId) {
        await pool.query('DELETE FROM payment_allocations WHERE visit_id = $1', [createdVisitId]);
        await pool.query('DELETE FROM payments WHERE visit_id = $1', [createdVisitId]);
        await pool.query('DELETE FROM queue_entries WHERE visit_id = $1', [createdVisitId]);
        await pool.query('DELETE FROM visit_charges WHERE visit_id = $1', [createdVisitId]);
        await pool.query('DELETE FROM visits WHERE id = $1', [createdVisitId]);
      }
      if (createdPatientId) {
        await pool.query('DELETE FROM patients WHERE id = $1', [createdPatientId]);
      }
    } catch (error) {
      console.warn('[DEMO-07] cleanup skipped:', (error as Error).message);
    }
    await closeE2EPool(pool);
  });

  test('happy path: reception creates patient → walk-in visit → doctor/room → doctor queue', async ({
    browser,
  }) => {
    const receptionContext = await browser.newContext({ storageState: receptionState });
    const page = await receptionContext.newPage();
    let doctorContext: BrowserContext | undefined;

    try {
      await page.goto('/reception');
      await expect(page.getByText('Tổng quan quầy tiếp đón').first()).toBeVisible();

      // ---- 1. Identity intake at the counter ------------------------------------------------
      await page.getByRole('button', { name: /^Tạo hồ sơ bệnh nhân/ }).click();
      const dialog = page.getByRole('dialog').filter({ hasText: 'Tạo hồ sơ bệnh nhân' });
      await expect(dialog).toBeVisible();

      await dialog.getByLabel('CCCD/VNeID').fill(NEW_PATIENT.cccd);
      await dialog.getByLabel('Họ và tên').fill(NEW_PATIENT.fullName);
      await dialog.getByLabel('Ngày sinh').fill(NEW_PATIENT.dateOfBirth);
      await dialog.getByLabel('Giới tính').selectOption({ label: 'Nam' });
      await dialog.getByLabel('Số điện thoại', { exact: true }).fill(NEW_PATIENT.phone);
      await dialog.getByLabel('Địa chỉ thường trú').fill(NEW_PATIENT.address);

      const createPatientResponse = page.waitForResponse(
        (res) =>
          res.url().endsWith('/api/v1/reception/patients') &&
          res.request().method() === 'POST',
      );
      await dialog.getByRole('button', { name: 'Tạo hồ sơ bệnh nhân' }).click();
      const patientRes = await createPatientResponse;
      expect(patientRes.status()).toBe(201);
      const createdPatient = (await patientRes.json()) as CreatePatientResponse;
      expect(createdPatient.patientCode).toMatch(/^BN-\d{4}-\d{4}$/);
      expect(createdPatient.fullName).toBe(NEW_PATIENT.fullName);

      await dialog.getByRole('status').getByText(createdPatient.patientCode).waitFor();
      await dialog.getByRole('button', { name: 'Đóng', exact: true }).last().click();

      const patientRow = await pool.query<{ id: string; phone: string }>(
        'SELECT id, phone FROM patients WHERE patient_code = $1',
        [createdPatient.patientCode],
      );
      expect(patientRow.rowCount).toBe(1);
      createdPatientId = Number(patientRow.rows[0].id);

      // ---- 2. Walk-in registration (no appointment) -----------------------------------------
      await page.goto(
        `/reception/walk-in?patientCode=${encodeURIComponent(createdPatient.patientCode)}`,
      );
      await expect(
        page.getByText('Đăng ký Khám Vãng lai tại Quầy'),
      ).toBeVisible();
      await expect(page.getByText(NEW_PATIENT.fullName).first()).toBeVisible();
      await expect(page.getByText(/Không có lịch hẹn trước/)).toBeVisible();

      await page.locator('#departmentSelect').selectOption('2'); // seeded department 2 = Khoa Tiêu hóa
      await page.locator('#serviceSelect').selectOption('1'); // seeded examination service 1 = EX-GI-01
      // Existing id selector: the textarea is labelled but has no accessible-name locator.
      await page
        .locator('#reasonForVisit')
        .fill('Đau thượng vị tăng sau ăn 2 ngày, ợ chua, buồn nôn');

      const createVisitResponse = page.waitForResponse(
        (res) =>
          res.url().endsWith('/api/v1/reception/visits/walk-in') &&
          res.request().method() === 'POST',
      );
      await page
        .getByRole('button', { name: /Tạo lượt khám & Chuyển sang phân buồng/ })
        .click();
      const visitRes = await createVisitResponse;
      expect(visitRes.status()).toBe(201);
      const createdVisit = (await visitRes.json()) as CreateWalkInResponse;
      createdVisitId = createdVisit.visitId;
      visitCode = createdVisit.visitCode;
      ticketNo = createdVisit.ticketNo;

      expect(visitCode).toMatch(/^VIS-\d{6}-\d{4}$/);
      expect(ticketNo).toMatch(/^A\d{3}$/);
      expect(createdVisit.queueNumber).toBeGreaterThan(0);

      const successDialog = page.getByRole('dialog').filter({
        hasText: 'Đã Tạo Lượt Khám Vãng Lai',
      });
      await expect(successDialog).toBeVisible();
      await expect(successDialog).toContainText(createdVisit.ticketNo);
      await expect(successDialog).toContainText(createdVisit.visitCode);
      await expect(successDialog).toContainText(NEW_PATIENT.fullName);

      // DB: a walk-in visit has NO appointment linkage, and neither does its queue entry.
      const walkInRow = await pool.query<{
        id: string;
        appointment_id: string | null;
        checked_in_at: Date | null;
        qe_appointment_id: string | null;
        queue_number: number;
        service_point_id: string | null;
      }>(
        `SELECT v.id, v.appointment_id, v.checked_in_at,
                qe.appointment_id AS qe_appointment_id, qe.queue_number, qe.service_point_id
           FROM visits v
           JOIN queue_entries qe ON qe.visit_id = v.id
          WHERE v.id = $1
          ORDER BY qe.id
          LIMIT 1`,
        [createdVisitId],
      );
      expect(walkInRow.rowCount).toBe(1);
      expect(walkInRow.rows[0].appointment_id).toBeNull();
      expect(walkInRow.rows[0].qe_appointment_id).toBeNull();
      expect(Number(walkInRow.rows[0].queue_number)).toBe(createdVisit.queueNumber);

      // ---- 3. Routing: assign doctor + examination room ------------------------------------
      await successDialog.getByRole('button', { name: /Phân buồng khám/ }).click();
      await expect(page).toHaveURL(/\/reception\/routing\?visitId=/);

      // The routing board is context-driven: a visit without a registered doctor opens on the
      // "Theo bác sĩ" tab and needs the service context applied before the eligible list loads.
      await page.getByRole('tab', { name: 'Theo dịch vụ' }).click();
      await page.getByRole('button', { name: 'Áp dụng bối cảnh' }).click();

      const doctorGroup = page.getByRole('radiogroup', { name: 'Danh sách bác sĩ đủ điều kiện' });
      await expect(doctorGroup).toBeVisible();
      await doctorGroup
        .getByRole('radio', { name: /BS Nguyễn Minh Đức/ })
        .click();
      await expect(page.getByText(/Đang chọn:/)).toContainText('BS Nguyễn Minh Đức');

      const assignDoctorResponse = page.waitForResponse(
        (res) =>
          res.url().includes(`/api/v1/reception/visits/${encodeURIComponent(visitCode)}/doctor`) &&
          res.request().method() === 'PUT',
      );
      await page.getByRole('button', { name: 'Xác nhận phân/đổi bác sĩ' }).click();
      expect((await assignDoctorResponse).status()).toBe(200);
      await expect(page.getByText(/Đã phân bổ BS Nguyễn Minh Đức/)).toBeVisible();

      await page.getByRole('button', { name: /Gán buồng khám/ }).click();
      await expect(page).toHaveURL(/\/reception\/assign-room\?visitId=/);

      const roomGroup = page.getByRole('radiogroup', { name: 'Danh sách buồng khám' });
      await expect(roomGroup).toBeVisible();
      await roomGroup.getByRole('radio').first().click();

      const assignRoomResponse = page.waitForResponse(
        (res) =>
          res
            .url()
            .includes(`/api/v1/reception/visits/${encodeURIComponent(visitCode)}/examination-room`) &&
          (res.request().method() === 'PUT' || res.request().method() === 'POST'),
      );
      await page.getByRole('button', { name: 'Xác nhận gán buồng khám' }).click();
      const roomRes = await assignRoomResponse;
      expect(roomRes.status()).toBe(200);
      const assignedRoom = (await roomRes.json()) as AssignRoomResponse;

      await expect(page.getByText(/Đã gán buồng khám/).first()).toBeVisible();
      await expect(
        page.getByText(new RegExp(`số thứ tự\\s*${createdVisit.queueNumber}`)),
      ).toBeVisible();

      const routedRow = await pool.query<{
        assigned_doctor_id: string | null;
        examination_room_id: string | null;
        service_point_id: string | null;
      }>(
        `SELECT v.assigned_doctor_id, v.examination_room_id, qe.service_point_id
           FROM visits v
           JOIN queue_entries qe ON qe.visit_id = v.id
          WHERE v.id = $1
          ORDER BY qe.id
          LIMIT 1`,
        [createdVisitId],
      );
      expect(routedRow.rows[0].assigned_doctor_id).toBe('1');
      expect(routedRow.rows[0].examination_room_id).not.toBeNull();
      expect(routedRow.rows[0].service_point_id).toBe('1');
      expect(assignedRoom.queueNumber ?? createdVisit.queueNumber).toBeGreaterThan(0);

      // ---- 4. Doctor's assigned queue shows the walk-in ------------------------------------
      doctorContext = await browser.newContext({ storageState: doctorState });
      const doctorPage = await doctorContext.newPage();
      const queueResponse = doctorPage.waitForResponse(
        (res) =>
          res.url().includes('/api/v1/doctor/assigned-queue') &&
          res.request().method() === 'GET' &&
          res.status() === 200,
      );
      await doctorPage.goto('/doctor/assigned-queue');
      const queueBody = (await (await queueResponse).json()) as DoctorQueueResponse;

      const entry = queueBody.servicePoints
        .flatMap((point) => point.entries)
        .find((item) => item.visitCode === createdVisit.visitCode);
      expect(entry, 'walk-in visit must be present in the doctor queue').toBeTruthy();
      expect(entry!.visitType).toBe('WALK_IN');
      expect(entry!.patientCode).toBe(createdPatient.patientCode);
      expect(entry!.ticketNo).toBe(createdVisit.ticketNo);
      expect(entry!.queueNumber).toBe(createdVisit.queueNumber);
      expect(entry!.servingOrder).toBeGreaterThan(0);

      const queueRow = doctorPage.getByRole('row').filter({
        hasText: createdPatient.patientCode,
      });
      await expect(queueRow).toBeVisible();
      await expect(queueRow).toContainText('Walk-in');
      await expect(queueRow).toContainText(createdVisit.ticketNo);
      await expect(queueRow).toContainText(`#${entry!.servingOrder}`);
      await expect(queueRow).toContainText(NEW_PATIENT.fullName);
      await expect(doctorPage.getByText(visitCode).first()).toBeVisible();
    } finally {
      await doctorContext?.close();
      await receptionContext.close();
    }
  });

  test('edge: missing required identity field is rejected (no patient/visit created)', async ({
    browser,
  }) => {
    const context = await browser.newContext({ storageState: receptionState });
    const page = await context.newPage();

    try {
      await page.goto('/reception');
      await page.getByRole('button', { name: /^Tạo hồ sơ bệnh nhân/ }).click();
      const dialog = page.getByRole('dialog').filter({ hasText: 'Tạo hồ sơ bệnh nhân' });
      await expect(dialog).toBeVisible();

      let createPatientPosts = 0;
      page.on('request', (request) => {
        if (
          request.method() === 'POST' &&
          request.url().endsWith('/api/v1/reception/patients')
        ) {
          createPatientPosts += 1;
        }
      });

      await dialog.getByLabel('CCCD/VNeID').fill(`079${String(Date.now()).slice(-9)}`);
      // Full name deliberately left empty.
      await dialog.getByLabel('Ngày sinh').fill('01/01/1990');
      await dialog.getByLabel('Giới tính').selectOption({ label: 'Nam' });
      await dialog.getByLabel('Số điện thoại', { exact: true }).fill(`07${String(Date.now()).slice(-8)}`);
      await dialog.getByLabel('Địa chỉ thường trú').fill('Số 2 đường E2E, Quận 1, TP.HCM');

      await dialog.getByRole('button', { name: 'Tạo hồ sơ bệnh nhân' }).click();
      await expect(dialog.getByText('Họ và tên tối thiểu 2 ký tự')).toBeVisible();
      expect(createPatientPosts).toBe(0);

      // Still on the form, no created-profile state was rendered.
      await expect(dialog.getByRole('status')).toHaveCount(0);
    } finally {
      await context.close();
    }
  });

  test('edge: walk-in without a reason is rejected client-side (no visit POST)', async ({
    browser,
  }) => {
    const context = await browser.newContext({ storageState: receptionState });
    const page = await context.newPage();

    try {
      const patientCode = await patientCodeFor(pool, NEW_PATIENT.phone);
      await page.goto(`/reception/walk-in?patientCode=${encodeURIComponent(patientCode)}`);
      await expect(
        page.getByText('Đăng ký Khám Vãng lai tại Quầy'),
      ).toBeVisible();

      await page.locator('#departmentSelect').selectOption('2'); // seeded department 2 = Khoa Tiêu hóa

      let walkInPosts = 0;
      page.on('request', (request) => {
        if (
          request.method() === 'POST' &&
          request.url().endsWith('/api/v1/reception/visits/walk-in')
        ) {
          walkInPosts += 1;
        }
      });

      await page
        .getByRole('button', { name: /Tạo lượt khám & Chuyển sang phân buồng/ })
        .click();
      await expect(page.getByText('Lý do đến khám phải có ít nhất 5 ký tự')).toBeVisible();
      expect(walkInPosts).toBe(0);
    } finally {
      await context.close();
    }
  });

  test('edge: duplicate CCCD is blocked (no duplicate patient profile)', async ({ browser }) => {
    const context = await browser.newContext({ storageState: receptionState });
    const page = await context.newPage();

    try {
      await page.goto('/reception');
      await page.getByRole('button', { name: /^Tạo hồ sơ bệnh nhân/ }).click();
      const dialog = page.getByRole('dialog').filter({ hasText: 'Tạo hồ sơ bệnh nhân' });
      await expect(dialog).toBeVisible();

      await dialog.getByLabel('CCCD/VNeID').fill(NEW_PATIENT.cccd);
      await dialog.getByLabel('Họ và tên').fill(`BN Trùng CCCD ${RUN_TAG}`);
      await dialog.getByLabel('Ngày sinh').fill('02/02/1991');
      await dialog.getByLabel('Giới tính').selectOption({ label: 'Nữ' });
      await dialog.getByLabel('Số điện thoại', { exact: true }).fill(DUPLICATE_PHONE);
      await dialog.getByLabel('Địa chỉ thường trú').fill('Số 3 đường E2E, Quận 1, TP.HCM');

      const createPatientResponse = page.waitForResponse(
        (res) =>
          res.url().endsWith('/api/v1/reception/patients') &&
          res.request().method() === 'POST',
      );
      await dialog.getByRole('button', { name: 'Tạo hồ sơ bệnh nhân' }).click();
      const patientRes = await createPatientResponse;

      // Backend rule (CreatePatientAtReceptionService): 409 "CCCD đã tồn tại trong hệ thống".
      // The modal replaces the server detail with a generic alert, so assert the block, not the text.
      expect(patientRes.status()).toBe(409);
      await expect(dialog.getByRole('alert')).toContainText(
        'Không thể tạo hồ sơ bệnh nhân',
      );
      await expect(dialog.getByRole('status')).toHaveCount(0);

      const duplicates = await pool.query<{ count: string }>(
        'SELECT count(*) AS count FROM patients WHERE phone = $1',
        [DUPLICATE_PHONE],
      );
      expect(Number(duplicates.rows[0].count)).toBe(0);
    } finally {
      await context.close();
    }
  });

  test('edge: a second walk-in for the same patient on the same day is blocked', async ({
    browser,
  }) => {
    const context = await browser.newContext({ storageState: receptionState });
    const page = await context.newPage();

    try {
      const patientCode = await patientCodeFor(pool, NEW_PATIENT.phone);
      const before = await pool.query<{ count: string }>(
        'SELECT count(*) AS count FROM visits WHERE patient_id = $1',
        [createdPatientId],
      );
      expect(Number(before.rows[0].count)).toBe(1);

      await page.goto(`/reception/walk-in?patientCode=${encodeURIComponent(patientCode)}`);
      await expect(
        page.getByText('Đăng ký Khám Vãng lai tại Quầy'),
      ).toBeVisible();

      await page.locator('#departmentSelect').selectOption('2'); // seeded department 2 = Khoa Tiêu hóa
      await page.locator('#serviceSelect').selectOption('1'); // seeded examination service 1 = EX-GI-01
      await page.locator('#reasonForVisit').fill('Tái khám vãng lai trong cùng ngày');

      const createVisitResponse = page.waitForResponse(
        (res) =>
          res.url().endsWith('/api/v1/reception/visits/walk-in') &&
          res.request().method() === 'POST',
      );
      await page
        .getByRole('button', { name: /Tạo lượt khám & Chuyển sang phân buồng/ })
        .click();
      const visitRes = await createVisitResponse;

      expect(visitRes.status()).toBe(409);
      await expect(
        page.getByText(
          'Bệnh nhân đang có một lượt khám khác chưa hoàn tất trong ngày hôm nay.',
        ),
      ).toBeVisible();

      const after = await pool.query<{ count: string }>(
        'SELECT count(*) AS count FROM visits WHERE patient_id = $1',
        [createdPatientId],
      );
      expect(Number(after.rows[0].count)).toBe(1);
    } finally {
      await context.close();
    }
  });

  test('edge: walk-in outside reception working hours is rejected (WALK_IN_OUTSIDE_WORKING_HOURS)', async () => {
    // 12:00 is the lunch break between the morning (07:30-11:30) and afternoon (13:30-16:30)
    // reception windows. Picking a doctor + room must not bypass the working-hours gate.
    await setDemoClock(OUTSIDE_WORKING_HOURS_CLOCK);
    try {
      const countVisits = async (): Promise<number> => {
        const result = await pool.query<{ count: string }>(
          `SELECT count(*)::text AS count
             FROM visits v
             JOIN patients p ON p.id = v.patient_id
            WHERE p.patient_code = $1`,
          [SEEDED_PATIENT_CODE],
        );
        return Number(result.rows[0].count);
      };

      const before = await countVisits();
      const response = await fetch(`${API_URL}/api/v1/reception/visits/walk-in`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          Authorization: `Bearer ${receptionSession.accessToken}`,
        },
        body: JSON.stringify({
          patientCode: SEEDED_PATIENT_CODE,
          departmentId: '2',
          serviceId: '1',
          reasonForVisit: 'E2E DEMO-07: walk-in ngoài giờ tiếp nhận',
          priority: 'NORMAL',
          paymentMethod: 'CASHIER',
          isIdentityVerified: true,
          doctorId: '1',
          examinationRoomId: '1',
        }),
      });

      expect(response.status).toBe(409);
      const problem = (await response.json()) as { detail?: string };
      expect(problem.detail).toContain('[WALK_IN_OUTSIDE_WORKING_HOURS]');

      const after = await countVisits();
      expect(after).toBe(before);
    } finally {
      // Restore the working-hours base so the clock never leaks out of this spec.
      await setDemoClock(WALK_IN_CLOCK);
    }
  });
});

async function apiLogin(email: string): Promise<LoginResponse> {
  const response = await fetch(`${API_URL}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password: DEMO_PASSWORD }),
  });

  if (!response.ok) {
    throw new Error(`Login failed for ${email} (${response.status}): ${await response.text()}`);
  }

  return (await response.json()) as LoginResponse;
}

/**
 * Rebuilds the localStorage shape that Zustand persist (`medflow.auth`) and the axios
 * interceptor expect, so each Playwright context starts authenticated without another login
 * (login rate limit is 10/min/IP; one login per role for the whole spec).
 */
function storageStateFor(tokens: LoginResponse): BrowserStorageState {
  return {
    cookies: [],
    origins: [
      {
        origin: BASE_URL,
        localStorage: [
          { name: 'medflow.access_token', value: tokens.accessToken },
          { name: 'medflow.refresh_token', value: tokens.refreshToken },
          {
            name: 'medflow.auth',
            value: JSON.stringify({
              state: {
                user: tokens.user,
                accessToken: tokens.accessToken,
                refreshToken: tokens.refreshToken,
                sessionEpoch: 0,
              },
              version: 0,
            }),
          },
        ],
      },
    ],
  };
}

async function patientCodeFor(pool: Pool, phone: string): Promise<string> {
  const result = await pool.query<{ patient_code: string }>(
    'SELECT patient_code FROM patients WHERE phone = $1 ORDER BY id DESC LIMIT 1',
    [phone],
  );
  if (result.rowCount !== 1) {
    throw new Error(`Expected exactly one patient for phone ${phone}`);
  }
  return result.rows[0].patient_code;
}

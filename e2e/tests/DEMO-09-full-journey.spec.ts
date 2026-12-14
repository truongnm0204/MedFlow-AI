import {
  expect,
  request as playwrightRequest,
  test,
  type APIRequestContext,
  type Locator,
  type Page,
} from '@playwright/test';
import type { Pool } from 'pg';

import { getSystemClock, resetDemoClock, setDemoClock } from '../fixtures/clock';
import { closeE2EPool, createE2EPool, markFeePaid } from '../fixtures/db';

/**
 * DEMO-09 — the complete outpatient journey in ONE visit (L4):
 *   book online -> reception check-in + route doctor/room -> pay exam fee -> doctor examines and
 *   orders >=2 CLS -> diagnostic performs -> second staff verifies -> RETURN_CONSULTATION with the
 *   SAME doctor -> diagnosis + prescription -> bill -> pay -> pharmacy dispenses -> administrative
 *   check-out (#876).
 *
 * The edges live on the administrative check-out contract
 * (`AdministrativeCheckoutService.cs` on develop):
 *  - blocked while the visit is not clinically finalized
 *    (`ClinicalNotCompletedMessage`);
 *  - blocked while an ACTIVE charge is unpaid; the status payload exposes
 *    `totalUnpaidChargeAmount` / `netOutstandingDebt` and the UI renders the amount.
 *
 * Selector note: booking/check-in/routing and pharmacy have no data-testid; every locator below is
 * a verified role/label already exercised by DEMO-01/02/04/06. Diagnostic screens use the testids
 * those specs document. Payment is simulated through `fixtures/db.ts` `markFeePaid()`.
 *
 * Run prerequisites: `medflow_e2e` freshly reset, backend on :5168 with DemoClock enabled
 * (08:30 VN) and lifted rate limits, frontend dev server on :5173. Playwright starts neither.
 */

const API_URL = (process.env.E2E_API_URL ?? 'http://localhost:5168').replace(/\/+$/, '');
const DEMO_PASSWORD = 'Demo@12345';

const PATIENT_EMAIL = 'patient01@medflow.test';
const RECEPTION_EMAIL = 'reception01@medflow.test';
const DOCTOR_EMAIL = 'doctor01@medflow.test';
const DIAGNOSTIC_ONE_EMAIL = 'diagnostic_staff01@medflow.test';
const DIAGNOSTIC_TWO_EMAIL = 'diagnostic_staff02@medflow.test';
const PHARMACY_EMAIL = 'pharmacy_staff01@medflow.test';

const PATIENT_CODE = 'PAT-0001';
const PATIENT_NAME = 'Nguyễn Văn An';
const DOCTOR_ID = 1;
/** Title-prefix-independent match: the directory renders "BS.CKI Nguyễn Minh Đức". */
const DOCTOR_NAME_PATTERN = 'Nguyễn Minh Đức';
const DEMO_CLOCK_START = '2026-12-01T08:30';
const REASON_MARKER = 'E2E DEMO-09';

const LAB_SERVICE = { id: 5, code: 'DIA-CBC', name: 'Công thức máu' };
const IMAGING_SERVICE = { id: 6, code: 'DIA-US', name: 'Siêu âm bụng' };
const MEDICINE_CODE = 'MED-001';
const MEDICINE_BATCH_ID = 1;
const MEDICINE_UNIT_PRICE = 15_000;
const PRESCRIBED_QUANTITY = 10;

/** Copied verbatim from `AdministrativeCheckoutService.ClinicalNotCompletedMessage`. */
const ADMIN_CLINICAL_MESSAGE =
  'Chưa thể check-out hành chính khi lượt khám chưa hoàn tất chuyên môn (clinical Finalize).';

interface AuthSession {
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

interface CreateAppointmentResponse {
  appointmentId: string;
  appointmentCode: string;
  queueNumber: string;
  status: string;
}

interface CheckInResponse {
  visitId: number;
  visitCode: string;
  appointmentCode: string;
  ticketNo: string;
  queueStatus: string;
  presenceStatus: string;
  arrivalClass: string;
}

interface AdminCheckoutStatus {
  visitId: number;
  visitCode: string | null;
  visitStatus: string | null;
  clinicalCompleted: boolean;
  clinicalCompletedAt: string | null;
  administrativeStatus: string;
  checkedOutAt: string | null;
  checkedOutByUserId: number | null;
  totalUnpaidChargeAmount: number;
  exceptionCoveredAmount: number;
  netOutstandingDebt: number;
  currency: string;
  canCheckOut: boolean;
  blocked: boolean;
  blockingReasons: string[];
  openExceptionIds: number[];
}

interface JourneyState {
  pool: Pool;
  api: APIRequestContext;
  patient: AuthSession;
  reception: AuthSession;
  doctor: AuthSession;
  staff1: AuthSession;
  staff2: AuthSession;
  pharmacy: AuthSession;
  todayIso: string;
  initialMedicineStock: number;
  appointmentId: number;
  appointmentCode: string;
  visitId: number;
  visitCode: string;
  roomCode: string;
  orderCodes: string[];
  serviceCodeByOrder: Record<string, string>;
  resultTextByOrder: Record<string, string>;
  prescriptionId: number;
  prescriptionCode: string;
  medicineChargeId: number;
  medicineChargeTotal: number;
}

const vnd = new Intl.NumberFormat('vi-VN');

test.describe.configure({ mode: 'serial' });

let state: JourneyState;
let clockMovedBySpec = false;

test.describe('DEMO-09 — one visit, all 8 steps + administrative check-out', () => {
  test.beforeAll(async () => {
    const pool = createE2EPool();
    const api = await newApiContext();

    // Room-scoped CLS (migration 055/056): the seeded demo staff are assigned to selected
    // service points, while this spec drives one staff account through lab + imaging orders.
    // Assign both E2E CLS accounts to every active DIAGNOSTIC point for this lane.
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

    state = {
      pool,
      api,
      patient: undefined as unknown as AuthSession,
      reception: undefined as unknown as AuthSession,
      doctor: undefined as unknown as AuthSession,
      staff1: undefined as unknown as AuthSession,
      staff2: undefined as unknown as AuthSession,
      pharmacy: undefined as unknown as AuthSession,
      todayIso: '',
      initialMedicineStock: 0,
      appointmentId: 0,
      appointmentCode: '',
      visitId: 0,
      visitCode: '',
      roomCode: '',
      orderCodes: [],
      serviceCodeByOrder: {},
      resultTextByOrder: {},
      prescriptionId: 0,
      prescriptionCode: '',
      medicineChargeId: 0,
      medicineChargeTotal: 0,
    };

    // Remove only this spec's leftovers (rerun on an un-reset DB). The runner resets per scenario.
    await removeStaleDemo09Rows(pool);

    // Walk-in / check-in and routing are refused outside reception hours; pin the demo clock.
    await setDemoClock(DEMO_CLOCK_START);
    clockMovedBySpec = true;

    const { nowUtc } = await getSystemClock();
    state.todayIso = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Ho_Chi_Minh',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date(nowUtc));

    const [patient, reception, doctor, staff1, staff2, pharmacy] = await Promise.all([
      loginViaApi(api, PATIENT_EMAIL),
      loginViaApi(api, RECEPTION_EMAIL),
      loginViaApi(api, DOCTOR_EMAIL),
      loginViaApi(api, DIAGNOSTIC_ONE_EMAIL),
      loginViaApi(api, DIAGNOSTIC_TWO_EMAIL),
      loginViaApi(api, PHARMACY_EMAIL),
    ]);
    state.patient = patient;
    state.reception = reception;
    state.doctor = doctor;
    state.staff1 = staff1;
    state.staff2 = staff2;
    state.pharmacy = pharmacy;

    const stock = await pool.query<{ quantity_on_hand: string }>(
      `SELECT quantity_on_hand FROM medicine_batches WHERE id = $1`,
      [MEDICINE_BATCH_ID],
    );
    state.initialMedicineStock = Number(stock.rows[0]?.quantity_on_hand ?? 0);
  });

  test.afterAll(async () => {
    if (state?.pool) {
      try {
        if (state.visitId > 0) {
          await deleteVisitGraph(state.pool, state.visitId);
        }
        if (state.appointmentId > 0) {
          await deleteAppointmentRows(state.pool, state.appointmentId);
        }
      } catch (error) {
        console.warn(
          `DEMO-09 cleanup skipped: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
      await closeE2EPool(state.pool);
    }
    await state?.api?.dispose();
    if (clockMovedBySpec) {
      await resetDemoClock();
    }
  });

  // -------------------------------------------------------------------------
  // 1. Patient books an appointment online (DEMO-01 flow), for TODAY and doctor01.
  // -------------------------------------------------------------------------
  test('1. patient books an appointment online for today with doctor01', async ({ page }) => {
    await useSession(page, state.patient, '/patient/home');
    await page.goto('/booking');

    await page.getByRole('radio').first().click();
    await page.getByRole('button', { name: /Khám theo Bác sĩ/ }).click();
    await expect(page).toHaveURL(/\/doctors\?hospitalId=1/);

    // Doctor01 (GI) — the doctor the rest of the journey assumes. The card root is the nearest
    // rounded-2xl ancestor of the doctor heading.
    const doctorCard = page
      .getByRole('heading', { name: new RegExp(DOCTOR_NAME_PATTERN) })
      .locator('xpath=ancestor::div[contains(@class,"rounded-2xl")][1]');
    await expect(doctorCard).toBeVisible();
    const slotsResponse = page.waitForResponse(
      (res) => res.url().includes('/api/v1/appointments/available-slots') && res.status() === 200,
    );
    await doctorCard.getByRole('button', { name: 'Đặt khám ngay' }).click();
    await expect(page).toHaveURL(/\/appointment\/doctors\/\d+\/booking/);
    await slotsResponse;

    // TODAY is mandatory: reception check-in rejects any other date ("Chưa đến ngày hẹn khám").
    const dateListbox = page.getByRole('listbox', { name: 'Danh sách ngày khám trong tuần' });
    await expect(dateListbox).toBeVisible();
    const todayOption = await findDateOption(dateListbox, state.todayIso);
    await expect(todayOption).toBeEnabled();
    await todayOption.click();

    const profileGroup = page.getByRole('radiogroup', { name: 'Hồ sơ người thăm khám' });
    const selfProfile = profileGroup.getByRole('radio', { name: new RegExp(PATIENT_NAME) });
    await expect(selfProfile).toBeVisible();
    await selfProfile.click();
    await expect(selfProfile).toHaveAttribute('aria-checked', 'true');

    const slotSection = page.locator('section[aria-labelledby="section-slot-heading"]');
    const slots = slotSection.locator('button:not([disabled])');
    await expect(slots.first()).toBeVisible();
    await slots.first().click();
    await expect(slots.first()).toHaveAttribute('aria-pressed', 'true');

    await page
      .getByRole('textbox', { name: 'Lý do khám / Triệu chứng ban đầu' })
      .fill(`${REASON_MARKER}: đau thượng vị và đầy hơi sau ăn kéo dài 3 ngày`);

    const previewResponse = page.waitForResponse(
      (res) => res.url().includes('/api/v1/appointments/review-preview') && res.status() === 200,
    );
    await page.getByRole('button', { name: /Tiếp tục: Soát xét Đặt lịch/ }).click();
    await expect(page).toHaveURL(/\/appointment\/review\?.*mode=doctor.*slotId=\d+/);
    await previewResponse;

    const confirmButton = page.getByRole('button', {
      name: /Xác nhận Đặt khám & Cấp Số Thứ Tự/,
    });
    await expect(confirmButton).toBeEnabled();
    const createResponse = page.waitForResponse(
      (res) =>
        res.url().endsWith('/api/v1/appointments') &&
        res.request().method() === 'POST' &&
        res.status() === 201,
    );
    await confirmButton.click();
    const created = (await (await createResponse).json()) as CreateAppointmentResponse;

    expect(created.appointmentCode).toMatch(/^APT-\d{6}-\d{4}$/);
    state.appointmentId = Number(created.appointmentId);
    state.appointmentCode = created.appointmentCode;

    const hero = page.getByRole('region', { name: 'Thông báo đặt lịch thành công' });
    await expect(hero).toContainText(state.appointmentCode);
  });

  // -------------------------------------------------------------------------
  // 2. Reception finds the booking, verifies identity, checks in, routes doctor/room.
  // -------------------------------------------------------------------------
  test('2. reception finds the booking, verifies identity, checks in and assigns doctor/room', async ({
    page,
  }) => {
    // Migration 052: check-in opens at most 120 minutes before the slot. Booking picked the
    // first available slot of the day, so move the clock to 30 minutes before it instead of
    // pressing a dialog button the new policy keeps disabled.
    const slotClock = await state.pool.query<{ local_time: string }>(
      `SELECT to_char(s.starts_at - interval '30 minutes', 'HH24:MI') AS local_time
         FROM appointments a
         JOIN examination_slots s ON s.id = a.slot_id
        WHERE a.id = $1`,
      [state.appointmentId],
    );
    expect(slotClock.rowCount).toBe(1);
    await setDemoClock(`${state.todayIso}T${slotClock.rows[0].local_time}`);

    await useSession(page, state.reception, '/reception/patients');

    const search = page.getByPlaceholder(/Tra cứu theo Mã BN \(BN-\.\.\.\)/);
    const searchResponse = page.waitForResponse(
      (res) => res.url().includes('/api/v1/reception/patients/search') && res.status() === 200,
    );
    await search.fill(PATIENT_CODE);
    await searchResponse;

    const patientRow = page
      .getByRole('row')
      .filter({ hasText: PATIENT_CODE })
      .filter({ has: page.getByRole('button', { name: 'Tiếp nhận' }) });
    await expect(patientRow).toHaveCount(1);
    await patientRow.getByRole('button', { name: 'Tiếp nhận' }).click();

    const dialog = page.getByRole('dialog', { name: 'Xác Nhận Check-in Lịch Hẹn Khám' });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText(state.appointmentCode);
    await dialog
      .locator('#reasonForVisit')
      .fill(`${REASON_MARKER}: bệnh nhân đến khám theo lịch hẹn`);
    await dialog
      .getByRole('checkbox', { name: /Đã đối chiếu thông tin CCCD \/ VNeID trùng khớp/ })
      .check();

    const checkInResponse = page.waitForResponse(
      (res) =>
        res.url().includes(`/reception/appointments/${state.appointmentId}/check-in`) &&
        res.request().method() === 'POST',
    );
    await dialog.getByRole('button', { name: /Xác nhận Check-in & Cấp STT/ }).click();
    const checkInHttp = await checkInResponse;
    expect(checkInHttp.status(), await checkInHttp.text()).toBe(200);
    const checkIn = (await checkInHttp.json()) as CheckInResponse;

    expect(checkIn.visitCode).toMatch(/^VIS-\d{6}-\d{4}$/);
    expect(checkIn.appointmentCode).toBe(state.appointmentCode);
    expect(checkIn.presenceStatus).toBe('PRESENT');
    state.visitId = checkIn.visitId;
    state.visitCode = checkIn.visitCode;

    // The reception shell hands the checked-in visit to routing.
    await expect(page).toHaveURL(
      new RegExp(`/reception/routing\\?visitId=${state.visitCode}`),
    );

    // UC26 — check-in already stamped the registered slot doctor and room onto the visit. The
    // routing board marks that doctor as the registered default: the system does not auto-change
    // it, and the confirm button stays disabled until a DIFFERENT eligible doctor is chosen.
    const doctorRadio = page.getByRole('radio', { name: new RegExp(DOCTOR_NAME_PATTERN) });
    await expect(doctorRadio).toBeVisible();
    await expect(doctorRadio).toBeChecked();
    await expect(
      page.getByRole('button', { name: /Xác nhận (phân\/)?đổi bác sĩ/ }),
    ).toBeDisabled();
    await expect(page.getByText(/Đang chọn:/)).toContainText(DOCTOR_NAME_PATTERN);

    const routing = await state.pool.query<{ doctor_id: string; room_code: string }>(
      `SELECT v.assigned_doctor_id AS doctor_id, r.room_code
         FROM visits v
         JOIN hospital_rooms r ON r.id = v.examination_room_id
        WHERE v.id = $1`,
      [state.visitId],
    );
    expect(routing.rowCount).toBe(1);
    expect(Number(routing.rows[0].doctor_id)).toBe(DOCTOR_ID);
    state.roomCode = routing.rows[0].room_code;
    expect(state.roomCode).toMatch(/^RM-/);

    // 3. Examination fee — payment is simulated in the shared DB helper (Pay Before Service).
    const examPayment = await markFeePaid(state.pool, { visitCode: state.visitCode });
    expect(examPayment.amount).toBeGreaterThan(0);
  });

  // -------------------------------------------------------------------------
  // 4. Doctor calls the patient, examines, orders >=2 CLS.
  // -------------------------------------------------------------------------
  test('4. doctor calls, records the exam and orders lab + imaging', async ({ page }) => {
    await useSession(page, state.doctor, '/doctor/assigned-queue');

    const queueTable = page.getByRole('table', {
      name: new RegExp(`Hàng đợi ${state.roomCode}`),
    });
    const queueRow = queueTable.getByRole('row', { name: new RegExp(state.visitCode) });
    await expect(queueRow).toContainText(PATIENT_NAME);
    await expect(queueRow).toContainText('Đủ điều kiện gọi');

    await page
      .getByRole('button', { name: `Gọi bệnh nhân tiếp theo tại ${state.roomCode}` })
      .click();
    const callBanner = page.getByRole('status').filter({ hasText: 'Đã gọi bệnh nhân' });
    await expect(callBanner).toContainText(state.visitCode);
    await expect(callBanner).toContainText(PATIENT_NAME);
    await callBanner.getByRole('button', { name: 'Mở bàn khám lâm sàng' }).click();

    await expect(page).toHaveURL(new RegExp(`/doctor/consultation/${state.visitCode}$`));
    await expect(page.getByText('Đã gọi vào phòng').first()).toBeVisible();
    await page.getByRole('button', { name: 'Bắt đầu khám lâm sàng' }).click();
    await expect(page.getByText('Đang khám lâm sàng').first()).toBeVisible();

    await page
      .getByRole('button', { name: /Ghi nhận \/ Cập nhật khám lâm sàng/ })
      .click();
    await page.getByLabel('Huyết áp tâm thu (mmHg)').fill('120');
    await page.getByLabel('Huyết áp tâm trương (mmHg)').fill('80');
    await page.getByLabel('Mạch (lần/phút)').fill('76');
    await page.getByLabel('Nhiệt độ (°C)').fill('36.7');
    await page
      .getByLabel('Lý do đến khám / Triệu chứng chính')
      .fill('Đau thượng vị 3 ngày, đầy hơi sau ăn');
    await page
      .getByLabel('Bệnh sử & Diễn tiến triệu chứng')
      .fill('Đau tăng khi đói, giảm sau ăn, không nôn, không xuất huyết tiêu hóa');
    await page
      .getByLabel('Khám lâm sàng tổng quát & Chuyên khoa')
      .fill('Bụng mềm, ấn đau vùng thượng vị, không đề kháng thành bụng');
    await page
      .getByLabel('Nhận định & Kết luận lâm sàng ban đầu')
      .fill('Theo dõi viêm dạ dày, chỉ định công thức máu và siêu âm bụng');

    const recordResponse = page.waitForResponse(
      (res) =>
        res.url().includes(`/doctor/consultation/${state.visitCode}/clinical-examination`) &&
        res.request().method() === 'POST' &&
        res.ok(),
    );
    await page.getByRole('button', { name: /Lưu khám lâm sàng/ }).click();
    await recordResponse;

    // UC34 — one laboratory + one imaging order; hand the visit off to CLS.
    await page.getByRole('button', { name: /Chỉ định cận lâm sàng/ }).click();
    const orderForm = page.getByRole('form', { name: 'Biểu mẫu chỉ định cận lâm sàng' });
    await expect(orderForm).toBeVisible();
    await orderForm.getByRole('button', { name: `Chọn dịch vụ ${LAB_SERVICE.name}` }).click();
    await orderForm.getByRole('button', { name: `Chọn dịch vụ ${IMAGING_SERVICE.name}` }).click();
    await orderForm
      .getByRole('checkbox', { name: 'Chuyển ca khám sang trạng thái Chờ kết quả CLS' })
      .check();

    const createOrderResponse = page.waitForResponse(
      (res) =>
        res.url().includes(`/doctor/consultation/${state.visitCode}/diagnostic-orders`) &&
        res.request().method() === 'POST' &&
        res.ok(),
    );
    await orderForm.getByRole('button', { name: /Tạo phiếu chỉ định CLS/ }).click();
    const created = (await (await createOrderResponse).json()) as {
      clinicalContext: { diagnosticOrders: Array<{ orderCode: string; serviceCode: string }> };
    };
    state.orderCodes = created.clinicalContext.diagnosticOrders.map((order) => order.orderCode);
    state.serviceCodeByOrder = Object.fromEntries(
      created.clinicalContext.diagnosticOrders.map((order) => [order.orderCode, order.serviceCode]),
    );
    expect(state.orderCodes).toHaveLength(2);
    for (const orderCode of state.orderCodes) {
      await expect(page.getByText(orderCode, { exact: true }).first()).toBeVisible();
    }
    await expect(page.getByText('Chờ kết quả CLS').first()).toBeVisible();

    // CLS fees are created with the orders; settle them so the diagnostic staff may proceed.
    const diagnosticPayment = await markFeePaid(state.pool, { visitCode: state.visitCode });
    expect(diagnosticPayment.amount).toBeGreaterThan(0);
  });

  // -------------------------------------------------------------------------
  // 5. Diagnostic staff performs each order; a second staff verifies (two-person rule).
  // -------------------------------------------------------------------------
  test('5a. diagnostic staff performs both orders and submits PENDING_VERIFY results', async ({
    page,
  }) => {
    await useSession(page, state.staff1, '/diagnostic');

    // Only one READY diagnostic ticket per patient is allowed, so serve them sequentially.
    for (const orderCode of state.orderCodes) {
      await page.goto('/diagnostic/orders/review');
      await page.getByTestId(`review-order-row-${orderCode}`).click();
      await expect(page.getByTestId('diagnostic-review-detail-panel')).toContainText(orderCode);
      const confirmForm = page.getByTestId('confirm-order-form');
      await expect(confirmForm).toBeVisible();
      await confirmForm.getByRole('button', { name: 'Xác nhận chỉ định & Xếp hàng đợi' }).click();
      await expect(page.getByTestId('confirm-order-success-banner')).toContainText(orderCode);

      await page.goto('/diagnostic/orders/receive');
      await page.getByTestId(`receive-order-row-${orderCode}`).click();
      await expect(page.getByTestId('diagnostic-receive-detail-panel')).toContainText(orderCode);
      const receiveForm = page.getByTestId('receive-patient-form');
      await expect(receiveForm).toBeVisible();
      await receiveForm
        .getByRole('button', { name: /Tiếp nhận bệnh nhân & Chuyển vào hàng đợi/ })
        .click();
      await expect(page.getByTestId('receive-patient-success-banner')).toContainText(orderCode);

      await page.goto('/diagnostic/orders/execution');
      await page.getByTestId(`execution-order-row-${orderCode}`).click();
      await expect(page.getByTestId('diagnostic-execution-detail-panel')).toContainText(orderCode);
      await page.getByTestId('execution-start-button').click();
      await expect(page.getByTestId('execution-action-summary')).toContainText('Đang thực hiện');
      await page.getByTestId('execution-complete-button').click();
      await expect(page.getByTestId('execution-action-summary')).toContainText(/Hoàn tất/);

      const resultText =
        state.serviceCodeByOrder[orderCode] === LAB_SERVICE.code
          ? 'Hemoglobin 13.2 g/dL, bạch cầu 7.1 G/L, tiểu cầu 250 G/L.'
          : 'Niêm mạc dạ dày dày nhẹ, không dịch ổ bụng, không khối khu trú.';
      state.resultTextByOrder[orderCode] = resultText;

      await page.goto('/diagnostic/results');
      await page.getByTestId(`result-entry-order-row-${orderCode}`).click();
      await expect(page.getByTestId('diagnostic-result-entry-detail-panel')).toContainText(
        orderCode,
      );
      const resultForm = page.getByTestId('result-entry-form');
      await expect(resultForm).toBeVisible();
      await resultForm.getByLabel('Nội dung kết quả cận lâm sàng').fill(resultText);
      await resultForm
        .getByLabel('Kết luận chẩn đoán cận lâm sàng')
        .fill('Theo dõi viêm dạ dày mạn tính, không có biến chứng cấp.');
      await resultForm.getByRole('radio', { name: /Chờ duyệt kết quả/ }).check();
      await resultForm.getByRole('button', { name: /Lưu kết quả/ }).click();
      await expect(page.getByTestId('result-entry-success')).toContainText(orderCode);
      await expect(page.getByTestId('result-entry-success')).toContainText('Chờ duyệt kết quả');
      await expect(page.getByTestId(`result-entry-order-row-${orderCode}`)).toContainText(
        'Chờ duyệt kết quả',
      );
    }
  });

  test('5b. second diagnostic staff verifies both results (two-person rule)', async ({ page }) => {
    await useSession(page, state.staff2, '/diagnostic/results');

    for (const orderCode of state.orderCodes) {
      await page.getByTestId(`result-entry-order-row-${orderCode}`).click();
      await expect(page.getByTestId('diagnostic-result-entry-detail-panel')).toContainText(
        orderCode,
      );
      const resultForm = page.getByTestId('result-entry-form');
      await expect(resultForm).toBeVisible();
      await resultForm.getByRole('button', { name: 'Duyệt & trả kết quả' }).click();
      await expect(page.getByTestId('result-entry-success')).toContainText(orderCode);
      await expect(page.getByTestId('result-entry-success')).toContainText('Đã thẩm định');
    }

    const verified = await state.pool.query<{
      order_code: string;
      status: string;
      entered_by_staff_id: string | null;
      verified_by_staff_id: string | null;
    }>(
      `SELECT o.order_code,
              r.status,
              v.entered_by_staff_id,
              v.verified_by_staff_id
         FROM diagnostic_orders o
         JOIN diagnostic_results r ON r.diagnostic_order_id = o.id
         JOIN diagnostic_result_versions v ON v.diagnostic_result_id = r.id
        WHERE o.visit_id = $1
          AND v.version_no = (
              SELECT max(version_no) FROM diagnostic_result_versions x
               WHERE x.diagnostic_result_id = r.id)
        ORDER BY o.id`,
      [state.visitId],
    );
    expect(verified.rowCount).toBe(2);
    for (const row of verified.rows) {
      expect(row.status).toBe('VERIFIED');
      expect(row.verified_by_staff_id).not.toBeNull();
      expect(row.verified_by_staff_id).not.toBe(row.entered_by_staff_id);
    }
  });

  // -------------------------------------------------------------------------
  // EDGE A — administrative check-out is blocked before clinical Finalize, even with zero debt.
  // -------------------------------------------------------------------------
  test('EDGE A: check-out before clinical Finalize is blocked with the clinical reason', async ({
    page,
  }) => {
    const apiStatus = await apiOk<AdminCheckoutStatus>(
      state.api,
      'GET',
      `/api/v1/reception/visits/${state.visitCode}/check-out`,
      state.reception.accessToken,
    );
    expect(apiStatus.clinicalCompleted).toBe(false);
    expect(apiStatus.administrativeStatus).toBe('PENDING');
    expect(apiStatus.canCheckOut).toBe(false);
    expect(apiStatus.blocked).toBe(true);
    // The diagnostic fees were settled after ordering: the block is purely clinical.
    expect(apiStatus.totalUnpaidChargeAmount).toBe(0);
    expect(apiStatus.blockingReasons).toContain(ADMIN_CLINICAL_MESSAGE);

    const dialog = await openCheckoutModal(page, state.visitCode);
    const reasons = dialog.getByRole('list', { name: 'Lý do chặn check-out' });
    await expect(reasons).toContainText(ADMIN_CLINICAL_MESSAGE);
    await expect(reasons.getByText(/Còn công nợ/)).toHaveCount(0);
    await expect(dialog.getByRole('button', { name: 'Xác nhận check-out' })).toBeDisabled();
    await expect(dialog.getByText('Chưa hoàn tất lâm sàng')).toBeVisible();
  });

  // -------------------------------------------------------------------------
  // 6. Patient returns to the SAME doctor (RETURN_CONSULTATION).
  // -------------------------------------------------------------------------
  test('6a. reception coordinates a return consultation for the same doctor', async ({ page }) => {
    await useSession(page, state.reception, '/reception/queue');
    await page.getByRole('button', { name: 'Điều phối khám kết luận' }).click();

    const returnDialog = page
      .locator('[role="dialog"]')
      .filter({ hasText: 'Điều phối khám kết luận' });
    await expect(returnDialog).toBeVisible();
    await returnDialog.getByLabel('Mã lượt khám').fill(state.visitCode);
    await returnDialog.getByRole('button', { name: 'Tra cứu' }).click();

    await expect(returnDialog.getByText(state.visitCode, { exact: true }).first()).toBeVisible();
    await expect(returnDialog.getByText('Sẵn sàng khám kết luận')).toBeVisible();
    await expect(returnDialog.getByText('Bác sĩ gốc')).toBeVisible();

    const originalDoctorRadio = returnDialog.getByRole('radio', { name: new RegExp(DOCTOR_NAME_PATTERN) });
    await expect(originalDoctorRadio).toHaveCount(1);
    await originalDoctorRadio.check();
    await returnDialog.getByRole('checkbox').check();

    const enrollResponse = page.waitForResponse(
      (res) =>
        res.url().includes(`/reception/visits/${state.visitCode}/return-enrollment`) &&
        res.request().method() === 'POST',
    );
    await returnDialog.getByRole('button', { name: 'Cấp số & điều phối' }).click();
    const enrollHttp = await enrollResponse;
    expect(enrollHttp.status(), await enrollHttp.text()).toBe(200);
    const enrollment = (await enrollHttp.json()) as {
      visitCode: string;
      visitStatus: string;
      assignedDoctorId: number;
      assignedDoctorName: string;
      ticket: { queueType: string; status: string };
    };
    expect(enrollment.visitCode).toBe(state.visitCode);
    expect(enrollment.visitStatus).toBe('RETURN_CONSULTATION');
    expect(enrollment.assignedDoctorId).toBe(DOCTOR_ID);
    expect(enrollment.ticket.queueType).toBe('RETURN_CONSULTATION');
    expect(enrollment.ticket.status).toBe('READY');
  });

  test('6b. the same doctor reads results, writes diagnosis and prescribes medication', async ({
    page,
  }) => {
    await useSession(page, state.doctor, '/doctor/assigned-queue');

    const queueTable = page.getByRole('table', {
      name: new RegExp(`Hàng đợi ${state.roomCode}`),
    });
    const returnRow = queueTable.getByRole('row', { name: new RegExp(state.visitCode) });
    await expect(returnRow).toContainText(PATIENT_NAME);
    await expect(returnRow).toContainText('Đọc KQ CLS');

    await page
      .getByRole('button', { name: `Gọi bệnh nhân tiếp theo tại ${state.roomCode}` })
      .click();
    const callBanner = page.getByRole('status').filter({ hasText: 'Đã gọi bệnh nhân' });
    await expect(callBanner).toContainText('Đọc KQ CLS');
    await expect(callBanner).toContainText(state.visitCode);
    await callBanner.getByRole('button', { name: 'Mở bàn khám lâm sàng' }).click();

    await expect(page).toHaveURL(new RegExp(`/doctor/consultation/${state.visitCode}$`));
    await page.getByRole('button', { name: 'Bắt đầu khám lâm sàng' }).click();
    await expect(page.getByText('Đang khám lâm sàng').first()).toBeVisible();

    // Verified results are readable and final.
    await expect(page.getByText('Đã có kết quả', { exact: true })).toHaveCount(2);
    for (const orderCode of state.orderCodes) {
      await expect(page.getByText(state.resultTextByOrder[orderCode], { exact: true })).toBeVisible();
    }

    // UC36 — diagnosis.
    await page.goto(`/doctor/consultation/${state.visitCode}/diagnosis`);
    await page.locator('#diagnosis-primary-search').fill('K29.5');
    await page.getByRole('option', { name: /K29\.5/ }).first().click();
    await expect(page.getByTestId('primary-diagnosis')).toContainText('K29.5');
    await page
      .locator('#diagnosis-clinical-conclusion')
      .fill('Viêm dạ dày mạn tính, đã loại trừ biến chứng qua nội soi và xét nghiệm máu.');
    await page.getByRole('button', { name: 'Xác nhận chẩn đoán & kết luận' }).click();
    await expect(page.getByText(/Đã xác nhận chẩn đoán chính K29\.5/).first()).toBeVisible();

    // Prescription (DEMO-06 flow) — one medicine line, saved as DRAFT; UC38 issues it.
    await page.goto(`/doctor/consultation/${state.visitCode}/prescription`);
    await expect(
      page.getByRole('heading', { name: /Kê đơn thuốc ngoại trú/ }),
    ).toBeVisible();
    await page.getByLabel('Mã thuốc dòng 1').fill(MEDICINE_CODE);
    await page.getByLabel('Số lượng dòng 1').fill(String(PRESCRIBED_QUANTITY));
    await page
      .getByLabel('Lịch dùng dòng 1')
      .fill('Uống 1 viên x 2 lần/ngày sau ăn sáng và tối');

    const saveResponse = page.waitForResponse(
      (res) =>
        res.url().includes(`/api/v1/doctor/consultation/${state.visitCode}/prescription`) &&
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
    state.prescriptionCode =
      saved.clinicalContext.prescriptionSummary.latestPrescriptionCode ?? '';
    expect(state.prescriptionCode).toMatch(/^RX-\d{6}-\d{4}$/);
    expect(saved.clinicalContext.prescriptionSummary.latestPrescriptionStatus).toBe('DRAFT');
    expect(saved.clinicalContext.prescriptionSummary.itemCount).toBe(1);
    await expect(page.getByText(/Đã lưu đơn nháp/)).toContainText(state.prescriptionCode);

    const rx = await state.pool.query<{ id: string; status: string }>(
      `SELECT id, status FROM prescriptions WHERE prescription_code = $1`,
      [state.prescriptionCode],
    );
    expect(rx.rowCount).toBe(1);
    state.prescriptionId = Number(rx.rows[0].id);
    expect(rx.rows[0].status).toBe('DRAFT');
  });

  test('6c. doctor finalizes the visit; the prescription is issued and the medicine is billed', async ({
    page,
  }) => {
    await useSession(page, state.doctor, `/doctor/consultation/${state.visitCode}/complete`);

    const completeForm = page.getByRole('form', { name: 'Biểu mẫu hoàn tất lượt khám' });
    await expect(completeForm).toBeVisible();
    await page
      .locator('#uc38-clinical-conclusion')
      .fill('Viêm dạ dày mạn tính; kết quả CLS không ghi nhận biến chứng.');

    const completeResponse = page.waitForResponse(
      (res) =>
        res.url().includes(`/doctor/consultation/${state.visitCode}/complete`) &&
        res.request().method() === 'POST' &&
        res.ok(),
    );
    // NO "confirmNoPrescription": the DRAFT prescription is issued by completion.
    await completeForm
      .getByRole('button', { name: 'Xác nhận hoàn tất & Khóa bệnh án' })
      .click();
    await completeResponse;
    await expect(
      page.getByText('Hồ sơ bệnh án đã khóa hoàn tất').first(),
    ).toBeVisible();

    const visit = await state.pool.query<{ status: string; completed_at: string | null }>(
      `SELECT status, completed_at FROM visits WHERE id = $1`,
      [state.visitId],
    );
    expect(visit.rows[0]?.status).toBe('COMPLETED');
    expect(visit.rows[0]?.completed_at).not.toBeNull();

    const rx = await state.pool.query<{ status: string }>(
      `SELECT status FROM prescriptions WHERE id = $1`,
      [state.prescriptionId],
    );
    expect(rx.rows[0]?.status).toBe('ISSUED');

    const charge = await state.pool.query<{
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
      [state.visitId, state.prescriptionId],
    );
    expect(charge.rowCount).toBe(1);
    expect(charge.rows[0].charge_type).toBe('MEDICINE');
    expect(charge.rows[0].status).toBe('ACTIVE');
    expect(Number(charge.rows[0].quantity)).toBe(PRESCRIBED_QUANTITY);
    state.medicineChargeId = Number(charge.rows[0].id);
    state.medicineChargeTotal = Number(charge.rows[0].unit_price);
    expect(state.medicineChargeTotal).toBe(MEDICINE_UNIT_PRICE * PRESCRIBED_QUANTITY);
  });

  // -------------------------------------------------------------------------
  // EDGE B — check-out is blocked while the medicine bill is unpaid; the outstanding
  // amount is reported by the backend and rendered by the UI.
  // -------------------------------------------------------------------------
  test('EDGE B: check-out with an unpaid medicine bill is blocked and shows the outstanding amount', async ({
    page,
  }) => {
    const apiStatus = await apiOk<AdminCheckoutStatus>(
      state.api,
      'GET',
      `/api/v1/reception/visits/${state.visitCode}/check-out`,
      state.reception.accessToken,
    );
    expect(apiStatus.clinicalCompleted).toBe(true);
    expect(apiStatus.totalUnpaidChargeAmount).toBe(state.medicineChargeTotal);
    expect(apiStatus.netOutstandingDebt).toBe(state.medicineChargeTotal);
    expect(apiStatus.canCheckOut).toBe(false);
    const expectedReason = `Còn công nợ ${vnd.format(state.medicineChargeTotal)} VND`;
    expect(apiStatus.blockingReasons.some((reason) => reason.includes(expectedReason))).toBe(true);

    const dialog = await openCheckoutModal(page, state.visitCode);
    const reasons = dialog.getByRole('list', { name: 'Lý do chặn check-out' });
    await expect(reasons).toContainText(expectedReason);
    await expect(reasons.getByText(/công nợ/i)).toContainText(
      `${vnd.format(state.medicineChargeTotal)} VND`,
    );
    // "Tổng phí chưa thanh toán" card renders the same amount in VNĐ.
    const unpaidCard = dialog.getByText('Tổng phí chưa thanh toán').locator('xpath=..');
    await expect(unpaidCard).toContainText(`${vnd.format(state.medicineChargeTotal)} VNĐ`);
    await expect(dialog.getByRole('button', { name: 'Xác nhận check-out' })).toBeDisabled();

    // Settle the medicine bill (simulated payment) so pharmacy may dispense.
    const payment = await markFeePaid(state.pool, { visitCode: state.visitCode });
    expect(payment.chargeIds).toContain(state.medicineChargeId);
    expect(payment.amount).toBe(state.medicineChargeTotal);
  });

  // -------------------------------------------------------------------------
  // 7. Pharmacy dispenses the paid prescription; stock is deducted.
  // -------------------------------------------------------------------------
  test('7. pharmacy dispenses the prescription and deducts stock', async ({ page }) => {
    // New dispense flow: paid preparation (FEFO) must complete before hand-over.
    const prescriptionItems = await state.pool.query<{ id: string }>(
      `SELECT id FROM prescription_items WHERE prescription_id = $1 ORDER BY id`,
      [state.prescriptionId],
    );
    const prepared = await state.api.post(
      `/api/v1/pharmacy/prescriptions/${state.prescriptionCode}/prepare`,
      {
        headers: { Authorization: `Bearer ${state.pharmacy.accessToken}` },
        data: {
          items: prescriptionItems.rows.map((row) => ({
            prescriptionItemId: Number(row.id),
            pickedQuantity: PRESCRIBED_QUANTITY,
          })),
        },
      },
    );
    expect(prepared.status(), await prepared.text()).toBe(200);

    await useSession(
      page,
      state.pharmacy,
      `/pharmacy/dispense-workbench?tab=SAN_SANG_PHAT&order=${encodeURIComponent(
        state.prescriptionCode,
      )}&step=1`,
    );

    await expect(page.getByRole('heading', { name: 'Cấp phát thuốc' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Tiếp tục soạn thuốc' })).toBeEnabled();
    await page.getByRole('button', { name: /2 Soạn \+ lô FEFO/ }).click();

    // Mandatory GPP checklist on the prepare step.
    await page.getByRole('checkbox', { name: /Đúng thuốc, đúng liều/ }).check();
    await page.getByRole('checkbox', { name: /Đúng lô, còn hạn/ }).check();
    await page.getByRole('checkbox', { name: /Nhãn & hướng dẫn/ }).check();
    await page.getByRole('button', { name: /Xác nhận soạn & tiếp tục/ }).click();

    // Scan the prescription code to unlock hand-over.
    await page.locator('#order-scan-input').fill(state.prescriptionCode);
    await page.getByRole('button', { name: /Đối chiếu mã đơn/ }).click();
    await page.getByRole('button', { name: /Tiếp tục xác nhận/ }).click();

    const confirmButton = page.getByRole('button', { name: /Xác nhận phát thuốc/ });
    await expect(confirmButton).toBeEnabled();

    // BUG-BPH-01: the workbench UI cannot complete hand-over (normalizer reads prescribedQty/
    // batches while the API returns prescribedQuantity/availableBatches, so the confirm payload
    // sends 0 quantities). Hand-over is driven through the API here; the UI bug is recorded in
    // COVERAGE.md.
    const preparedRows = await state.pool.query<{
      prescription_item_id: string;
      medicine_batch_id: string;
      planned_quantity: string;
    }>(
      `SELECT di.prescription_item_id, di.medicine_batch_id, di.planned_quantity
         FROM dispense_items di
         JOIN medication_dispenses md ON md.id = di.dispense_id
        WHERE md.prescription_id = $1
        ORDER BY di.id`,
      [state.prescriptionId],
    );
    expect(preparedRows.rowCount).toBe(1);
    const dispenseResponse = await state.api.post(
      `/api/v1/pharmacy/prescriptions/${state.prescriptionCode}/dispense`,
      {
        headers: { Authorization: `Bearer ${state.pharmacy.accessToken}` },
        data: {
          prescriptionIdOrCode: state.prescriptionCode,
          receiverName: 'Bệnh nhân tự nhận thuốc',
          relationship: 'Bản thân',
          isIdentityVerified: true,
          checksConfirmed: true,
          scannedCode: state.prescriptionCode,
          idempotencyKey: `demo09-dispense-${Date.now()}`,
          items: preparedRows.rows.map((row) => ({
            prescriptionItemId: Number(row.prescription_item_id),
            medicineBatchId: Number(row.medicine_batch_id),
            dispensedQuantity: Number(row.planned_quantity),
          })),
        },
      },
    );
    expect(dispenseResponse.status(), await dispenseResponse.text()).toBe(200);
    const result = (await dispenseResponse.json()) as { dispenseCode: string };
    expect(result.dispenseCode).toMatch(/^DISP-/);

    const rx = await state.pool.query<{ status: string }>(
      `SELECT status FROM prescriptions WHERE id = $1`,
      [state.prescriptionId],
    );
    expect(rx.rows[0]?.status).toBe('DISPENSED');

    const dispense = await state.pool.query<{
      id: string;
      status: string;
      dispensed_by_staff_id: string | null;
      dispensed_at: string | null;
    }>(
      `SELECT id, status, dispensed_by_staff_id, dispensed_at
         FROM medication_dispenses
        WHERE prescription_id = $1`,
      [state.prescriptionId],
    );
    expect(dispense.rowCount).toBe(1);
    expect(dispense.rows[0].status).toBe('DISPENSED');
    expect(dispense.rows[0].dispensed_by_staff_id).not.toBeNull();
    expect(dispense.rows[0].dispensed_at).not.toBeNull();

    const items = await state.pool.query<{
      medicine_batch_id: string;
      dispensed_quantity: string;
    }>(
      `SELECT medicine_batch_id, dispensed_quantity
         FROM dispense_items
        WHERE dispense_id = $1`,
      [dispense.rows[0].id],
    );
    expect(items.rowCount).toBe(1);
    expect(Number(items.rows[0].medicine_batch_id)).toBe(MEDICINE_BATCH_ID);
    expect(Number(items.rows[0].dispensed_quantity)).toBe(PRESCRIBED_QUANTITY);

    const stock = await state.pool.query<{ quantity_on_hand: string }>(
      `SELECT quantity_on_hand FROM medicine_batches WHERE id = $1`,
      [MEDICINE_BATCH_ID],
    );
    expect(Number(stock.rows[0]?.quantity_on_hand)).toBe(
      state.initialMedicineStock - PRESCRIBED_QUANTITY,
    );

    const movement = await state.pool.query<{ quantity_delta: string }>(
      `SELECT quantity_delta
         FROM stock_transactions
        WHERE dispense_item_id IN (SELECT id FROM dispense_items WHERE dispense_id = $1)
        ORDER BY id DESC
        LIMIT 1`,
      [dispense.rows[0].id],
    );
    expect(movement.rowCount).toBe(1);
    expect(Number(movement.rows[0].quantity_delta)).toBe(-PRESCRIBED_QUANTITY);
  });

  // -------------------------------------------------------------------------
  // 8. Reception completes the administrative check-out.
  // -------------------------------------------------------------------------
  test('8. reception completes administrative check-out and the visit closes administratively', async ({
    page,
  }) => {
    const before = await apiOk<AdminCheckoutStatus>(
      state.api,
      'GET',
      `/api/v1/reception/visits/${state.visitCode}/check-out`,
      state.reception.accessToken,
    );
    expect(before.clinicalCompleted).toBe(true);
    expect(before.totalUnpaidChargeAmount).toBe(0);
    expect(before.canCheckOut).toBe(true);

    const dialog = await openCheckoutModal(page, state.visitCode);
    await expect(
      dialog.getByText(/Đủ điều kiện check-out hành chính/),
    ).toBeVisible();
    await dialog
      .getByLabel('Ghi chú check-out (tùy chọn)')
      .fill(`${REASON_MARKER}: hoàn tất thủ tục hành chính, bệnh nhân đã nhận thuốc`);
    const checkoutButton = dialog.getByRole('button', { name: 'Xác nhận check-out' });
    await expect(checkoutButton).toBeEnabled();

    const checkoutResponse = page.waitForResponse(
      (res) =>
        res.url().includes(`/reception/visits/${state.visitCode}/check-out`) &&
        res.request().method() === 'POST' &&
        res.status() === 200,
    );
    await checkoutButton.click();
    const updated = (await (await checkoutResponse).json()) as AdminCheckoutStatus;
    expect(updated.administrativeStatus).toBe('CHECKED_OUT');
    expect(updated.checkedOutAt).not.toBeNull();
    expect(updated.checkedOutByUserId).toBe(state.reception.user.id);

    await expect(
      dialog
        .getByRole('status')
        .filter({ hasText: `Đã check-out hành chính cho lượt khám ${state.visitCode}` }),
    ).toBeVisible();

    // Database truth: the clinical state is untouched, the administrative lifecycle moved.
    const visit = await state.pool.query<{
      status: string;
      completed_at: string | null;
      administrative_status: string;
      administrative_checked_out_at: string | null;
      administrative_checked_out_by_user_id: string | null;
      administrative_note: string | null;
    }>(
      `SELECT status,
              completed_at,
              administrative_status,
              administrative_checked_out_at,
              administrative_checked_out_by_user_id,
              administrative_note
         FROM visits
        WHERE id = $1`,
      [state.visitId],
    );
    expect(visit.rowCount).toBe(1);
    expect(visit.rows[0].status).toBe('COMPLETED');
    expect(visit.rows[0].completed_at).not.toBeNull();
    expect(visit.rows[0].administrative_status).toBe('CHECKED_OUT');
    expect(visit.rows[0].administrative_checked_out_at).not.toBeNull();
    expect(Number(visit.rows[0].administrative_checked_out_by_user_id)).toBe(
      state.reception.user.id,
    );
    expect(visit.rows[0].administrative_note).toContain(REASON_MARKER);

    const audit = await state.pool.query<{ action: string }>(
      `SELECT action
         FROM audit_logs
        WHERE entity_type = 'VISIT' AND entity_id = $1
        ORDER BY id DESC`,
      [state.visitCode],
    );
    expect(audit.rows.map((row) => row.action)).toContain('VISIT_ADMINISTRATIVELY_CHECKED_OUT');

    const after = await apiOk<AdminCheckoutStatus>(
      state.api,
      'GET',
      `/api/v1/reception/visits/${state.visitCode}/check-out`,
      state.reception.accessToken,
    );
    expect(after.administrativeStatus).toBe('CHECKED_OUT');
    expect(after.checkedOutAt).not.toBeNull();
    expect(after.canCheckOut).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

async function newApiContext(): Promise<APIRequestContext> {
  return playwrightRequest.newContext({
    baseURL: API_URL,
    extraHTTPHeaders: { 'Content-Type': 'application/json' },
  });
}

async function loginViaApi(ctx: APIRequestContext, email: string): Promise<AuthSession> {
  const response = await ctx.post('/api/v1/auth/login', {
    data: { email, password: DEMO_PASSWORD },
  });
  if (!response.ok()) {
    throw new Error(`Login failed for ${email} (${response.status()}): ${await response.text()}`);
  }
  return (await response.json()) as AuthSession;
}

async function apiOk<T = unknown>(
  ctx: APIRequestContext,
  method: 'GET' | 'POST' | 'PUT' | 'PATCH',
  path: string,
  token: string,
  data?: unknown,
): Promise<T> {
  const response = await ctx.fetch(path, {
    method,
    headers: { Authorization: `Bearer ${token}` },
    ...(data !== undefined ? { data } : {}),
  });
  const body = await response.text();
  if (!response.ok()) {
    throw new Error(`${method} ${path} failed (${response.status()}): ${body}`);
  }
  return (body ? JSON.parse(body) : null) as T;
}

/** Seeds the Zustand persist shape plus the raw token keys read by the axios interceptor. */
async function useSession(page: Page, session: AuthSession, homePath: string): Promise<void> {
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
    session,
  );
  await page.goto(homePath);
}

/**
 * Finds the booking-date option for the given hospital-local ISO date. The options carry no
 * accessible date label; the day number is the only stable, unique text in the rendered week.
 */
async function findDateOption(listbox: Locator, dateIso: string): Promise<Locator> {
  const dayNumber = dateIso.slice(8, 10); // backend renders DayNumber zero-padded ("01")
  const options = listbox.getByRole('option');
  await expect(options.first()).toBeVisible();
  const count = await options.count();
  for (let index = 0; index < count; index += 1) {
    const option = options.nth(index);
    const text = (await option.locator('span.my-1').innerText()).trim();
    if (text === dayNumber) return option;
  }
  throw new Error(`Booking date ${dateIso} (day ${dayNumber}) is not in the visible week.`);
}

/** Removes an appointment plus notifications that reference it (no FK cascade on notifications). */
async function deleteAppointmentRows(pool: Pool, appointmentId: number): Promise<void> {
  await pool.query(`DELETE FROM notifications WHERE appointment_id = $1`, [appointmentId]);
  await pool.query(`DELETE FROM appointments WHERE id = $1`, [appointmentId]);
}

/** Opens the administrative check-out modal from the reception examination queue row. */
async function openCheckoutModal(page: Page, visitCode: string) {
  await useSession(page, state.reception, '/reception/queue');
  const statusResponse = page.waitForResponse(
    (res) =>
      res.url().includes(`/reception/visits/${visitCode}/check-out`) &&
      res.request().method() === 'GET' &&
      res.status() === 200,
  );
  await page
    .getByRole('button', { name: `Check-out hành chính cho ${PATIENT_NAME}` })
    .first()
    .click();
  await statusResponse;
  const dialog = page
    .locator('[role="dialog"]')
    .filter({ hasText: 'Check-out hành chính (#876)' });
  await expect(dialog).toBeVisible();
  return dialog;
}

/**
 * Deletes this spec's leftovers (appointment marker) so a rerun on an un-reset DB starts clean.
 * Audit logs are intentionally retained (append-only evidence).
 */
async function removeStaleDemo09Rows(pool: Pool): Promise<void> {
  const appointments = await pool.query<{ appointment_id: string; visit_id: string | null }>(
    `SELECT a.id AS appointment_id, v.id AS visit_id
       FROM appointments a
       LEFT JOIN visits v ON v.appointment_id = a.id
      WHERE a.reason_for_visit LIKE $1`,
    [`${REASON_MARKER}%`],
  );
  for (const row of appointments.rows) {
    if (row.visit_id) {
      await deleteVisitGraph(pool, Number(row.visit_id));
    }
    await deleteAppointmentRows(pool, Number(row.appointment_id));
  }
}

/**
 * Deletes only the visit graph created by this spec, in FK order, restoring medicine stock that
 * the spec's own dispense consumed. Payments/results/queue/medical record are all test-owned.
 */
async function deleteVisitGraph(pool: Pool, visitId: number): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Restore stock consumed by this visit's dispenses before deleting the movement rows.
    await client.query(
      `UPDATE medicine_batches mb
          SET quantity_on_hand = mb.quantity_on_hand + x.qty
         FROM (
           SELECT di.medicine_batch_id AS batch_id, sum(di.dispensed_quantity) AS qty
             FROM dispense_items di
             JOIN medication_dispenses md ON md.id = di.dispense_id
             JOIN prescriptions p ON p.id = md.prescription_id
            WHERE p.visit_id = $1
              AND di.medicine_batch_id IS NOT NULL
            GROUP BY 1
         ) x
        WHERE mb.id = x.batch_id`,
      [visitId],
    );

    const statements: Array<[string, unknown[]]> = [
      [
        `DELETE FROM stock_transactions
          WHERE dispense_item_id IN (
            SELECT di.id FROM dispense_items di
             JOIN medication_dispenses md ON md.id = di.dispense_id
             JOIN prescriptions p ON p.id = md.prescription_id
            WHERE p.visit_id = $1)`,
        [visitId],
      ],
      [
        `DELETE FROM dispense_items
          WHERE dispense_id IN (
            SELECT md.id FROM medication_dispenses md
             JOIN prescriptions p ON p.id = md.prescription_id
            WHERE p.visit_id = $1)`,
        [visitId],
      ],
      [
        `DELETE FROM medication_dispenses
          WHERE prescription_id IN (SELECT id FROM prescriptions WHERE visit_id = $1)`,
        [visitId],
      ],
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
            SELECT id FROM diagnostic_orders WHERE visit_id = $1)`,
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
      ['DELETE FROM payment_allocations WHERE visit_id = $1', [visitId]],
      ['DELETE FROM payments WHERE visit_id = $1', [visitId]],
      ['DELETE FROM visit_charges WHERE visit_id = $1', [visitId]],
      [
        `DELETE FROM prescription_items
          WHERE prescription_id IN (SELECT rx.id FROM prescriptions rx WHERE rx.visit_id = $1)`,
        [visitId],
      ],
      ['DELETE FROM prescriptions WHERE visit_id = $1', [visitId]],
      [
        `UPDATE queue_entries
            SET diagnostic_order_id = NULL, prescription_id = NULL
          WHERE visit_id = $1`,
        [visitId],
      ],
      ['UPDATE diagnostic_orders SET queue_entry_id = NULL WHERE visit_id = $1', [visitId]],
      // Return schedules reference diagnostic_order_id — remove them before the orders.
      ['DELETE FROM visit_return_schedules WHERE visit_id = $1', [visitId]],
      ['DELETE FROM diagnostic_orders WHERE visit_id = $1', [visitId]],
      [
        `DELETE FROM medical_record_revisions
          WHERE medical_record_id IN (SELECT m.id FROM medical_records m WHERE m.visit_id = $1)`,
        [visitId],
      ],
      ['DELETE FROM visit_diagnoses WHERE visit_id = $1', [visitId]],
      ['DELETE FROM medical_records WHERE visit_id = $1', [visitId]],
      ['DELETE FROM notifications WHERE visit_id = $1', [visitId]],
      ['DELETE FROM clinical_addenda WHERE visit_id = $1', [visitId]],
      ['DELETE FROM clinical_session_recovery_requests WHERE visit_id = $1', [visitId]],
      [
        `UPDATE queue_fairness_states
            SET last_started_queue_entry_id = NULL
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

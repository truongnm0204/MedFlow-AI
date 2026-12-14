import {
  expect,
  request as playwrightRequest,
  test,
  type APIRequestContext,
  type APIResponse,
  type Locator,
  type Page,
} from '@playwright/test';
import type { Pool } from 'pg';

import { getSystemClock, resetDemoClock, setDemoClock } from '../fixtures/clock';
import { closeE2EPool, createE2EPool } from '../fixtures/db';
import {
  ACCOUNTS,
  IDS,
  SEPAY_KEY,
  VIETQR_ACCOUNT,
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
  vnd,
  type Journey,
  type Session,
  type VisitTimeline,
} from '../fixtures/journey';

/**
 * LUONG-A — the owner-approved 12-step outpatient journey, golden path (FLOW A).
 *
 * For each step this spec asserts BOTH halves of the contract:
 *   (a) the real operation advances state (API + DB), and
 *   (b) the PATIENT PORTAL shows the items the spec marks "Cổng BN bắt buộc hiện".
 * Where the code does not implement a spec requirement yet, the dedicated test is marked
 * `test.fail(true, 'GAP: ...')` and fails on the missing item — it is never forced green.
 *
 * Payments use the real cash / VietQR endpoints (QR confirmed by a simulated SePay webhook);
 * no DB-only payment shortcut is used except where a step explicitly simulates a failure.
 */

const MARKER = 'E2E LUONG-A 12-step';

interface AState {
  pool: Pool;
  api: APIRequestContext;
  patient: Session;
  reception: Session;
  doctor: Session;
  diag1: Session;
  diag2: Session;
  pharmacy: Session;
  bookingIso: string;
  checkInOpensLabel: string;
  examQueueNumber: number;
  appointmentId: number;
  appointmentCode: string;
  visitId: number;
  visitCode: string;
  roomCode: string;
  examChargeId: number;
  orders: Array<{
    orderId: number;
    orderCode: string;
    serviceId: number;
    servicePointId: number | null;
    visitChargeId: number | null;
  }>;
  prescriptionId: number;
  prescriptionCode: string;
  medicineChargeId: number;
  medicineChargeTotal: number;
  initialStock: number;
  webhookExternalId: number;
}

interface ChargesResponse {
  charges: Array<{
    chargeId: number;
    chargeType: string;
    diagnosticOrderId: number | null;
    serviceCode: string | null;
    lineSettlementStatus: string;
    chargeStatus: string;
    unitPrice: number | null;
  }>;
}

interface CashPaymentResponse {
  paymentId: number;
  paymentCode: string;
  amount: number;
  status: string;
  paymentMethod: string;
}

interface QrPaymentResponse {
  paymentId: number;
  paymentCode: string;
  amount: number;
  status: string;
  qrPayload: string;
  transferContent: string;
}

let state: AState;
let clockMoved = false;

test.describe.configure({ mode: 'serial' });

test.describe('LUONG-A — 12-step outpatient journey (golden path)', () => {
  test.beforeAll(async () => {
    const pool = createE2EPool();
    const api = await newApiContext();

    await assignDiagnosticStaffToAllPoints(pool);
    await seedVietQrAccountIfMissing(pool);
    await removeStaleByMarker(pool, MARKER);

    // Book TODAY's 15:00 slot at 02:00: 13 hours ahead keeps the policy's cancel (6h) and
    // reschedule (12h) actions enabled, while 02:00 is outside the 120-minute check-in window
    // (opens 13:00) so the portal renders "Check-in mở từ 13:00". Then move to 14:30.
    await setDemoClock('2026-12-01T02:00', api);
    clockMoved = true;

    const { nowUtc } = await getSystemClock(api);
    const bookingIso = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Ho_Chi_Minh',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date(nowUtc));

    const [patient, reception, doctor, diag1, diag2, pharmacy] = await Promise.all([
      login(api, ACCOUNTS.patient1),
      login(api, ACCOUNTS.reception),
      login(api, ACCOUNTS.doctor),
      login(api, ACCOUNTS.diag1),
      login(api, ACCOUNTS.diag2),
      login(api, ACCOUNTS.pharmacy),
    ]);

    const stock = await pool.query<{ quantity_on_hand: string }>(
      `SELECT quantity_on_hand FROM medicine_batches WHERE id = 1`,
    );

    state = {
      pool,
      api,
      patient,
      reception,
      doctor,
      diag1,
      diag2,
      pharmacy,
      bookingIso,
      checkInOpensLabel: '',
      examQueueNumber: 0,
      appointmentId: 0,
      appointmentCode: '',
      visitId: 0,
      visitCode: '',
      roomCode: '',
      examChargeId: 0,
      orders: [],
      prescriptionId: 0,
      prescriptionCode: '',
      medicineChargeId: 0,
      medicineChargeTotal: 0,
      initialStock: Number(stock.rows[0]?.quantity_on_hand ?? 0),
      webhookExternalId: 7000,
    };
  });

  test.afterAll(async () => {
    if (state?.pool) {
      try {
        if (state.visitId > 0) await deleteVisitGraph(state.pool, state.visitId);
        if (state.appointmentId > 0) await deleteAppointmentRows(state.pool, state.appointmentId);
      } catch (error) {
        console.warn(`LUONG-A cleanup skipped: ${String(error)}`);
      }
      await closeE2EPool(state.pool);
    }
    await state?.api?.dispose();
    if (clockMoved) await resetDemoClock();
  });

  // ---------------------------------------------------------------------------
  // Step 1 — booking; the portal must show every mandatory appointment item.
  // ---------------------------------------------------------------------------
  test('Bước 1 — đặt lịch: portal hiện mã APT/QR, bác sĩ, phòng+tầng, giờ, giá, giờ mở check-in, đổi/huỷ', async ({
    page,
  }) => {
    await useSession(page, state.patient, '/patient/home');
    await page.goto('/booking');

    await page.getByRole('radio').first().click();
    await page.getByRole('button', { name: /Khám theo Bác sĩ/ }).click();
    await expect(page).toHaveURL(/\/doctors\?hospitalId=1/);

    const doctorCard = page
      .getByRole('heading', { name: /Nguyễn Minh Đức/ })
      .locator('xpath=ancestor::div[contains(@class,"rounded-2xl")][1]');
    await expect(doctorCard).toBeVisible();
    const slotsLoaded = page.waitForResponse(
      (res) => res.url().includes('/api/v1/appointments/available-slots') && res.status() === 200,
    );
    await doctorCard.getByRole('button', { name: 'Đặt khám ngay' }).click();
    await expect(page).toHaveURL(/\/appointment\/doctors\/\d+\/booking/);
    await slotsLoaded;

    const dateListbox = page.getByRole('listbox', { name: 'Danh sách ngày khám trong tuần' });
    const bookingOption = await findDateOption(dateListbox, state.bookingIso);
    await expect(bookingOption).toBeEnabled();
    await bookingOption.click();

    const profileGroup = page.getByRole('radiogroup', { name: 'Hồ sơ người thăm khám' });
    const selfProfile = profileGroup.getByRole('radio', { name: /Nguyễn Văn An/ });
    await selfProfile.click();
    await expect(selfProfile).toHaveAttribute('aria-checked', 'true');

    const slotSection = page.locator('section[aria-labelledby="section-slot-heading"]');
    const slot1500 = slotSection.locator('button').filter({ hasText: '15:00' }).first();
    await expect(slot1500).toBeVisible();
    await slot1500.click();
    await expect(slot1500).toHaveAttribute('aria-pressed', 'true');

    await page
      .getByRole('textbox', { name: 'Lý do khám / Triệu chứng ban đầu' })
      .fill(`${MARKER}: đau thượng vị và đầy hơi sau ăn`);

    const preview = page.waitForResponse(
      (res) => res.url().includes('/api/v1/appointments/review-preview') && res.status() === 200,
    );
    await page.getByRole('button', { name: /Tiếp tục: Soát xét Đặt lịch/ }).click();
    await expect(page).toHaveURL(/\/appointment\/review\?.*mode=doctor.*slotId=\d+/);
    await preview;

    const createdResponse = page.waitForResponse(
      (res) =>
        res.url().endsWith('/api/v1/appointments') &&
        res.request().method() === 'POST' &&
        res.status() === 201,
    );
    await page.getByRole('button', { name: /Xác nhận Đặt khám & Cấp Số Thứ Tự/ }).click();
    const created = (await (await createdResponse).json()) as {
      appointmentId: string;
      appointmentCode: string;
    };
    expect(created.appointmentCode).toMatch(/^APT-\d{6}-\d{4}$/);
    state.appointmentId = Number(created.appointmentId);
    state.appointmentCode = created.appointmentCode;

    const detail = await apiOk<{
      appointmentCode: string;
      doctorName: string;
      roomName: string;
      roomZoneLabel: string;
      scheduledTimeRange: string;
      scheduledDateFullLabel: string;
      listedFee: number;
      checkInOpensAt: string | null;
      scanCode: string | null;
      scanUrl: string | null;
      availableActions: string[];
    }>(state.api, 'GET', `/api/v1/appointments/${state.appointmentId}`, state.patient);

    expect(detail.appointmentCode).toBe(state.appointmentCode);
    expect(detail.doctorName).toContain('Nguyễn Minh Đức');
    expect(detail.roomName).toMatch(/Khám Tiêu hóa/);
    expect(detail.roomZoneLabel).toMatch(/Tầng 1/);
    expect(detail.listedFee).toBeGreaterThan(0);
    expect(detail.checkInOpensAt, 'earliest check-in instant must be published').not.toBeNull();
    expect(detail.scanCode ?? '').not.toBe('');
    expect(detail.scanUrl ?? '').toContain('/s/');
    expect(detail.availableActions).toEqual(
      expect.arrayContaining(['CANCEL', 'RESCHEDULE', 'PRINT_SLIP']),
    );

    // Portal rendering of the same appointment.
    const detailLoaded = page.waitForResponse(
      (res) =>
        res.url().includes(`/api/v1/appointments/${state.appointmentId}`) &&
        res.request().method() === 'GET' &&
        res.status() === 200,
    );
    await page.goto(`/appointments/${state.appointmentId}`);
    await detailLoaded;
    await expect(page.getByText(state.appointmentCode).first()).toBeVisible();
    const examInfo = page.getByRole('region', {
      name: 'Thông Tin Buồng Khám và Bác Sĩ Chuyên Khoa',
    });
    await expect(examInfo).toContainText('Bác sĩ phụ trách');
    await expect(examInfo).toContainText('Nguyễn Minh Đức');
    await expect(examInfo).toContainText('Địa điểm khám');
    await expect(examInfo).toContainText(/Khám Tiêu hóa/);
    await expect(examInfo).toContainText(/Tầng 1/);
    await expect(examInfo).toContainText(detail.scheduledTimeRange);
    await expect(examInfo).toContainText(detail.scheduledDateFullLabel);

    const fee = page.getByRole('region', { name: 'Biểu Phí Niêm Yết' });
    await expect(fee).toContainText(`${vnd(detail.listedFee)} VNĐ`);

    await expect(page.getByRole('button', { name: 'Đổi Lịch Khám' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Hủy lịch hẹn' })).toBeVisible();
    await expect(page.getByLabel('Mở mã QR và phiếu hẹn khám')).toBeVisible();

    state.checkInOpensLabel = new Intl.DateTimeFormat('vi-VN', {
      timeZone: 'Asia/Ho_Chi_Minh',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(new Date(detail.checkInOpensAt!));
    await expect(page.getByText(`Check-in mở từ ${state.checkInOpensLabel}`).first()).toBeVisible();
    await expect(page.getByLabel('Mở mã QR và phiếu hẹn khám')).toHaveAttribute(
      'title',
      'Chưa tới giờ check-in',
    );
  });

  // ---------------------------------------------------------------------------
  // Step 2 — too-early block, check-in, portential STT + room + queue position.
  // ---------------------------------------------------------------------------
  test('Bước 2a — check-in quá sớm bị 409 CHECKIN_TOO_EARLY; check-in đúng cửa sổ cấp STT A###', async () => {
    const tooEarly = await state.api.post(
      `/api/v1/reception/appointments/${state.appointmentId}/check-in`,
      {
        headers: authHeader(state.reception),
        data: { isIdentityVerified: true, reasonForVisit: `${MARKER}: quá sớm` },
      },
    );
    expect(tooEarly.status(), await tooEarly.text()).toBe(409);
    const tooEarlyBody = await errorBody(tooEarly);
    expect(tooEarlyBody.code).toBe('CHECKIN_TOO_EARLY');
    expect(tooEarlyBody.detail).toContain(`Sớm nhất từ ${state.checkInOpensLabel}`);

    await setDemoClock(`${state.bookingIso}T14:30`, state.api);

    const checkedIn = await state.api.post(
      `/api/v1/reception/appointments/${state.appointmentId}/check-in`,
      {
        headers: authHeader(state.reception),
        data: { isIdentityVerified: true, reasonForVisit: `${MARKER}: đến đúng giờ` },
      },
    );
    expect(checkedIn.status(), await checkedIn.text()).toBe(200);
    const checkIn = (await checkedIn.json()) as {
      visitId: number;
      visitCode: string;
      ticketNo: string;
      queueNumber: number;
      presenceStatus: string;
    };
    expect(checkIn.visitCode).toMatch(/^VIS-\d{6}-\d{4}$/);
    expect(checkIn.ticketNo).toMatch(/^A\d{3}$/);
    expect(checkIn.presenceStatus).toBe('PRESENT');
    state.visitId = checkIn.visitId;
    state.visitCode = checkIn.visitCode;
    state.examQueueNumber = checkIn.queueNumber;

    const routing = await state.pool.query<{ room_code: string }>(
      `SELECT r.room_code
         FROM visits v JOIN hospital_rooms r ON r.id = v.examination_room_id
        WHERE v.id = $1`,
      [state.visitId],
    );
    state.roomCode = routing.rows[0].room_code;

    const queue = await state.pool.query<{
      queue_number: number;
      status: string;
    }>(
      `SELECT queue_number, status
         FROM queue_entries
        WHERE visit_id = $1 AND queue_type = 'EXAMINATION'
        ORDER BY id DESC LIMIT 1`,
      [state.visitId],
    );
    expect(queue.rowCount).toBe(1);
    expect(queue.rows[0].queue_number).toBe(checkIn.queueNumber);

    const charges = await getCharges(state.visitCode);
    const examCharge = charges.charges.find((line) => line.chargeType === 'EXAMINATION');
    expect(examCharge, 'examination charge must exist after check-in').toBeTruthy();
    expect(examCharge!.lineSettlementStatus).toBe('UNPAID');
    state.examChargeId = examCharge!.chargeId;
  });

  test('GAP bước 2 — STT phòng khám được cấp TRƯỚC khi thanh toán phí khám (spec: chỉ cấp khi trả đủ)', async () => {
    test.fail(
      true,
      'GAP: CheckInScheduledPatientService enrolls the examination queue at check-in, before the exam fee is paid; spec step 2 says STT is issued when the fee is paid.',
    );
    const activeQueues = await state.pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM queue_entries
        WHERE visit_id = $1 AND queue_type = 'EXAMINATION'
          AND upper(status) IN ('WAITING','READY','CALLED')`,
      [state.visitId],
    );
    expect(Number(activeQueues.rows[0].count)).toBe(0);
  });

  test('Bước 2b — thu phí khám (tiền mặt); portal hiện Đã check-in, STT, phòng/tầng, trạng thái chờ', async ({
    page,
  }) => {
    const cash = await state.api.post(
      `/api/v1/reception/visits/${state.visitCode}/payments/cash`,
      {
        headers: authHeader(state.reception),
        data: { visitChargeIds: [state.examChargeId], idempotencyKey: `luong-a-exam-${Date.now()}` },
      },
    );
    expect([200, 201], await cash.text()).toContain(cash.status());
    const paid = (await cash.json()) as CashPaymentResponse;
    expect(paid.status).toBe('PAID');
    expect(paid.amount).toBeGreaterThan(0);

    const visit = await state.pool.query<{ status: string }>(
      `SELECT status FROM visits WHERE id = $1`,
      [state.visitId],
    );
    expect(['WAITING', 'READY', 'CHECKED_IN']).toContain(visit.rows[0].status);

    const queueStatus = await apiOk<{
      queueNumber: string;
      statusLabel: string;
      roomName: string;
      doctorName: string;
      departmentName: string;
      estimatedWaitLabel: string | null;
      guidanceNote: string;
      visitSteps: Array<{ statusLabel: string | null }>;
    }>(state.api, 'GET', `/api/v1/appointments/${state.appointmentId}/queue-status`, state.patient);
    expect(queueStatus.statusLabel).toBe('ĐANG CHỜ KHÁM');
    const expectedTicket = String(state.examQueueNumber).padStart(3, '0');
    expect(queueStatus.queueNumber).toBe(expectedTicket);
    expect(queueStatus.roomName).toMatch(/Khám Tiêu hóa/);
    expect(queueStatus.departmentName).toMatch(/Tiêu hóa/);
    expect(queueStatus.guidanceNote).toContain('gọi số thứ tự');

    await useSession(page, state.patient, '/patient/home');
    const queueLoaded = page.waitForResponse(
      (res) =>
        res.url().includes(`/appointments/${state.appointmentId}/queue-status`) &&
        res.status() === 200,
    );
    await page.goto(`/appointments/${state.appointmentId}/queue`);
    await queueLoaded;
    await expect(page.getByText(`STT CỦA BẠN: ${expectedTicket}`)).toBeVisible();
    await expect(page.getByText(queueStatus.roomName).first()).toBeVisible();
    await expect(page.getByText(/Đã check-in/i).first()).toBeVisible();
    await expect(page.getByText(queueStatus.statusLabel).first()).toBeVisible();

    const timeline = await getPortalTimeline(state.api, state.patient, state.visitCode);
    expectSingleCurrentStage(timeline);
    expect(stage(timeline, 'CHECKED_IN').state).toBe('DONE');
    expect(stage(timeline, 'CHECKED_IN').note).toContain('Đã thanh toán phí khám');
    const waiting = stage(timeline, 'WAITING_EXAM');
    expect(waiting.state).toBe('CURRENT');
    expect(waiting.note).toContain(`Số thứ tự ${expectedTicket}`);
    expect(waiting.location).toMatch(/Khám Tiêu hóa/);
    expect(waiting.location).toMatch(/Tầng 1/);

    await openPortalTimeline(page, state.visitCode);
    await expect(page.getByText(`Số thứ tự ${expectedTicket}`).first()).toBeVisible();
    await expect(page.getByText(/Khám Tiêu hóa/).first()).toBeVisible();
  });

  test('GAP bước 2c — cổng BN không hiện "còn bao nhiêu người trước"', async ({ page }) => {
    test.fail(
      true,
      'GAP: neither GET /appointments/{id}/queue-status nor the visit timeline exposes a people-ahead count; the portal only shows an estimated wait label.',
    );
    await useSession(page, state.patient, '/patient/home');
    await page.goto(`/appointments/${state.appointmentId}/queue`);
    await expect(page.getByText(/còn \d+ người trước/i).first()).toBeVisible();
  });

  // ---------------------------------------------------------------------------
  // Step 3 — waiting queue; doctor board + "mời vào phòng" portal notification.
  // ---------------------------------------------------------------------------
  test('Bước 3 — bác sĩ thấy STT/giờ hẹn/có mặt/ưu tiên; portal báo "Mời vào phòng" khi gọi', async ({
    page,
  }) => {
    await useSession(page, state.doctor, '/doctor/assigned-queue');
    const boardLoaded = page.waitForResponse(
      (res) => res.url().includes('/doctor/assigned-queue') && res.status() === 200,
    );
    await page.goto('/doctor/assigned-queue');
    await boardLoaded;

    const table = page.getByRole('table', { name: new RegExp(`Hàng đợi ${state.roomCode}`) });
    const row = table.getByRole('row', { name: new RegExp(state.visitCode) });
    await expect(row).toContainText('Nguyễn Văn An');
    await expect(row).toContainText(`A${String(state.examQueueNumber).padStart(3, '0')}`);
    await expect(row).toContainText(/Có mặt|Đã có mặt/);
    await expect(row).toContainText(/Hẹn:/);
    await expect(row).toContainText(/Bình thường|Thường|Ưu tiên/);

    const call = await state.api.post(`/api/v1/queue/service-points/${IDS.examServicePoint}/call-next`, {
      headers: authHeader(state.reception),
      data: {},
    });
    expect(call.status(), await call.text()).toBe(200);

    await useSession(page, state.patient, '/patient/home');
    const queueLoaded = page.waitForResponse(
      (res) =>
        res.url().includes(`/appointments/${state.appointmentId}/queue-status`) &&
        res.status() === 200,
    );
    await page.goto(`/appointments/${state.appointmentId}/queue`);
    await queueLoaded;
    await expect(page.getByText('ĐÃ GỌI SỐ - MỜI VÀO PHÒNG').first()).toBeVisible();
    await expect(page.getByText(/Mời quý khách di chuyển vào/).first()).toBeVisible();

    const timeline = await getPortalTimeline(state.api, state.patient, state.visitCode);
    expectSingleCurrentStage(timeline);
    expect(stage(timeline, 'WAITING_EXAM').state).toBe('CURRENT');
  });

  test('GAP bước 3b — hàng đợi bác sĩ không có cột "đã trả phí"', async ({ page }) => {
    test.fail(
      true,
      'GAP: the doctor assigned-queue table exposes ticket, presence, priority and appointment time but no paid/unpaid column; spec step 3 requires "đã trả phí".',
    );
    await useSession(page, state.doctor, '/doctor/assigned-queue');
    await page.goto('/doctor/assigned-queue');
    await expect(page.getByRole('columnheader', { name: /trả phí|thanh toán/i })).toBeVisible();
  });

  // ---------------------------------------------------------------------------
  // Step 4 — consult #1 + 3 CLS orders; portal pending list + payment affordance.
  // ---------------------------------------------------------------------------
  test('Bước 4 — khám lần 1, chỉ định 3 phòng CLS; portal liệt kê tên/phòng/tầng/giá', async ({
    page,
  }) => {
    await expectOk(
      await state.api.post(`/api/v1/doctor/consultation/${state.visitCode}/open`, {
        headers: authHeader(state.doctor),
        data: {},
      }),
      'open consultation',
    );
    await expectOk(
      await state.api.post(`/api/v1/doctor/consultation/${state.visitCode}/clinical-examination`, {
        headers: authHeader(state.doctor),
        data: {
          presentingComplaint: 'Đau thượng vị 3 ngày',
          symptomHistory: 'Đau sau ăn, đầy hơi',
          bpSystolicMmhg: 120,
          bpDiastolicMmhg: 80,
          pulseBpm: 76,
          temperatureC: 36.7,
          clinicalFindings: 'Bụng mềm, ấn đau thượng vị',
          clinicalConclusion: 'Theo dõi viêm dạ dày, chỉ định CLS',
          isConfirmed: true,
        },
      }),
      'clinical examination',
    );

    const ordersResponse = await state.api.post(
      `/api/v1/doctor/consultation/${state.visitCode}/diagnostic-orders`,
      {
        headers: authHeader(state.doctor),
        data: {
          items: [IDS.cbcService, IDS.usService, IDS.ecgService].map((serviceId) => ({
            serviceId,
            requiredForConclusion: true,
            priority: 'NORMAL',
            instruction: `${MARKER}: thực hiện theo hướng dẫn`,
          })),
          transitionToAwaitingResults: true,
          clinicalNote: `${MARKER}: 3 chỉ định CLS`,
        },
      },
    );
    expect(ordersResponse.status(), await ordersResponse.text()).toBe(200);
    const ordersBody = (await ordersResponse.json()) as {
      createdDiagnosticOrders: Array<{
        orderId: number;
        orderCode: string;
        serviceId: number;
        servicePointId: number | null;
        visitChargeId: number | null;
      }>;
    };
    state.orders = ordersBody.createdDiagnosticOrders;
    expect(state.orders).toHaveLength(3);
    expect(new Set(state.orders.map((order) => order.servicePointId)).size).toBe(3);
    for (const order of state.orders) {
      expect(order.visitChargeId).not.toBeNull();
    }

    const slip = await apiOk<{
      orders: Array<{ orderCode: string; hasQr: boolean; paymentStatus: string }>;
      payment: { amountDue: number };
    }>(
      state.api,
      'GET',
      `/api/v1/reception/visits/${state.visitCode}/diagnostic-request-slip`,
      state.reception,
    );
    expect(slip.orders).toHaveLength(3);
    expect(slip.payment.amountDue).toBeGreaterThan(0);

    const journey = await getAppointmentJourney(state.api, state.patient, state.appointmentId);
    expect(journey?.currentStep).toBe('CLS_PAYMENT_PENDING');
    expect(journey?.pendingDiagnostics).toHaveLength(3);
    for (const pending of journey!.pendingDiagnostics) {
      expect(pending.paymentStatus).toBe('UNPAID');
      expect(pending.roomName, 'each order must carry its CLS room').toBeTruthy();
      expect(pending.roomLocation).toMatch(/Tầng 2/);
      expect(pending.amount).toBeGreaterThan(0);
    }

    const timeline = await getPortalTimeline(state.api, state.patient, state.visitCode);
    expectSingleCurrentStage(timeline);
    expect(stage(timeline, 'EXAM_1').state).toBe('DONE');
    expect(stage(timeline, 'CLS_PAYMENT').state).toBe('CURRENT');
    expect(stage(timeline, 'CLS_EXECUTION').diagnostics).toHaveLength(3);

    await useSession(page, state.patient, '/patient/home');
    await page.goto(`/appointments/${state.appointmentId}`);
    const panel = page.getByTestId('appointment-journey');
    await expect(panel).toBeVisible();
    await expect(panel).toContainText('Chỉ định cận lâm sàng chưa hoàn tất');
    await expect(panel).toContainText('Công thức máu');
    await expect(panel).toContainText('Siêu âm bụng');
    await expect(panel).toContainText('Điện tâm đồ');
    await expect(panel).toContainText('Chưa thanh toán');
    await expect(panel).toContainText(`${vnd(journey!.pendingDiagnostics[0].amount)}`);
  });

  test('GAP bước 4b — cổng BN thiếu tổng tiền CLS và ghi chú nhịn ăn', async ({ page }) => {
    test.fail(
      true,
      'GAP: the journey panel shows each CLS line amount but never a total, and DiagnosticOrder has no fasting/preparation field to render.',
    );
    await useSession(page, state.patient, '/patient/home');
    await page.goto(`/appointments/${state.appointmentId}`);
    const panel = page.getByTestId('appointment-journey');
    await expect(panel).toContainText('Tổng tiền');
    await expect(panel).toContainText(/nhịn ăn/i);
  });

  test('GAP bước 4c — cổng BN chưa có nút "Thanh toán QR" ngay tại bước 4', async ({ page }) => {
    test.fail(
      true,
      'GAP: pendingDiagnostics.hasQr is false until a QR is generated, so the journey renders no payment action at step 4; the spec requires a "Thanh toán QR" button.',
    );
    await useSession(page, state.patient, '/patient/home');
    await page.goto(`/appointments/${state.appointmentId}`);
    await expect(page.getByRole('link', { name: /^Thanh toán QR$/ })).toBeVisible();
  });

  // ---------------------------------------------------------------------------
  // Step 5 — CLS payment; partial payment; STT gating; portal per-order state.
  // ---------------------------------------------------------------------------
  test('Bước 5 — chặn khi chưa trả phí; trả từng phần đúng chỉ định; trả đủ -> CLS_IN_PROGRESS', async () => {
    const unpaidConfirm = await state.api.post(
      `/api/v1/diagnostic/orders/${state.orders[0].orderCode}/confirm`,
      {
        headers: authHeader(state.diag1),
        data: { isEligibilityVerified: true, patientPresent: true },
      },
    );
    expect(unpaidConfirm.status(), await unpaidConfirm.text()).toBe(409);
    expect((await errorBody(unpaidConfirm)).detail).toMatch(/thanh toán/i);

    const charges = await getCharges(state.visitCode);
    const clsCharges = state.orders.map((order) => {
      const line = charges.charges.find((candidate) => candidate.diagnosticOrderId === order.orderId);
      expect(line, `CLS charge for ${order.orderCode}`).toBeTruthy();
      return line!.chargeId;
    });

    await payQr([clsCharges[0]], 'partial-1');
    let queues = await diagnosticQueues();
    expect(queues).toHaveLength(1);
    expect(queues[0].ticketNo).toMatch(/^C\d{3}$/);
    let journey = await getAppointmentJourney(state.api, state.patient, state.appointmentId);
    expect(journey?.currentStep).toBe('CLS_PAYMENT_PENDING');
    expect(
      journey!.pendingDiagnostics.find((item) => item.orderCode === state.orders[0].orderCode)
        ?.paymentStatus,
    ).toBe('PAID');
    expect(
      journey!.pendingDiagnostics.filter((item) => item.paymentStatus === 'PAID'),
    ).toHaveLength(1);

    await payQr(clsCharges.slice(1), 'partial-2');
    journey = await getAppointmentJourney(state.api, state.patient, state.appointmentId);
    expect(journey?.currentStep).toBe('CLS_IN_PROGRESS');
    expect(journey!.pendingDiagnostics.every((item) => item.paymentStatus === 'PAID')).toBe(true);

    queues = await diagnosticQueues();
    expect(queues).toHaveLength(1);

    const timeline = await getPortalTimeline(state.api, state.patient, state.visitCode);
    expectSingleCurrentStage(timeline);
    expect(stage(timeline, 'CLS_PAYMENT').state).toBe('DONE');
    expect(stage(timeline, 'CLS_PAYMENT').note).toContain('Đã thanh toán đủ phí cận lâm sàng');
    expect(stage(timeline, 'CLS_EXECUTION').state).toBe('CURRENT');
  });

  test('GAP bước 5b — trả đủ tiền không cấp STT cho TẤT CẢ phòng CLS cùng lúc (P2)', async () => {
    test.fail(
      true,
      'GAP: PaymentEnrollmentIntentProcessor auto-enrolls only ONE diagnostic order per payment and the DB still enforces one active CLS queue per visit; spec P2 requires a ticket at every CLS room at once.',
    );
    const orders = await state.pool.query<{ order_code: string; queue_entry_id: string | null }>(
      `SELECT order_code, queue_entry_id FROM diagnostic_orders WHERE visit_id = $1 ORDER BY id`,
      [state.visitId],
    );
    expect(orders.rowCount).toBe(3);
    for (const order of orders.rows) {
      expect(order.queue_entry_id, `order ${order.order_code} must already have its CLS ticket`).not.toBeNull();
    }
    expect(await diagnosticQueues()).toHaveLength(3);
  });

  test('GAP bước 5c — cổng BN không hiện STT/số người trước cho từng chỉ định CLS', async () => {
    test.fail(
      true,
      'GAP: VisitTimelineDiagnosticDto has no ticketNo/queueNumber/aheadCount, so the portal cannot show each CLS order room ticket or people ahead.',
    );
    const timeline = await getPortalTimeline(state.api, state.patient, state.visitCode);
    for (const diagnostic of stage(timeline, 'CLS_EXECUTION').diagnostics) {
      expect(diagnostic).toEqual(
        expect.objectContaining({
          ticketNo: expect.stringMatching(/^C\d{3}$/),
          aheadCount: expect.any(Number),
        }),
      );
    }
  });

  // ---------------------------------------------------------------------------
  // Step 6 — perform CLS at 3 rooms; portal live progress per order.
  // ---------------------------------------------------------------------------
  test('Bước 6 — KTV thực hiện tuần tự 3 phòng; portal hiện đang làm/đã xong kỹ thuật', async () => {
    for (const order of state.orders) {
      const pointId = order.servicePointId!;
      await expectOk(
        await state.api.post(`/api/v1/diagnostic/orders/${order.orderCode}/confirm`, {
          headers: authHeader(state.diag1),
          data: { isEligibilityVerified: true, patientPresent: true },
        }),
        `confirm ${order.orderCode}`,
      );
      await expectOk(
        await state.api.post(`/api/v1/diagnostic/orders/${order.orderCode}/receive`, {
          headers: authHeader(state.diag1),
          data: { isPatientPresent: true, isIdentityVerified: true, isPreparationVerified: true },
        }),
        `receive ${order.orderCode}`,
      );
      await expectOk(
        await state.api.post(`/api/v1/diagnostic/queue/service-points/${pointId}/call-next`, {
          headers: authHeader(state.diag1),
          data: {},
        }),
        `call ${order.orderCode}`,
      );
      await expectOk(
        await state.api.post(`/api/v1/diagnostic/orders/${order.orderCode}/start`, {
          headers: authHeader(state.diag1),
          data: {},
        }),
        `start ${order.orderCode}`,
      );
      await expectOk(
        await state.api.post(`/api/v1/diagnostic/orders/${order.orderCode}/complete`, {
          headers: authHeader(state.diag1),
          data: {},
        }),
        `complete ${order.orderCode}`,
      );

      const dbOrder = await state.pool.query<{ status: string }>(
        `SELECT status FROM diagnostic_orders WHERE id = $1`,
        [order.orderId],
      );
      expect(dbOrder.rows[0].status).toBe('COMPLETED');
    }

    const timeline = await getPortalTimeline(state.api, state.patient, state.visitCode);
    expectSingleCurrentStage(timeline);
    expect(stage(timeline, 'CLS_EXECUTION').state).toBe('DONE');
    expect(stage(timeline, 'WAITING_RESULT').state).toBe('CURRENT');
    expect(stage(timeline, 'CLS_EXECUTION').note).toContain('3/3 chỉ định đã xong kỹ thuật');
    for (const diagnostic of stage(timeline, 'CLS_EXECUTION').diagnostics) {
      expect(diagnostic.subState).toBe('TECH_DONE');
      expect(diagnostic.subStateLabel).toBe('Đã xong kỹ thuật');
      expect(diagnostic.roomName).toBeTruthy();
    }
  });

  // ---------------------------------------------------------------------------
  // Step 7 — results, PDF, two-person rule per service config; portal result pages.
  // ---------------------------------------------------------------------------
  test('Bước 7a — nhập kết quả + PDF, chặn tự duyệt, người thứ 2 duyệt; portal xem được kết quả', async ({
    page,
  }) => {
    const order = state.orders[0];
    await enterResult(order.orderCode, {
      resultText: 'Hemoglobin 13.2 g/dL, bạch cầu 7.1 G/L.',
      conclusion: 'Không thiếu máu, không tăng bạch cầu.',
      reportFileUrl: '/storage/diagnostic-reports/e2e-cbc.pdf',
      status: 'PENDING_VERIFY',
    });

    const entered = await state.pool.query<{
      status: string;
      entered_by_staff_id: string | null;
    }>(
      `SELECT r.status, v.entered_by_staff_id
         FROM diagnostic_results r
         JOIN diagnostic_result_versions v ON v.diagnostic_result_id = r.id
        WHERE r.diagnostic_order_id = $1
        ORDER BY v.version_no DESC LIMIT 1`,
      [order.orderId],
    );
    expect(entered.rows[0].status).toBe('PENDING_VERIFY');
    const enteredBy = entered.rows[0].entered_by_staff_id;
    expect(enteredBy).not.toBeNull();

    const selfVerify = await state.api.post(
      `/api/v1/diagnostic/orders/${order.orderCode}/result/verify`,
      { headers: authHeader(state.diag1), data: {} },
    );
    expect([400, 403, 409], await selfVerify.text()).toContain(selfVerify.status());
    expect((await errorBody(selfVerify)).detail).toContain('Two-Person Verification');

    await expectOk(
      await state.api.post(`/api/v1/diagnostic/orders/${order.orderCode}/result/verify`, {
        headers: authHeader(state.diag2),
        data: {},
      }),
      'second-person verify CBC',
    );

    const verified = await state.pool.query<{
      status: string;
      verified_by_staff_id: string | null;
    }>(
      `SELECT r.status, v.verified_by_staff_id
         FROM diagnostic_results r
         JOIN diagnostic_result_versions v ON v.diagnostic_result_id = r.id
        WHERE r.diagnostic_order_id = $1
        ORDER BY v.version_no DESC LIMIT 1`,
      [order.orderId],
    );
    expect(verified.rows[0].status).toBe('VERIFIED');
    expect(verified.rows[0].verified_by_staff_id).not.toBeNull();
    expect(verified.rows[0].verified_by_staff_id).not.toBe(enteredBy);

    const report = await state.api.get(
      `/api/v1/diagnostic/orders/${order.orderCode}/report-file`,
      { headers: authHeader(state.diag1) },
    );
    expect(report.status(), await report.text()).toBe(200);
    expect(report.headers()['content-type']).toContain('application/pdf');

    await useSession(page, state.patient, '/patient/home');
    const resultLoaded = page.waitForResponse(
      (res) =>
        res.url().includes(`/patients/me/diagnostic-results/${order.orderCode}`) &&
        res.status() === 200,
    );
    await page.goto(`/patient/diagnostic-results/${order.orderCode}`);
    await resultLoaded;
    await expect(page.getByText('Hemoglobin 13.2 g/dL, bạch cầu 7.1 G/L.').first()).toBeVisible();
    await expect(page.getByText('Không thiếu máu, không tăng bạch cầu.').first()).toBeVisible();
    await expect(page.getByText('Tải file PDF').first()).toBeVisible();

    const timeline = await getPortalTimeline(state.api, state.patient, state.visitCode);
    expect(stage(timeline, 'WAITING_RESULT').state).toBe('CURRENT');
    expect(stage(timeline, 'WAITING_RESULT').note).toContain('1/3 kết quả đã hoàn tất');
  });

  test('Bước 7b — dịch vụ cấu hình 2 người duyệt thì cần người thứ 2; tắt cấu hình thì 1 người chốt', async () => {
    const us = state.orders[1];
    await enterResult(us.orderCode, {
      resultText: 'Niêm mạc dạ dày dày nhẹ, không dịch ổ bụng.',
      conclusion: 'Theo dõi viêm dạ dày mạn.',
      status: 'PENDING_VERIFY',
    });
    await expectOk(
      await state.api.post(`/api/v1/diagnostic/orders/${us.orderCode}/result/verify`, {
        headers: authHeader(state.diag2),
        data: {},
      }),
      'second-person verify ultrasound',
    );

    const ecg = state.orders[2];
    const original = await state.pool.query<{ requires_result_verification: boolean }>(
      `SELECT requires_result_verification FROM services WHERE id = $1`,
      [IDS.ecgService],
    );
    try {
      await state.pool.query(
        `UPDATE services SET requires_result_verification = FALSE WHERE id = $1`,
        [IDS.ecgService],
      );
      const response = await state.api.post(
        `/api/v1/diagnostic/orders/${ecg.orderCode}/result`,
        {
          headers: authHeader(state.diag1),
          data: {
            resultText: 'Nhịp xoang 78 lần/phút, không rối loạn nhịp.',
            conclusion: 'Điện tâm đồ bình thường.',
            resultStatus: 'FINALIZED',
          },
        },
      );
      expect(response.status(), await response.text()).toBe(200);

      const row = await state.pool.query<{
        status: string;
        finalized_at: string | null;
      }>(
        `SELECT status, finalized_at FROM diagnostic_results
          WHERE diagnostic_order_id = $1 ORDER BY id DESC LIMIT 1`,
        [ecg.orderId],
      );
      expect(row.rows[0].status).toBe('FINALIZED');
      expect(row.rows[0].finalized_at).not.toBeNull();
    } finally {
      await state.pool.query(
        `UPDATE services SET requires_result_verification = $2 WHERE id = $1`,
        [IDS.ecgService, original.rows[0]?.requires_result_verification ?? true],
      );
    }

    const timeline = await getPortalTimeline(state.api, state.patient, state.visitCode);
    expectSingleCurrentStage(timeline);
    expect(stage(timeline, 'WAITING_RESULT').state).toBe('CURRENT');
    expect(stage(timeline, 'WAITING_RESULT').note).toContain('Đã có đủ kết quả cận lâm sàng');
  });

  test('GAP bước 7c — kết quả tự công bố ngay khi thẩm định, không có bước "bác sĩ cho phép"', async () => {
    test.fail(
      true,
      'GAP: PatientDiagnosticResultService publishes a verified result immediately (TryRead -> isPublished); the spec says patients see results "khi bác sĩ cho phép", but no doctor-release gate exists.',
    );
    const published = await state.pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM diagnostic_result_versions WHERE verified_by_staff_id IS NOT NULL`,
    );
    expect(Number(published.rows[0].count)).toBeGreaterThan(0);
    // There is no release/allow flag to assert; the next call is the missing contract.
    await apiOk(state.api, 'POST', `/api/v1/doctor/consultation/${state.visitCode}/release-results`, state.doctor);
  });

  // ---------------------------------------------------------------------------
  // Step 8 — P2 auto return-consult queue; then manual fallback proves the flow.
  // ---------------------------------------------------------------------------
  test('GAP bước 8a — chốt kết quả cuối KHÔNG tự tạo lượt quay lại bác sĩ (P2)', async () => {
    test.fail(
      true,
      'GAP: DiagnosticOrderLifecycleHelper.TryTransitionVisitToReturnConsultationAsync deliberately never creates a RETURN_CONSULTATION queue entry (Stage E2 comment); spec step 8 requires the system to do it automatically with an R.. ticket.',
    );
    const visit = await state.pool.query<{ status: string }>(
      `SELECT status FROM visits WHERE id = $1`,
      [state.visitId],
    );
    expect(visit.rows[0].status).toBe('RETURN_CONSULTATION');
    const returns = await state.pool.query<{ queue_number: number }>(
      `SELECT queue_number FROM queue_entries
        WHERE visit_id = $1 AND queue_type = 'RETURN_CONSULTATION'
          AND upper(status) NOT IN ('CANCELLED','DEFERRED','COMPLETED')`,
      [state.visitId],
    );
    expect(returns.rowCount).toBe(1);
    expect(`R${String(returns.rows[0].queue_number).padStart(3, '0')}`).toMatch(/^R\d{3}$/);
  });

  test('Bước 8b — lễ tân điều phối khám kết luận: cấp R###; portal hiện quay lại phòng + STT', async () => {
    const enrollmentResponse = await state.api.post(
      `/api/v1/reception/visits/${state.visitCode}/return-enrollment`,
      {
        headers: authHeader(state.reception),
        data: { doctorId: IDS.examDoctor, confirmPresent: true, idempotencyKey: `luong-a-return-${Date.now()}` },
      },
    );
    expect(enrollmentResponse.status(), await enrollmentResponse.text()).toBe(200);
    const enrollment = (await enrollmentResponse.json()) as {
      visitStatus: string;
      ticket: { ticketNo: string; status: string; queueType: string };
    };
    expect(enrollment.visitStatus).toBe('RETURN_CONSULTATION');
    expect(enrollment.ticket.queueType).toBe('RETURN_CONSULTATION');
    expect(enrollment.ticket.status).toBe('READY');
    expect(enrollment.ticket.ticketNo).toMatch(/^R\d{3}$/);

    const timeline = await getPortalTimeline(state.api, state.patient, state.visitCode);
    expectSingleCurrentStage(timeline);
    const back = stage(timeline, 'BACK_TO_DOCTOR');
    expect(back.state).toBe('CURRENT');
    expect(back.note).toContain(`Số thứ tự ${enrollment.ticket.ticketNo.slice(1)}`);
    expect(back.location).toMatch(/Khám Tiêu hóa/);
  });

  test('GAP bước 8d — timeline cổng BN bỏ tiền tố R của STT quay lại', async () => {
    test.fail(
      true,
      'GAP: VisitJourneyService.Timeline formats the return ticket as "Số thứ tự 002." (numeric only); the BE ticket/API is R002, so the portal drops the R prefix the spec requires.',
    );
    const timeline = await getPortalTimeline(state.api, state.patient, state.visitCode);
    const back = stage(timeline, 'BACK_TO_DOCTOR');
    expect(back.note).toMatch(/Số thứ tự R\d{3}/);
  });

  test('GAP bước 8c — lượt quay lại không có bước BN quét QR / xác nhận có mặt riêng', async () => {
    test.fail(
      true,
      'GAP: return enrollment sets the ticket READY via reception confirmPresent; there is no patient QR check-in / arrival confirmation transition for the return ticket in the spec sense.',
    );
    const queue = await state.pool.query<{ arrived_at: string | null }>(
      `SELECT arrived_at FROM queue_entries
        WHERE visit_id = $1 AND queue_type = 'RETURN_CONSULTATION'
        ORDER BY id DESC LIMIT 1`,
      [state.visitId],
    );
    expect(queue.rows[0].arrived_at).toBeNull();
  });

  // ---------------------------------------------------------------------------
  // Step 9 — conclusion + prescription; portal required items.
  // ---------------------------------------------------------------------------
  test('Bước 9 — đọc KQ, chẩn đoán K29.5, kê đơn, ký đơn; portal có đơn + chờ trả tiền thuốc', async ({
    page,
  }) => {
    await expectOk(
      await state.api.post(`/api/v1/queue/service-points/${IDS.examServicePoint}/call-next`, {
        headers: authHeader(state.reception),
        data: {},
      }),
      'call return patient',
    );
    await expectOk(
      await state.api.post(`/api/v1/doctor/consultation/${state.visitCode}/open`, {
        headers: authHeader(state.doctor),
        data: {},
      }),
      'open return consultation',
    );

    await expectOk(
      await state.api.post(`/api/v1/doctor/consultation/${state.visitCode}/diagnosis`, {
        headers: authHeader(state.doctor),
        data: {
          primaryIcd10Code: 'K29.5',
          primaryClinicalDiagnosis: 'Viêm dạ dày mạn tính',
          clinicalConclusion: 'Viêm dạ dày mạn tính, đã loại trừ biến chứng.',
          isConfirmed: true,
        },
      }),
      'record diagnosis',
    );

    const prescriptionResponse = await state.api.post(
      `/api/v1/doctor/consultation/${state.visitCode}/prescriptions`,
      {
        headers: authHeader(state.doctor),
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
    expect(prescriptionResponse.status(), await prescriptionResponse.text()).toBe(200);
    const prescriptionBody = (await prescriptionResponse.json()) as {
      clinicalContext: {
        prescriptionSummary: {
          latestPrescriptionCode: string | null;
          latestPrescriptionStatus: string | null;
        };
      };
    };
    state.prescriptionCode =
      prescriptionBody.clinicalContext.prescriptionSummary.latestPrescriptionCode ?? '';
    expect(state.prescriptionCode).toMatch(/^RX-\d{6}-\d{4}$/);
    expect(prescriptionBody.clinicalContext.prescriptionSummary.latestPrescriptionStatus).toBe(
      'DRAFT',
    );

    const rxRow = await state.pool.query<{ id: string }>(
      `SELECT id FROM prescriptions WHERE prescription_code = $1`,
      [state.prescriptionCode],
    );
    state.prescriptionId = Number(rxRow.rows[0].id);

    await expectOk(
      await state.api.post(`/api/v1/doctor/consultation/${state.visitCode}/complete`, {
        headers: authHeader(state.doctor),
        data: {
          clinicalConclusion: 'Viêm dạ dày mạn tính; kết quả CLS không ghi nhận biến chứng.',
        },
      }),
      'complete visit',
    );

    const visit = await state.pool.query<{ status: string; completed_at: string | null }>(
      `SELECT status, completed_at FROM visits WHERE id = $1`,
      [state.visitId],
    );
    expect(visit.rows[0].status).toBe('COMPLETED');
    expect(visit.rows[0].completed_at).not.toBeNull();

    const rx = await state.pool.query<{ status: string }>(
      `SELECT status FROM prescriptions WHERE id = $1`,
      [state.prescriptionId],
    );
    expect(rx.rows[0].status).toBe('ISSUED');

    const medicine = await state.pool.query<{
      id: string;
      status: string;
      unit_price: string;
      quantity: string;
    }>(
      `SELECT id, status, unit_price, quantity FROM visit_charges
        WHERE visit_id = $1 AND prescription_id = $2 ORDER BY id`,
      [state.visitId, state.prescriptionId],
    );
    expect(medicine.rowCount).toBe(1);
    expect(medicine.rows[0].status).toBe('ACTIVE');
    state.medicineChargeId = Number(medicine.rows[0].id);
    state.medicineChargeTotal = Number(medicine.rows[0].unit_price);

    const journey = await getAppointmentJourney(state.api, state.patient, state.appointmentId);
    expect(journey?.currentStep).toBe('PRESCRIPTION_PAYMENT_PENDING');
    expect(journey?.nextAction?.instruction).toMatch(/thanh toán tiền thuốc/i);

    const timeline = await getPortalTimeline(state.api, state.patient, state.visitCode);
    expectSingleCurrentStage(timeline);
    expect(stage(timeline, 'CONCLUSION_PRESCRIBE').state).toBe('DONE');
    expect(stage(timeline, 'CONCLUSION_PRESCRIBE').note).toContain(state.prescriptionCode);
    expect(stage(timeline, 'PHARMACY_PAYMENT').state).toBe('CURRENT');
    expect(stage(timeline, 'PHARMACY_PAYMENT').note).toContain('1 khoản tiền thuốc còn chờ thanh toán');

    await useSession(page, state.patient, '/patient/home');
    await page.goto(`/appointments/${state.appointmentId}`);
    const panel = page.getByTestId('appointment-journey');
    await expect(panel).toContainText('Chờ thanh toán đơn thuốc');
    await expect(panel).toContainText(/thanh toán tiền thuốc/i);
  });

  test('GAP bước 9b — cổng BN không hiện chẩn đoán, đơn thuốc, tổng tiền thuốc', async ({ page }) => {
    test.fail(
      true,
      'GAP: the journey panel carries only currentStep/nextAction/pending CLS; diagnosis, prescription lines and medicine total are absent from the step view (they exist only on separate EMR pages, without the step banner).',
    );
    await useSession(page, state.patient, '/patient/home');
    await page.goto(`/appointments/${state.appointmentId}`);
    const panel = page.getByTestId('appointment-journey');
    await expect(panel).toContainText('K29.5');
    await expect(panel).toContainText('MED-001');
    await expect(panel).toContainText('Tổng tiền thuốc');
  });

  test('GAP bước 9c — cổng BN thiếu "Đến quầy nhà thuốc", nút QR và "Không lấy thuốc tại viện"', async ({
    page,
  }) => {
    test.fail(
      true,
      'GAP: VisitJourneyDto has no pharmacyQueue field, so AppointmentJourneyPharmacy and AppointmentPharmacyNotCollected never render; step 9 cannot show the pharmacy counter, QR payment or the not-collected action.',
    );
    await useSession(page, state.patient, '/patient/home');
    await page.goto(`/appointments/${state.appointmentId}`);
    await expect(page.getByText(/Đến quầy nhà thuốc/i).first()).toBeVisible();
    await expect(page.getByRole('link', { name: /Thanh toán QR/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /Không lấy thuốc tại viện/ })).toBeVisible();
  });

  // ---------------------------------------------------------------------------
  // Step 10 — medicine payment; P-ticket; portal pharmacy state.
  // ---------------------------------------------------------------------------
  test('Bước 10 — dược sĩ thu tiền thuốc; portal chuyển sang chờ cấp phát', async () => {
    const cash = await state.api.post(
      `/api/v1/pharmacy/visits/${state.visitCode}/payments/cash`,
      {
        headers: authHeader(state.pharmacy),
        data: {
          visitChargeIds: [state.medicineChargeId],
          idempotencyKey: `luong-a-medicine-${Date.now()}`,
        },
      },
    );
    expect([200, 201], await cash.text()).toContain(cash.status());
    const paid = (await cash.json()) as CashPaymentResponse;
    expect(paid.status).toBe('PAID');
    expect(paid.amount).toBe(state.medicineChargeTotal);

    const journey = await getAppointmentJourney(state.api, state.patient, state.appointmentId);
    expect(journey?.currentStep).toBe('PHARMACY');
    expect(journey?.nextAction?.destinationType).toBe('PHARMACY');

    const timeline = await getPortalTimeline(state.api, state.patient, state.visitCode);
    expectSingleCurrentStage(timeline);
    expect(stage(timeline, 'PHARMACY_PAYMENT').state).toBe('DONE');
    expect(stage(timeline, 'PHARMACY_PAYMENT').note).toContain('Đã thanh toán đủ tiền thuốc');
    const pharmacy = stage(timeline, 'PHARMACY_RECEIVE');
    expect(pharmacy.state).toBe('CURRENT');
    expect(pharmacy.note).toContain('Đang chờ cấp phát thuốc');
  });

  test('GAP bước 10b — trả tiền thuốc không cấp STT P### và portal không hiện STT nhà thuốc', async () => {
    test.fail(
      true,
      'GAP: no code path creates a PHARMACY queue entry after medicine payment; VisitQueueEnrollmentService.EnrollPharmacyAsync is only reachable manually, the journey has no pharmacyQueue to show P00x, and the pharmacy stage therefore has no counter location.',
    );
    const timeline = await getPortalTimeline(state.api, state.patient, state.visitCode);
    expect(stage(timeline, 'PHARMACY_RECEIVE').location).toMatch(/Cấp phát thuốc/);

    const queues = await state.pool.query<{ queue_number: number }>(
      `SELECT queue_number FROM queue_entries
        WHERE visit_id = $1 AND queue_type = 'PHARMACY'
        ORDER BY id DESC LIMIT 1`,
      [state.visitId],
    );
    expect(queues.rowCount).toBe(1);
    expect(`P${String(queues.rows[0].queue_number).padStart(3, '0')}`).toMatch(/^P\d{3}$/);

    const journey = await getAppointmentJourney(state.api, state.patient, state.appointmentId);
    expect(journey && 'pharmacyQueue' in journey).toBe(true);
  });

  // ---------------------------------------------------------------------------
  // Step 11 — prepare (FEFO) + GPP + scan + dispense; portal "mời đến quầy".
  // ---------------------------------------------------------------------------
  test('Bước 11 — soạn FEFO, chặn sai mã/thiếu GPP, phát đủ; portal báo đã cấp phát', async () => {
    const items = await state.pool.query<{ id: string }>(
      `SELECT id FROM prescription_items WHERE prescription_id = $1 ORDER BY id`,
      [state.prescriptionId],
    );
    const prepare = await state.api.post(
      `/api/v1/pharmacy/prescriptions/${state.prescriptionCode}/prepare`,
      {
        headers: authHeader(state.pharmacy),
        data: {
          items: items.rows.map((row) => ({
            prescriptionItemId: Number(row.id),
            pickedQuantity: 10,
          })),
        },
      },
    );
    expect(prepare.status(), await prepare.text()).toBe(200);
    const prepared = (await prepare.json()) as { status: string; allocations: unknown[] };
    expect(prepared.status).toBe('READY');
    expect(prepared.allocations).toHaveLength(1);

    const wrongScan = await dispense({ scannedCode: 'RX-000000-9999', checksConfirmed: true });
    expect(wrongScan.status(), await wrongScan.text()).toBe(400);
    expect((await errorBody(wrongScan)).code).toBe('SCAN_CODE_MISMATCH');

    const noGpp = await dispense({ scannedCode: state.prescriptionCode, checksConfirmed: false });
    expect(noGpp.status(), await noGpp.text()).toBe(400);
    expect((await errorBody(noGpp)).code).toBe('GPP_CHECKS_REQUIRED');

    const dispensed = await dispense({
      scannedCode: state.prescriptionCode,
      checksConfirmed: true,
    });
    expect(dispensed.status(), await dispensed.text()).toBe(200);
    const receipt = (await dispensed.json()) as { dispenseCode: string };
    expect(receipt.dispenseCode).toMatch(/^DISP-/);

    const rx = await state.pool.query<{ status: string }>(
      `SELECT status FROM prescriptions WHERE id = $1`,
      [state.prescriptionId],
    );
    expect(rx.rows[0].status).toBe('DISPENSED');
    const stock = await state.pool.query<{ quantity_on_hand: string }>(
      `SELECT quantity_on_hand FROM medicine_batches WHERE id = 1`,
    );
    expect(Number(stock.rows[0].quantity_on_hand)).toBe(state.initialStock - 10);

    const timeline = await getPortalTimeline(state.api, state.patient, state.visitCode);
    expect(stage(timeline, 'PHARMACY_RECEIVE').state).toBe('DONE');
    expect(stage(timeline, 'PHARMACY_RECEIVE').note).toContain('Đã cấp phát thuốc');
  });

  test('GAP bước 11b — không có thông báo "Mời P### đến quầy" và portal không hiện trạng thái sẵn sàng', async ({
    page,
  }) => {
    test.fail(
      true,
      'GAP: no pharmacy-ready in-app notification type/template exists, and the portal journey never receives pharmacyQueue (READY) so it cannot show "Mời P012 đến quầy".',
    );
    const notifications = await state.pool.query<{ subject: string | null; body: string | null }>(
      `SELECT subject, body FROM notifications WHERE visit_id = $1`,
      [state.visitId],
    );
    const message = notifications.rows.some((row) =>
      new RegExp(`Mời\\s+P\\d{3}|P\\d{3}\\s+đến quầy`, 'i').test(`${row.subject ?? ''} ${row.body ?? ''}`),
    );
    expect(message).toBe(true);

    await useSession(page, state.patient, '/patient/home');
    await page.goto(`/appointments/${state.appointmentId}`);
    await expect(page.getByText(/Mời P\d{3} đến quầy/).first()).toBeVisible();
  });

  // ---------------------------------------------------------------------------
  // Step 12 — completion; portal summary.
  // ---------------------------------------------------------------------------
  test('Bước 12 — lượt khám hoàn tất; portal chuyển trạng thái hoàn tất', async ({ page }) => {
    const journey = await getAppointmentJourney(state.api, state.patient, state.appointmentId);
    expect(journey?.currentStep).toBe('COMPLETED');
    expect(journey?.visitStatus).toBe('COMPLETED');

    const timeline = await getPortalTimeline(state.api, state.patient, state.visitCode);
    expect(timeline.currentStageCode).toBe('COMPLETED');
    expect(timeline.stages.filter((item) => item.state === 'CURRENT')).toHaveLength(0);
    expect(timeline.stages.find((item) => item.code === 'COMPLETED')?.state).toBe('DONE');

    await useSession(page, state.patient, '/patient/home');
    await openPortalTimeline(page, state.visitCode);
    await expect(page.getByText('Hoàn tất').first()).toBeVisible();
    await page.reload();
    await expect(page.getByTestId('visit-timeline-stepper')).toBeVisible();
  });

  test('GAP bước 12b — cổng BN không có tóm tắt hoàn tất (chẩn đoán/KQ/đơn/hoá đơn/hẹn tái khám)', async ({
    page,
  }) => {
    test.fail(
      true,
      'GAP: the completed timeline only labels the final stage; no consolidation of diagnosis, CLS results, prescription, invoice and follow-up exists in one portal summary as step 12 requires.',
    );
    await useSession(page, state.patient, '/patient/home');
    await openPortalTimeline(page, state.visitCode);
    await expect(page.getByTestId('visit-timeline-stepper')).toContainText('K29.5');
    await expect(page.getByTestId('visit-timeline-stepper')).toContainText('MED-001');
    await expect(page.getByTestId('visit-timeline-stepper')).toContainText(/hóa đơn|hoá đơn/i);
  });

  // ---------------------------------------------------------------------------
  // Local helpers
  // ---------------------------------------------------------------------------
  async function getCharges(visitIdentifier: string): Promise<ChargesResponse> {
    return apiOk<ChargesResponse>(
      state.api,
      'GET',
      `/api/v1/reception/visits/${visitIdentifier}/charges`,
      state.reception,
    );
  }

  async function diagnosticQueues(): Promise<Array<{ id: number; ticketNo: string | null }>> {
    const result = await state.pool.query<{ id: string; queue_number: number }>(
      `SELECT id, queue_number FROM queue_entries
        WHERE visit_id = $1 AND queue_type = 'DIAGNOSTIC'
          AND upper(status) NOT IN ('CANCELLED','COMPLETED','SKIPPED','DEFERRED')
        ORDER BY id`,
      [state.visitId],
    );
    return result.rows.map((row) => ({
      id: Number(row.id),
      ticketNo: `C${String(row.queue_number).padStart(3, '0')}`,
    }));
  }

  async function payQr(chargeIds: number[], tag: string): Promise<QrPaymentResponse> {
    const qrResponse = await state.api.post(
      `/api/v1/reception/visits/${state.visitCode}/payments/qr`,
      {
        headers: authHeader(state.reception),
        data: { visitChargeIds: chargeIds, idempotencyKey: `luong-a-${tag}-${Date.now()}` },
      },
    );
    expect([200, 201], await qrResponse.text()).toContain(qrResponse.status());
    const qr = (await qrResponse.json()) as QrPaymentResponse;
    expect(qr.status).toBe('PENDING');
    expect(qr.qrPayload.startsWith('000201')).toBe(true);
    expect(qr.qrPayload).toContain(VIETQR_ACCOUNT.bin);

    state.webhookExternalId += 1;
    const webhook = await state.api.post('/api/v1/payments/sepay/webhook', {
      headers: { Authorization: `Apikey ${SEPAY_KEY}` },
      data: {
        id: state.webhookExternalId,
        gateway: 'MB',
        transactionDate: `${state.bookingIso} 15:15:00`,
        accountNumber: VIETQR_ACCOUNT.accountNumber,
        code: qr.paymentCode,
        content: qr.transferContent,
        transferType: 'in',
        transferAmount: qr.amount,
        referenceCode: `FT-LUONG-A-${tag}-${state.webhookExternalId}`,
      },
    });
    expect(webhook.status(), await webhook.text()).toBe(200);
    const body = (await webhook.json()) as { success?: boolean };
    expect(body.success).toBe(true);

    const row = await state.pool.query<{ status: string }>(
      `SELECT status FROM payments WHERE id = $1`,
      [qr.paymentId],
    );
    expect(row.rows[0].status).toBe('PAID');
    return qr;
  }

  async function enterResult(
    orderCode: string,
    input: { resultText: string; conclusion: string; reportFileUrl?: string; status: string },
  ): Promise<void> {
    const response = await state.api.post(`/api/v1/diagnostic/orders/${orderCode}/result`, {
      headers: authHeader(state.diag1),
      data: {
        resultText: input.resultText,
        conclusion: input.conclusion,
        reportFileUrl: input.reportFileUrl,
        resultStatus: input.status,
      },
    });
    expect(response.status(), await response.text()).toBe(200);
  }

  function dispense(input: { scannedCode: string; checksConfirmed: boolean }): Promise<APIResponse> {
    return state.api.post(
      `/api/v1/pharmacy/prescriptions/${state.prescriptionCode}/dispense`,
      {
        headers: authHeader(state.pharmacy),
        data: {
          prescriptionIdOrCode: state.prescriptionCode,
          receiverName: 'Bệnh nhân tự nhận thuốc',
          relationship: 'Bản thân',
          isIdentityVerified: true,
          checksConfirmed: input.checksConfirmed,
          scannedCode: input.scannedCode,
          idempotencyKey: `luong-a-dispense-${input.scannedCode}-${Date.now()}`,
        },
      },
    );
  }

  async function findDateOption(listbox: Locator, dateIso: string): Promise<Locator> {
    const dayNumber = dateIso.slice(8, 10);
    const options = listbox.getByRole('option');
    await expect(options.first()).toBeVisible();
    const count = await options.count();
    for (let index = 0; index < count; index += 1) {
      const option = options.nth(index);
      const text = (await option.locator('span.my-1').innerText()).trim();
      if (text === dayNumber) return option;
    }
    throw new Error(`Booking date ${dateIso} (day ${dayNumber}) is not visible.`);
  }

  async function expectOk(response: APIResponse, label: string): Promise<void> {
    expect(response.status(), `${label}: ${await response.text()}`).toBe(200);
  }

  async function errorBody(
    response: APIResponse,
  ): Promise<{ code?: string; detail?: string; title?: string }> {
    try {
      return (await response.json()) as { code?: string; detail?: string; title?: string };
    } catch {
      return {};
    }
  }
});

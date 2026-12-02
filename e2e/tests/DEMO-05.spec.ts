import { expect, request as playwrightRequest, test, type APIRequestContext, type Page } from '@playwright/test';
import type { Pool } from 'pg';

import { getSystemClock, resetDemoClock, setDemoClock } from '../fixtures/clock';
import { closeE2EPool, createE2EPool, markFeePaid } from '../fixtures/db';

/**
 * DEMO-05 — cross-day CLS (đặt CLS ngày 1, trả kết quả + khám kết luận ngày 2).
 *
 * Day 1 setup is API-driven on purpose: the appointment/walk-in + doctor ordering screens belong
 * to DEMO-03/04. Everything that proves the cross-day contract is then driven through the real UI
 * on day 2: diagnostic confirm → receive → execute → enter/verify result (two staff), reception
 * return coordination, doctor result review, diagnosis and visit completion.
 *
 * Selector note: every locator is a verified role/label from the current frontend. Existing
 * `data-testid` attributes are used where the UI intentionally exposes them (diagnostic worklist /
 * review / receive / execution / result entry and doctor result cards).
 *
 * Environment: backend + frontend already running (see e2e/README.md). One worker, one login per
 * role (login rate limit 10/min/IP).
 */

const API_URL = (process.env.E2E_API_URL ?? 'http://localhost:5168').replace(/\/+$/, '');
const DEMO_PASSWORD = 'Demo@12345';

const DAY_ONE = '2026-12-01T09:00';
const DAY_TWO = '2026-12-02T08:30';
const DAY_ONE_DATE = '2026-12-01';
const DAY_TWO_DATE = '2026-12-02';

const PATIENT_CODE = 'PAT-0001';
const RECEPTION_EMAIL = 'reception01@medflow.test';
const DOCTOR_EMAIL = 'doctor01@medflow.test';
const DIAGNOSTIC_ONE_EMAIL = 'diagnostic_staff01@medflow.test';
const DIAGNOSTIC_TWO_EMAIL = 'diagnostic_staff02@medflow.test';

const DOCTOR_ID = 1;
const DIAGNOSTIC_SERVICE_ID = 5; // DIA-CBC (requires two-person verification)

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

interface WalkInResponse {
  visitId: number;
  visitCode: string;
  servicePointId: number;
  queueEntryId: number;
  doctorId: number | null;
  roomId: number | null;
}

interface ReturnEnrollmentResponse {
  visitId: number;
  visitCode: string;
  visitStatus: string;
  assignedDoctorId: number;
  assignedDoctorName: string;
  ticket: {
    queueEntryId: number;
    ticketNo: string;
    queueNumber: number;
    queueDate: string;
    queueType: string;
    status: string;
    servicePointId: number | null;
    roomId: number | null;
  };
}

interface ResumeContextResponse {
  visitId: number;
  visitStatus: string;
  checkedInAt: string | null;
  lastPresentDate: string | null;
  isPresentToday: boolean;
  isReadyForReturn: boolean;
  readyForReturnAt: string | null;
  assignedDoctorId: number | null;
  diagnosticOrders: Array<{
    orderId: number;
    orderCode: string;
    orderStatus: string;
    isPaymentSettled: boolean;
    canResumeToday: boolean;
    isExpiredForReview: boolean;
  }>;
}

test.describe.configure({ mode: 'serial', timeout: 240_000 });

test.describe('DEMO-05 — cross-day CLS', () => {
  let pool: Pool;
  let api: APIRequestContext;
  const sessions = new Map<string, LoginResponse>();

  let visitId = 0;
  let visitCode = '';
  let orderId = 0;
  let orderCode = '';
  let examServicePointId = 0;
  let dayOneContext: ResumeContextResponse | null = null;
  let returnEnrollment: ReturnEnrollmentResponse | null = null;
  /** Day-1 printed result-slip (RS-, ADR-0068) scanned at the reception counter on day 2. */
  let returnScheduleCode = '';
  let returnScanCode = '';
  let returnScanUrl = '';

  test.beforeAll(async () => {
    pool = createE2EPool();
    api = await playwrightRequest.newContext({ baseURL: API_URL });

    // Room-scoped CLS (migration 055/056): the seeded demo staff are assigned to selected
    // service points, while this spec drives one staff account through the cross-day order.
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

    await setDemoClock(DAY_ONE, api);

    // ── Day 1: reception registers a walk-in for doctor01 / room RM-001 ────────────────────────
    const reception = await login(RECEPTION_EMAIL);
    const walkInResponse = await api.post('/api/v1/reception/visits/walk-in', {
      headers: bearer(reception),
      data: {
        patientCode: PATIENT_CODE,
        departmentId: '2',
        serviceId: '1',
        reasonForVisit: 'Đau thượng vị kéo dài nhiều ngày, đầy hơi sau ăn',
        priority: 'NORMAL',
        paymentMethod: 'CASHIER',
        isIdentityVerified: true,
        doctorId: String(DOCTOR_ID),
        examinationRoomId: '1',
      },
    });
    expect(walkInResponse.status(), await walkInResponse.text()).toBe(201);
    const walkIn = (await walkInResponse.json()) as WalkInResponse;
    visitId = walkIn.visitId;
    visitCode = walkIn.visitCode;
    examServicePointId = walkIn.servicePointId;

    // Pay the examination fee (payment UI is DEMO-03/07; the suite uses the DB ledger helper).
    await markFeePaid(pool, { visitCode });

    // ── Day 1: doctor calls, opens, records the clinical exam and orders one CLS ───────────────
    const doctor = await login(DOCTOR_EMAIL);
    const callResponse = await api.post(`/api/v1/queue/service-points/${examServicePointId}/call-next`, {
      headers: bearer(doctor),
      data: { notes: 'DEMO-05: gọi bệnh nhân vào phòng khám ngày 1' },
    });
    expect(callResponse.status(), await callResponse.text()).toBe(200);

    const openResponse = await api.post(`/api/v1/doctor/consultation/${visitCode}/open`, {
      headers: bearer(doctor),
      data: {},
    });
    expect(openResponse.status(), await openResponse.text()).toBe(200);
    const opened = await openResponse.json();

    const examResponse = await api.post(`/api/v1/doctor/consultation/${visitCode}/clinical-examination`, {
      headers: bearer(doctor),
      data: {
        presentingComplaint: 'Đau thượng vị kéo dài nhiều ngày',
        symptomHistory: 'Đau tăng sau ăn, đầy hơi, không nôn ra máu',
        clinicalFindings: 'Bụng mềm, ấn đau nhẹ vùng thượng vị, không đề kháng',
        bpSystolicMmhg: 120,
        bpDiastolicMmhg: 80,
        pulseBpm: 78,
        temperatureC: 36.8,
        spo2Percent: 98,
        heightCm: 170,
        weightKg: 65,
        isConfirmed: true,
        expectedStateVersion: opened.queue?.stateVersion ?? null,
      },
    });
    expect(examResponse.status(), await examResponse.text()).toBe(200);
    const examined = await examResponse.json();

    const orderResponse = await api.post(`/api/v1/doctor/consultation/${visitCode}/diagnostic-orders`, {
      headers: bearer(doctor),
      data: {
        serviceId: DIAGNOSTIC_SERVICE_ID,
        priority: 'NORMAL',
        requiredForConclusion: true,
        transitionToAwaitingResults: true,
        instruction: 'Lấy máu tĩnh mạch buổi sáng, bệnh nhân quay lại đọc kết quả ngày mai',
        expectedStateVersion: examined.queue?.stateVersion ?? null,
      },
    });
    expect(orderResponse.status(), await orderResponse.text()).toBe(200);
    const ordered = await orderResponse.json();
    const createdOrder = (ordered.createdDiagnosticOrders ?? [])[0];
    expect(createdOrder, 'doctor must receive the created CLS order').toBeTruthy();
    orderId = createdOrder.orderId;
    orderCode = createdOrder.orderCode;
    expect(createdOrder.status).toBe('ORDERED');

    // Pay the CLS fee so day 2 staff can confirm/receive the carry-over order.
    await markFeePaid(pool, { visitCode });

    // ── Day 1: diagnostic staff prints the result-slip (RS-) return schedule ──────────────────
    // ADR-0068: the RS- scan code is issued by the ticket endpoint (idempotent) and printed on the
    // return slip; the day-2 reception scan below resolves exactly that code.
    const diagnosticOne = await login(DIAGNOSTIC_ONE_EMAIL);
    const scheduleResponse = await api.post('/api/v1/visit-return-schedules', {
      headers: bearer(diagnosticOne),
      data: {
        VisitId: String(visitId),
        DiagnosticOrderId: String(orderId),
        ExpectedResultAt: `${DAY_TWO_DATE}T08:00:00`,
        ScheduledReturnAt: `${DAY_TWO_DATE}T08:30:00`,
        Instructions: 'Nhịn ăn 6 giờ trước khi lấy máu, mang theo phiếu hẹn khi quay lại.',
        Note: 'E2E DEMO-05: phiếu hẹn trả kết quả CLS in ngày 1',
      },
    });
    expect(scheduleResponse.status(), await scheduleResponse.text()).toBe(201);
    const schedule = (await scheduleResponse.json()) as { scheduleCode: string };
    returnScheduleCode = schedule.scheduleCode;

    const ticketResponse = await api.get(
      `/api/v1/visit-return-schedules/${encodeURIComponent(returnScheduleCode)}/ticket`,
      { headers: bearer(diagnosticOne) },
    );
    expect(ticketResponse.status(), await ticketResponse.text()).toBe(200);
    const ticket = (await ticketResponse.json()) as {
      scheduleCode: string;
      scanCode: string;
      scanUrl: string;
    };
    returnScanCode = ticket.scanCode;
    returnScanUrl = ticket.scanUrl;
    expect(returnScanCode).toMatch(/^RS-[23456789BCFGHJKMNPQRSTVXZ]{10}$/);
    expect(returnScanUrl).toContain(`/s/${returnScanCode}`);

    // Day 1 evidence: order is pending, the visit is awaiting results, no return is ready yet.
    const contextResponse = await api.get(`/api/v1/reception/visits/${visitCode}/resume-context`, {
      headers: bearer(reception),
    });
    expect(contextResponse.status(), await contextResponse.text()).toBe(200);
    dayOneContext = (await contextResponse.json()) as ResumeContextResponse;

    expect(dayOneContext.lastPresentDate?.slice(0, 10)).toBe(DAY_ONE_DATE);
    expect(dayOneContext.isPresentToday).toBe(true);
    expect(dayOneContext.isReadyForReturn).toBe(false);
    expect(dayOneContext.diagnosticOrders).toHaveLength(1);
    expect(dayOneContext.diagnosticOrders[0]).toMatchObject({
      orderId,
      orderCode,
      orderStatus: 'ORDERED',
      isPaymentSettled: true,
    });

    const orderedDay = await scalar<string>(
      `SELECT to_char(ordered_at, 'YYYY-MM-DD') FROM diagnostic_orders WHERE id = $1`,
      [orderId],
    );
    expect(orderedDay).toBe(DAY_ONE_DATE);
  });

  test.afterAll(async () => {
    try {
      await resetDemoClock(api);
    } finally {
      await cleanupVisit(visitId);
      await closeE2EPool(pool);
      await api.dispose();
    }
  });

  test('happy: day-1 CLS order → day-2 result, return routing and doctor completion', async ({ page }) => {
    // ── Advance the demo clock across the day boundary (forward only) ──────────────────────────
    await setDemoClock(DAY_TWO, api);
    const clock = await getSystemClock(api);
    const vnNow = new Intl.DateTimeFormat('sv-SE', {
      timeZone: 'Asia/Ho_Chi_Minh',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(new Date(clock.nowUtc));
    // The exact minute can tick while the request is in flight; the day boundary is the contract.
    expect(vnNow.slice(0, 10), `demo clock should be on ${DAY_TWO_DATE}: ${vnNow}`).toBe(DAY_TWO_DATE);
    expect(vnNow.slice(11, 13)).toBe('08');

    // ── EDGE 1: the day-1 pending order is visible and actionable for day-2 staff ─────────────
    await applySession(page, DIAGNOSTIC_ONE_EMAIL);
    await page.goto('/diagnostic/worklist');
    const worklistRow = page.getByTestId(`worklist-row-${orderCode}`);
    await expect(worklistRow).toBeVisible();
    await expect(worklistRow).toContainText('Lượt khám nhiều ngày');
    await expect(worklistRow).toContainText('Chờ xác nhận');
    await expect(
      worklistRow.getByRole('button', { name: `Xác nhận chỉ định ${orderCode}` }),
    ).toBeVisible();

    // Staff 1 confirms the carry-over order.
    await page.goto(`/diagnostic/orders/${encodeURIComponent(orderCode)}/review`);
    const confirmForm = page.getByTestId('confirm-order-form');
    await expect(confirmForm).toBeVisible({ timeout: 30_000 });
    const confirmResponse = page.waitForResponse(
      (res) =>
        res.url().includes(`/api/v1/diagnostic/orders/${orderCode}/confirm`) &&
        res.request().method() === 'POST',
    );
    await page.getByRole('button', { name: /Xác nhận chỉ định & Xếp hàng đợi/ }).click();
    expect((await confirmResponse).status()).toBe(200);
    await expect(page.getByTestId('confirm-order-success-banner')).toBeVisible();

    // Staff 1 receives the patient into today's diagnostic queue (day-2 queue entry).
    await page.goto(`/diagnostic/orders/${encodeURIComponent(orderCode)}/receive`);
    const receiveForm = page.getByTestId('receive-patient-form');
    await expect(receiveForm).toBeVisible({ timeout: 30_000 });
    const receiveResponse = page.waitForResponse(
      (res) =>
        res.url().includes(`/api/v1/diagnostic/orders/${orderCode}/receive`) &&
        res.request().method() === 'POST',
    );
    await page.getByRole('button', { name: /Tiếp nhận bệnh nhân & Chuyển vào hàng đợi/ }).click();
    expect((await receiveResponse).status()).toBe(200);
    await expect(page.getByTestId('receive-patient-success-banner')).toBeVisible();

    // Staff 1 executes the service: start → complete.
    await page.goto(`/diagnostic/orders/${encodeURIComponent(orderCode)}/execution`);
    const startButton = page.getByTestId('execution-start-button');
    await expect(startButton).toBeVisible({ timeout: 30_000 });
    const startResponse = page.waitForResponse(
      (res) =>
        res.url().includes(`/api/v1/diagnostic/orders/${orderCode}/start`) &&
        res.request().method() === 'POST',
    );
    await startButton.click();
    expect((await startResponse).status()).toBe(200);

    const completeButton = page.getByTestId('execution-complete-button');
    await expect(completeButton).toBeVisible({ timeout: 20_000 });
    const completeExecutionResponse = page.waitForResponse(
      (res) =>
        res.url().includes(`/api/v1/diagnostic/orders/${orderCode}/complete`) &&
        res.request().method() === 'POST',
    );
    await completeButton.click();
    expect((await completeExecutionResponse).status()).toBe(200);
    await expect(page.getByTestId('execution-action-summary')).toContainText(/Hoàn tất/);

    // Staff 1 enters the result as PENDING_VERIFY (two-person rule forbids self-verification).
    await page.goto(`/diagnostic/results/${encodeURIComponent(orderCode)}`);
    const resultForm = page.getByTestId('result-entry-form');
    await expect(resultForm).toBeVisible({ timeout: 30_000 });
    await page
      .getByLabel('Nội dung kết quả cận lâm sàng')
      .fill('WBC 7.2 G/L, Hb 13.8 g/dL, PLT 250 G/L — không có bất thường');
    await page
      .getByLabel('Kết luận chẩn đoán cận lâm sàng')
      .fill('Công thức máu trong giới hạn bình thường');
    await page.getByRole('radio', { name: /Chờ duyệt kết quả/ }).check();
    const enterResultResponse = page.waitForResponse(
      (res) =>
        res.url().endsWith(`/api/v1/diagnostic/orders/${orderCode}/result`) &&
        res.request().method() === 'POST',
    );
    await page.getByRole('button', { name: /Lưu kết quả/ }).click();
    expect((await enterResultResponse).status()).toBe(200);
    await expect(page.getByTestId('result-entry-success')).toContainText('Chờ duyệt kết quả');

    // Staff 2 independently verifies the carry-over result on day 2.
    await applySession(page, DIAGNOSTIC_TWO_EMAIL);
    await page.goto(`/diagnostic/results/${encodeURIComponent(orderCode)}`);
    await expect(page.getByTestId('result-entry-form')).toBeVisible({ timeout: 30_000 });
    const resultPanel = page.getByTestId('diagnostic-result-entry-detail-panel');
    await expect(resultPanel).toContainText('Chờ duyệt kết quả');
    const verifyResponse = page.waitForResponse(
      (res) =>
        res.url().endsWith(`/api/v1/diagnostic/orders/${orderCode}/result`) &&
        res.request().method() === 'POST',
    );
    await page.getByRole('button', { name: /Duyệt & trả kết quả/ }).click();
    expect((await verifyResponse).status()).toBe(200);
    await expect(page.getByTestId('result-entry-success')).toContainText('Đã thẩm định');
    await expect(page.getByTestId('result-finalized-lock-banner')).toBeVisible();

    // Result publish timestamp is on day 2 (the order itself was placed on day 1).
    const finalizedAt = await row<{ status: string; finalized_day: string; verified_day: string }>(
      `SELECT r.status,
              to_char(r.finalized_at, 'YYYY-MM-DD') AS finalized_day,
              to_char(v.verified_at, 'YYYY-MM-DD') AS verified_day
         FROM diagnostic_results r
         JOIN diagnostic_result_versions v ON v.diagnostic_result_id = r.id
        WHERE r.diagnostic_order_id = $1
        ORDER BY v.version_no DESC
        LIMIT 1`,
      [orderId],
    );
    expect(finalizedAt.status).toBe('VERIFIED');
    expect(finalizedAt.finalized_day).toBe(DAY_TWO_DATE);
    expect(finalizedAt.verified_day).toBe(DAY_TWO_DATE);

    // ── Reception counter, day 2: scan the printed RS- result slip (USB scanner types the link) ─
    await applySession(page, RECEPTION_EMAIL);
    await page.goto('/reception/queue');

    const scanInput = page.getByLabel('Quét mã');
    await expect(scanInput).toBeVisible({ timeout: 30_000 });
    await scanInput.fill(returnScanUrl);
    await scanInput.press('Enter');

    const scanDialog = page.locator('[role="dialog"]').filter({ hasText: 'Kết quả quét mã' });
    await expect(scanDialog).toBeVisible({ timeout: 30_000 });
    await expect(scanDialog.getByText('Phiếu hẹn trả kết quả cận lâm sàng')).toBeVisible();
    await expect(scanDialog.getByText(returnScanCode, { exact: true })).toBeVisible();

    const arriveResponse = page.waitForResponse(
      (res) =>
        res.url().includes(`/visit-return-schedules/${returnScheduleCode}/arrive`) &&
        res.request().method() === 'POST',
    );
    const arriveButton = scanDialog.getByRole('button', { name: 'Bệnh nhân đã đến' });
    await expect(arriveButton).toBeVisible();
    await arriveButton.click();
    expect((await arriveResponse).status()).toBe(200);
    // The scan resolved the day-1 slip and the arrival was recorded on the visit.
    await expect(scanDialog.getByRole('status')).toContainText(
      `Đã ghi nhận bệnh nhân quay lại theo hẹn (${returnScheduleCode})`,
    );

    const arrived = await row<{ status: string; arrived_day: string | null }>(
      `SELECT status, to_char(arrived_at, 'YYYY-MM-DD') AS arrived_day
         FROM visit_return_schedules
        WHERE schedule_code = $1`,
      [returnScheduleCode],
    );
    expect(arrived.status).toBe('ARRIVED');
    expect(arrived.arrived_day).toBe(DAY_TWO_DATE);

    // Two "Đóng" buttons: the icon-only X (aria-label) and the footer button — close via the footer.
    await scanDialog.getByRole('button', { name: 'Đóng', exact: true }).last().click();
    await expect(scanDialog).toBeHidden();

    // ── Reception coordinates the day-2 return consultation (result-conclusion ticket) ────────
    await page.getByRole('button', { name: 'Điều phối khám kết luận' }).click();
    const modalHeading = page.getByRole('heading', { name: 'Điều phối khám kết luận' });
    await expect(modalHeading).toBeVisible();
    await page.getByRole('textbox', { name: 'Mã lượt khám' }).fill(visitCode);
    await page.getByRole('button', { name: 'Tra cứu', exact: true }).click();
    await expect(page.getByText('Sẵn sàng khám kết luận')).toBeVisible({ timeout: 30_000 });
    await page.getByRole('radio', { name: /BS Nguyễn Minh Đức/ }).check();
    await page.getByRole('checkbox', { name: /Xác nhận bệnh nhân có mặt tại quầy/ }).check();

    const enrollmentResponse = page.waitForResponse(
      (res) =>
        res.url().includes(`/api/v1/reception/visits/${visitCode}/return-enrollment`) &&
        res.request().method() === 'POST',
    );
    await page.getByRole('button', { name: /Cấp số & điều phối/ }).click();
    const enrolled = await enrollmentResponse;
    expect(enrolled.status()).toBe(200);
    returnEnrollment = (await enrolled.json()) as ReturnEnrollmentResponse;

    // EDGE 2: return routing is tied to the same cross-day visit and the original doctor.
    expect(returnEnrollment.visitId).toBe(visitId);
    expect(returnEnrollment.assignedDoctorId).toBe(DOCTOR_ID);
    expect(returnEnrollment.ticket.queueType).toBe('RETURN_CONSULTATION');
    expect(returnEnrollment.ticket.queueDate).toBe(DAY_TWO_DATE);
    await expect(page.getByText(/Đã cấp số khám kết luận/)).toBeVisible();

    // ── Doctor: assigned queue → cross-day workspace → result review → diagnosis → complete ────
    await applySession(page, DOCTOR_EMAIL);
    await page.goto('/doctor/assigned-queue');
    const returnBadge = page.getByText('Đọc KQ CLS').first();
    await expect(returnBadge).toBeVisible({ timeout: 30_000 });
    const visitRow = page.getByRole('row').filter({ hasText: visitCode });
    await expect(visitRow).toBeVisible();

    const callNextResponse = page.waitForResponse(
      (res) => res.url().includes('/call-next') && res.request().method() === 'POST',
    );
    await page.getByRole('button', { name: /Gọi bệnh nhân tiếp theo/ }).first().click();
    const called = await callNextResponse;
    expect(called.status()).toBe(200);
    const calledBody = await called.json();
    expect(calledBody.outcome).toBe('CALLED');
    expect(calledBody.calledEntry?.visitCode).toBe(visitCode);
    expect(calledBody.calledEntry?.queueType).toBe('RETURN_CONSULTATION');

    await page.getByRole('row').filter({ hasText: visitCode }).getByRole('button', { name: /Mở bàn khám/ }).click();
    await expect(page).toHaveURL(new RegExp(`/doctor/consultation/${visitCode}$`), { timeout: 15_000 });
    await expect(page.getByText('Lượt khám nhiều ngày')).toBeVisible({ timeout: 30_000 });

    const openSessionButton = page.getByRole('button', { name: /Bắt đầu khám lâm sàng/ });
    await expect(openSessionButton).toBeVisible({ timeout: 20_000 });
    const openSessionResponse = page.waitForResponse(
      (res) => res.url().includes(`/doctor/consultation/${visitCode}/open`) && res.request().method() === 'POST',
    );
    await openSessionButton.click();
    expect((await openSessionResponse).status()).toBe(200);

    // Doctor views the cross-day result; the signed-at stamp is on day 2.
    await page.goto(`/doctor/consultation/${encodeURIComponent(visitCode)}/diagnostic-results`);
    const resultCard = page.getByTestId(`diagnostic-result-card-${orderCode}`);
    await expect(resultCard).toBeVisible({ timeout: 30_000 });
    await expect(resultCard).toContainText('Công thức máu trong giới hạn bình thường');
    const resultDetail = page.getByTestId('diagnostic-result-detail-panel');
    await expect(resultDetail).toContainText(/Ký số lúc/i);
    await expect(resultDetail).toContainText('02/12/2026');

    const reviewResponse = page.waitForResponse(
      (res) =>
        res.url().includes(`/doctor/consultation/${visitCode}/diagnostic-results/review`) &&
        res.request().method() === 'POST',
    );
    await page.getByRole('button', { name: /Xác nhận đã xem xét/ }).click();
    expect((await reviewResponse).status()).toBe(200);
    await expect(page.getByTestId('diagnostic-review-success')).toBeVisible();

    // Diagnosis (ICD-10) is required before the visit can be completed.
    await page.goto(`/doctor/consultation/${encodeURIComponent(visitCode)}/diagnosis`);
    const icdCombobox = page.getByRole('combobox', { name: 'Chọn bệnh chính (ICD-10)' });
    await expect(icdCombobox).toBeVisible({ timeout: 30_000 });
    await icdCombobox.fill('K29');
    const icdOption = page.getByRole('option', { name: /K29\.5/ }).first();
    await expect(icdOption).toBeVisible({ timeout: 20_000 });
    await icdOption.click();
    await page
      .getByLabel(/Kết luận lâm sàng \(bắt buộc khi xác nhận/)
      .fill('Viêm dạ dày mạn tính, đã loại trừ nguyên nhân cấp tính; tái khám theo hẹn.');
    const diagnosisResponse = page.waitForResponse(
      (res) => res.url().endsWith(`/api/v1/doctor/consultation/${visitCode}/diagnosis`) && res.request().method() === 'POST',
    );
    await page.getByRole('button', { name: /Xác nhận chẩn đoán/ }).click();
    expect((await diagnosisResponse).status()).toBe(200);

    // Complete the visit on day 2 (no prescription issued in this scenario).
    await page.goto(`/doctor/consultation/${encodeURIComponent(visitCode)}/complete`);
    const completeForm = page.locator('[aria-label="Biểu mẫu hoàn tất lượt khám"]');
    await expect(completeForm).toBeVisible({ timeout: 30_000 });
    await page.getByLabel('Xác nhận hoàn tất không kê đơn thuốc ngoại trú').check();
    const completeVisitResponse = page.waitForResponse(
      (res) => res.url().endsWith(`/api/v1/doctor/consultation/${visitCode}/complete`) && res.request().method() === 'POST',
    );
    await page.getByRole('button', { name: /Xác nhận hoàn tất & Khóa bệnh án/ }).click();
    expect((await completeVisitResponse).status()).toBe(200);
    await expect(page.getByText('Hồ sơ bệnh án đã khóa hoàn tất')).toBeVisible();

    // EDGE 3: day 2 completion does not rewrite day-1 records or the day-2 result timestamps.
    const visit = await row<{
      status: string;
      checked_in_day: string;
      last_present_day: string;
      completed_day: string;
    }>(
      `SELECT status,
              to_char(checked_in_at, 'YYYY-MM-DD') AS checked_in_day,
              to_char(last_present_date, 'YYYY-MM-DD') AS last_present_day,
              to_char(completed_at, 'YYYY-MM-DD') AS completed_day
         FROM visits
        WHERE id = $1`,
      [visitId],
    );
    expect(visit.status).toBe('COMPLETED');
    expect(visit.checked_in_day).toBe(DAY_ONE_DATE);
    expect(visit.last_present_day).toBe(DAY_TWO_DATE);
    expect(visit.completed_day).toBe(DAY_TWO_DATE);

    const order = await row<{
      status: string;
      ordered_day: string;
      confirmed_day: string;
    }>(
      `SELECT status,
              to_char(ordered_at, 'YYYY-MM-DD') AS ordered_day,
              to_char(confirmed_at, 'YYYY-MM-DD') AS confirmed_day
         FROM diagnostic_orders
        WHERE id = $1`,
      [orderId],
    );
    expect(order.status).toBe('COMPLETED');
    expect(order.ordered_day).toBe(DAY_ONE_DATE);
    expect(order.confirmed_day).toBe(DAY_TWO_DATE);

    const examQueue = await row<{ status: string; queue_day: string; completed_day: string }>(
      `SELECT status,
              to_char(queue_date, 'YYYY-MM-DD') AS queue_day,
              to_char(completed_at, 'YYYY-MM-DD') AS completed_day
         FROM queue_entries
        WHERE visit_id = $1 AND queue_type = 'EXAMINATION'
        ORDER BY id
        LIMIT 1`,
      [visitId],
    );
    expect(examQueue.status).toBe('COMPLETED');
    expect(examQueue.queue_day).toBe(DAY_ONE_DATE);
    expect(examQueue.completed_day).toBe(DAY_ONE_DATE);
  });

  test('edge: day-1 worklist record stays visible and un-corrupted after day-2 completion', async ({ page }) => {
    await applySession(page, DIAGNOSTIC_ONE_EMAIL);
    await page.goto('/diagnostic/worklist');
    const worklistRow = page.getByTestId(`worklist-row-${orderCode}`);
    await expect(worklistRow).toBeVisible({ timeout: 30_000 });
    await expect(worklistRow).toContainText('Lượt khám nhiều ngày');
    await expect(worklistRow).toContainText('Đã hoàn tất');

    const contextResponse = await api.get(`/api/v1/reception/visits/${visitCode}/resume-context`, {
      headers: bearer(sessions.get(RECEPTION_EMAIL)!),
    });
    expect(contextResponse.status(), await contextResponse.text()).toBe(200);
    const context = (await contextResponse.json()) as ResumeContextResponse;
    expect(context.visitStatus).toBe('COMPLETED');
    expect(context.diagnosticOrders[0]).toMatchObject({
      orderId,
      orderCode,
      orderStatus: 'COMPLETED',
      isPaymentSettled: true,
      isExpiredForReview: false,
    });
    expect(context.checkedInAt?.slice(0, 10)).toBe(DAY_ONE_DATE);
    expect(context.lastPresentDate?.slice(0, 10)).toBe(DAY_TWO_DATE);

    // The two-person rule kept the verifier different from the result author.
    const result = await row<{ entered_by_staff_id: number; verified_by_staff_id: number }>(
      `SELECT entered_by_staff_id, verified_by_staff_id
         FROM diagnostic_result_versions
        WHERE diagnostic_result_id = (
              SELECT id FROM diagnostic_results WHERE diagnostic_order_id = $1
              ORDER BY id LIMIT 1)
        ORDER BY version_no DESC
        LIMIT 1`,
      [orderId],
    );
    expect(Number(result.verified_by_staff_id)).toBeGreaterThan(0);
    expect(result.verified_by_staff_id).not.toBe(result.entered_by_staff_id);
  });

  test('edge: day-2 return ticket belongs to the same visit and original doctor', async () => {
    expect(returnEnrollment, 'return enrollment must have been captured in the happy path').toBeTruthy();

    const ticket = await row<{
      visit_id: number;
      queue_type: string;
      queue_day: string;
      assigned_doctor_id: number;
    }>(
      `SELECT q.visit_id::int AS visit_id,
              q.queue_type,
              to_char(q.queue_date, 'YYYY-MM-DD') AS queue_day,
              v.assigned_doctor_id::int AS assigned_doctor_id
         FROM queue_entries q
         JOIN visits v ON v.id = q.visit_id
        WHERE q.id = $1`,
      [returnEnrollment!.ticket.queueEntryId],
    );

    expect(ticket.visit_id).toBe(visitId);
    expect(ticket.queue_type).toBe('RETURN_CONSULTATION');
    expect(ticket.queue_day).toBe(DAY_TWO_DATE);
    expect(ticket.assigned_doctor_id).toBe(DOCTOR_ID);
    expect(returnEnrollment!.assignedDoctorId).toBe(DOCTOR_ID);
  });

  // ── helpers ─────────────────────────────────────────────────────────────────────────────────

  function bearer(session: LoginResponse) {
    return { Authorization: `Bearer ${session.accessToken}` };
  }

  async function login(email: string): Promise<LoginResponse> {
    const cached = sessions.get(email);
    if (cached) return cached;

    const response = await api.post('/api/v1/auth/login', {
      data: { email, password: DEMO_PASSWORD },
    });
    expect(response.status(), await response.text()).toBe(200);
    const session = (await response.json()) as LoginResponse;
    sessions.set(email, session);
    return session;
  }

  async function applySession(page: Page, email: string): Promise<void> {
    const session = await login(email);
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

  async function scalar<T>(sql: string, params: unknown[]): Promise<T> {
    const result = await pool.query(sql, params);
    expect(result.rowCount, `expected one row for: ${sql}`).toBe(1);
    return Object.values(result.rows[0])[0] as T;
  }

  async function row<T extends Record<string, unknown>>(sql: string, params: unknown[]): Promise<T> {
    const result = await pool.query(sql, params);
    expect(result.rowCount, `expected one row for: ${sql}`).toBe(1);
    return result.rows[0] as T;
  }

  /**
   * Removes the rows this scenario created (visit + its clinical/diagnostic/payment graph) so
   * repeated runs start from the same clean patient/day state. Audit logs are intentionally kept
   * (append-only, no FK to visits) — they are the only remaining trace.
   */
  async function cleanupVisit(targetVisitId: number): Promise<void> {
    if (!targetVisitId) return;
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `UPDATE queue_fairness_states
            SET last_started_queue_entry_id = NULL
          WHERE last_started_queue_entry_id IN (SELECT id FROM queue_entries WHERE visit_id = $1)`,
        [targetVisitId],
      );
      await client.query(
        `UPDATE diagnostic_orders SET queue_entry_id = NULL WHERE visit_id = $1`,
        [targetVisitId],
      );
      await client.query(
        `UPDATE queue_entries SET diagnostic_order_id = NULL, prescription_id = NULL WHERE visit_id = $1`,
        [targetVisitId],
      );
      await client.query(
        `DELETE FROM diagnostic_result_versions
          WHERE diagnostic_result_id IN (
            SELECT id FROM diagnostic_results
             WHERE diagnostic_order_id IN (SELECT id FROM diagnostic_orders WHERE visit_id = $1))`,
        [targetVisitId],
      );
      await client.query(
        `DELETE FROM diagnostic_results
          WHERE diagnostic_order_id IN (SELECT id FROM diagnostic_orders WHERE visit_id = $1)`,
        [targetVisitId],
      );
      await client.query(`DELETE FROM clinical_session_recovery_requests WHERE visit_id = $1`, [targetVisitId]);
      await client.query(`DELETE FROM clinical_addenda WHERE visit_id = $1`, [targetVisitId]);
      await client.query(`DELETE FROM queue_entries WHERE visit_id = $1`, [targetVisitId]);
      await client.query(`DELETE FROM payment_enrollment_intents WHERE visit_id = $1`, [targetVisitId]);
      await client.query(
        `DELETE FROM payment_gateway_events
          WHERE payment_id IN (SELECT id FROM payments WHERE visit_id = $1)`,
        [targetVisitId],
      );
      await client.query(`DELETE FROM payment_allocations WHERE visit_id = $1`, [targetVisitId]);
      await client.query(`DELETE FROM payments WHERE visit_id = $1`, [targetVisitId]);
      await client.query(`DELETE FROM visit_charges WHERE visit_id = $1`, [targetVisitId]);
      // Return schedules reference diagnostic_order_id — remove them before the orders.
      await client.query(`DELETE FROM visit_return_schedules WHERE visit_id = $1`, [targetVisitId]);
      await client.query(`DELETE FROM diagnostic_orders WHERE visit_id = $1`, [targetVisitId]);
      await client.query(
        `DELETE FROM medical_record_revisions
          WHERE medical_record_id IN (SELECT id FROM medical_records WHERE visit_id = $1)`,
        [targetVisitId],
      );
      await client.query(`DELETE FROM medical_records WHERE visit_id = $1`, [targetVisitId]);
      await client.query(`DELETE FROM visit_diagnoses WHERE visit_id = $1`, [targetVisitId]);
      await client.query(`DELETE FROM notifications WHERE visit_id = $1`, [targetVisitId]);
      await client.query(`DELETE FROM prescriptions WHERE visit_id = $1`, [targetVisitId]);
      await client.query(`DELETE FROM visits WHERE id = $1`, [targetVisitId]);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      console.warn('DEMO-05 cleanup skipped:', error instanceof Error ? error.message : error);
    } finally {
      client.release();
    }
  }
});

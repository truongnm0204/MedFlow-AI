import {
  expect,
  request as playwrightRequest,
  test,
  type APIRequestContext,
  type Page,
} from '@playwright/test';
import type { Pool } from 'pg';

import { resetDemoClock, setDemoClock } from '../fixtures/clock';
import { closeE2EPool, createE2EPool, markFeePaid } from '../fixtures/db';

/**
 * DEMO-04 — the central outpatient loop:
 * checked in -> doctor examines -> orders >=2 CLS (lab + imaging) -> diagnostic staff performs ->
 * a second staff member verifies -> results published -> patient returns to the SAME doctor ->
 * doctor reviews results and completes the visit.
 *
 * Setup: a walk-in visit for PAT-0001 is created through the reception API (the real reception
 * endpoint), the doctor/room are assigned through the real routing endpoints, and the exam fee is
 * settled with the shared `markFeePaid` DB helper (the payment UI is covered elsewhere).
 * Everything from the doctor's queue onward is driven through the UI.
 *
 * Selector note: these screens have partial testids. Order rows, detail panels, forms and banners
 * use the testids documented in SURVEY §4; buttons/fields use verified role/label selectors.
 */

const API_URL = (process.env.E2E_API_URL ?? 'http://localhost:5168').replace(/\/+$/, '');
const DEMO_PASSWORD = 'Demo@12345';
const PATIENT_CODE = 'PAT-0001';
const PATIENT_NAME = 'Nguyễn Văn An';
const DOCTOR_ID = 1;
const DOCTOR_NAME = 'BS Nguyễn Minh Đức';
const EXAM_ROOM_ID = 1;
const EXAM_SERVICE_POINT_ID = '1';
const REASON_PREFIX = 'E2E DEMO-04:';
const LAB_SERVICE = { id: 5, code: 'DIA-CBC', name: 'Công thức máu' };
const IMAGING_SERVICE = { id: 6, code: 'DIA-US', name: 'Siêu âm bụng' };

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

interface SeedState {
  pool: Pool;
  reception: AuthSession;
  doctor: AuthSession;
  staff1: AuthSession;
  staff2: AuthSession;
  visitId: number;
  visitCode: string;
  orderCodes: string[];
  serviceCodeByOrder: Record<string, string>;
  resultTextByOrder: Record<string, string>;
}

// Serial: every step mutates the same visit (and the demo clock), and each test continues exactly
// where the previous one stopped.
test.describe.configure({ mode: 'serial' });

let state: SeedState;
let clockMovedBySpec = false;

test.describe('DEMO-04 — exam -> multi-CLS -> return to the same doctor', () => {
  test.beforeAll(async () => {
    state = {
      pool: createE2EPool(),
      reception: undefined as unknown as AuthSession,
      doctor: undefined as unknown as AuthSession,
      staff1: undefined as unknown as AuthSession,
      staff2: undefined as unknown as AuthSession,
      visitId: 0,
      visitCode: '',
      orderCodes: [],
      serviceCodeByOrder: {},
      resultTextByOrder: {},
    };

    // Room-scoped CLS (migration 055/056): the seeded demo staff are assigned to selected
    // service points, while this spec drives one staff account through lab + imaging orders.
    // Assign both E2E CLS accounts to every active DIAGNOSTIC point for this lane.
    await state.pool.query(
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

    // Remove leftovers from an aborted previous run of THIS spec before the walk-in duplicate
    // guard can see them.
    const leftovers = await state.pool.query<{ id: string }>(
      `SELECT v.id
         FROM visits v
         JOIN patients p ON p.id = v.patient_id
        WHERE p.patient_code = $1
          AND v.reason_for_visit LIKE $2`,
      [PATIENT_CODE, `${REASON_PREFIX}%`],
    );
    for (const row of leftovers.rows) {
      await deleteVisitGraph(state.pool, Number(row.id));
    }

    // Walk-in registration is refused outside reception working hours
    // (07:30-11:30 / 13:30-16:30), so pin the demo clock inside the morning window.
    await setDemoClock('2026-12-01T08:30');
    clockMovedBySpec = true;

    const ctx = await newApiContext();
    try {
      state.reception = await loginViaApi(ctx, 'reception01@medflow.test');
      state.doctor = await loginViaApi(ctx, 'doctor01@medflow.test');
      state.staff1 = await loginViaApi(ctx, 'diagnostic_staff01@medflow.test');
      state.staff2 = await loginViaApi(ctx, 'diagnostic_staff02@medflow.test');

      const walkIn = await apiOk<{ visitId: number; visitCode: string }>(
        ctx,
        'POST',
        '/api/v1/reception/visits/walk-in',
        state.reception.accessToken,
        {
          patientCode: PATIENT_CODE,
          departmentId: '2',
          serviceId: '1', // EX-GI-01 (examination service of department 2)
          reasonForVisit: `${REASON_PREFIX} đau thượng vị tái diễn, đầy hơi sau ăn`,
          symptoms: ['Đau thượng vị'],
          priority: 'NORMAL',
          clinicalPriority: 'NORMAL',
          priorityVerificationConfirmed: false,
          paymentMethod: 'CASHIER',
          isIdentityVerified: true,
        },
      );

      state.visitId = walkIn.visitId;
      state.visitCode = walkIn.visitCode;

      await apiOk(
        ctx,
        'PUT',
        `/api/v1/reception/visits/${state.visitCode}/doctor`,
        state.reception.accessToken,
        { doctorId: DOCTOR_ID },
      );
      await apiOk(
        ctx,
        'PUT',
        `/api/v1/reception/visits/${state.visitCode}/examination-room`,
        state.reception.accessToken,
        { examinationRoomId: EXAM_ROOM_ID },
      );

      // Examination fee (and nothing else yet) — the real payment ledger shape.
      await markFeePaid(state.pool, { visitCode: state.visitCode });
    } finally {
      await ctx.dispose();
    }
  });

  test.afterAll(async () => {
    if (state?.pool) {
      if (state.visitId > 0) {
        try {
          await deleteVisitGraph(state.pool, state.visitId);
        } catch (error) {
          console.warn(
            `DEMO-04 cleanup could not delete visit ${state.visitCode}: ${
              error instanceof Error ? error.message : String(error)
            }`,
          );
        }
      }
      await closeE2EPool(state.pool);
    }
    if (clockMovedBySpec) {
      await resetDemoClock();
    }
  });

  test('doctor calls the patient, records the exam, orders lab + imaging, and completion is blocked while CLS is pending', async ({
    page,
  }) => {
    await useSession(page, state.doctor, '/doctor/assigned-queue');

    // 1. The patient is in the assigned doctor's queue after check-in/routing.
    const queueTable = page.getByRole('table', { name: /Hàng đợi RM-001/ });
    const queueRow = queueTable.getByRole('row', { name: new RegExp(state.visitCode) });
    await expect(queueRow).toContainText(PATIENT_NAME);
    await expect(queueRow).toContainText('Đủ điều kiện gọi');

    await page
      .getByRole('button', { name: `Gọi bệnh nhân tiếp theo tại RM-001` })
      .click();
    const callBanner = page.getByRole('status').filter({ hasText: 'Đã gọi bệnh nhân' });
    await expect(callBanner).toContainText(state.visitCode);
    await expect(callBanner).toContainText(PATIENT_NAME);
    await callBanner.getByRole('button', { name: 'Mở bàn khám lâm sàng' }).click();

    // 2. Open the clinical session (CALLED -> IN_PROGRESS).
    await expect(page).toHaveURL(new RegExp(`/doctor/consultation/${state.visitCode}$`));
    await expect(page.getByText('Đã gọi vào phòng').first()).toBeVisible();
    await page.getByRole('button', { name: 'Bắt đầu khám lâm sàng' }).click();
    await expect(page.getByText('Đang khám lâm sàng').first()).toBeVisible();

    // 3. Record the clinical examination (UC33) including vital signs required before CLS.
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
    await expect(
      page.getByText('Đã ghi nhận sinh hiệu và khám lâm sàng', { exact: false }).first(),
    ).toBeVisible();

    // 4. Order one laboratory and one imaging service (UC34) and hand the visit off to CLS.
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

    // Both orders are visible with the ORDERED status; the visit moved to AWAITING_RESULTS.
    for (const orderCode of state.orderCodes) {
      await expect(page.getByText(orderCode, { exact: true }).first()).toBeVisible();
    }
    await expect(page.getByText('Đã chỉ định', { exact: true })).toHaveCount(2);
    await expect(page.getByText('Chờ kết quả CLS').first()).toBeVisible();

    // EDGE 1 — the visit cannot be completed while mandatory CLS results are still pending.
    // The UI refuses to open/submit UC38 and names the blocking CLS count...
    await expect(page.getByText('Chưa đủ điều kiện hoàn tất').first()).toBeVisible();
    await expect(page.getByText('Tạm khóa hoàn tất')).toBeVisible();
    await expect(
      page.getByText('Còn 2 chỉ định bắt buộc chờ kết quả CLS'),
    ).toBeVisible();

    // ...and the backend enforces it even when the UI is bypassed.
    const blocked = await page.request.post(
      `${API_URL}/api/v1/doctor/consultation/${state.visitCode}/complete`,
      {
        headers: { Authorization: `Bearer ${state.doctor.accessToken}` },
        data: { confirmNoPrescription: true },
      },
    );
    expect(blocked.status()).toBe(409);
    const blockedProblem = (await blocked.json()) as { detail?: string; title?: string };
    expect(blockedProblem.detail ?? blockedProblem.title ?? '').toMatch(
      /chờ kết quả cận lâm sàng|Chưa thể hoàn tất lượt khám/i,
    );

    // Diagnostic fees are created with the orders; settle them so CLS may proceed.
    await markFeePaid(state.pool, { visitCode: state.visitCode });
  });

  test('diagnostic staff performs both orders and enters PENDING_VERIFY results', async ({ page }) => {
    await useSession(page, state.staff1, '/diagnostic');

    // Process each CLS order end-to-end. The single-active-serving-queue guard allows only one
    // READY diagnostic ticket per patient, so the clinic (and this spec) serves them one at a time.
    for (const orderCode of state.orderCodes) {
      // UC39 — review & confirm the order into the diagnostic queue.
      await page.goto('/diagnostic/orders/review');
      await page.getByTestId(`review-order-row-${orderCode}`).click();
      await expect(page.getByTestId('diagnostic-review-detail-panel')).toContainText(orderCode);
      const confirmForm = page.getByTestId('confirm-order-form');
      await expect(confirmForm).toBeVisible();
      await confirmForm.getByRole('button', { name: 'Xác nhận chỉ định & Xếp hàng đợi' }).click();
      await expect(page.getByTestId('confirm-order-success-banner')).toContainText(orderCode);

      // UC40 — receive the patient at the service point (WAITING -> READY).
      await page.goto('/diagnostic/orders/receive');
      await page.getByTestId(`receive-order-row-${orderCode}`).click();
      await expect(page.getByTestId('diagnostic-receive-detail-panel')).toContainText(orderCode);
      const receiveForm = page.getByTestId('receive-patient-form');
      await expect(receiveForm).toBeVisible();
      await receiveForm
        .getByRole('button', { name: /Tiếp nhận bệnh nhân & Chuyển vào hàng đợi/ })
        .click();
      await expect(page.getByTestId('receive-patient-success-banner')).toContainText(orderCode);

      // UC42 — start and complete the technical execution.
      await page.goto('/diagnostic/orders/execution');
      await page.getByTestId(`execution-order-row-${orderCode}`).click();
      await expect(page.getByTestId('diagnostic-execution-detail-panel')).toContainText(orderCode);
      await page.getByTestId('execution-start-button').click();
      await expect(page.getByTestId('execution-action-summary')).toContainText('Đang thực hiện');
      await page.getByTestId('execution-complete-button').click();
      await expect(page.getByTestId('execution-action-summary')).toContainText(/Hoàn tất/);

      // UC43 — enter the result only as PENDING_VERIFY; the second staff member must verify it.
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
      // #919: PENDING_VERIFY is labelled "Chờ duyệt kết quả" in the diagnostic worklist.
      await expect(page.getByTestId(`result-entry-order-row-${orderCode}`)).toContainText(
        'Chờ duyệt kết quả',
      );
    }
  });

  test('EDGE 2 — a PENDING_VERIFY result is not final and still blocks completion', async ({
    page,
  }) => {
    // Backend truth: both orders have a result version, but none is finalized/verified.
    const workspace = await apiOk<{
      clinicalContext: {
        diagnosticOrders: Array<{
          orderCode: string;
          resultStatus: string;
          isResultFinalized: boolean;
        }>;
      };
    }>(
      page.request,
      'GET',
      `/api/v1/doctor/consultation/${state.visitCode}`,
      state.doctor.accessToken,
    );

    const byCode = new Map(
      workspace.clinicalContext.diagnosticOrders.map((order) => [order.orderCode, order]),
    );
    for (const orderCode of state.orderCodes) {
      const order = byCode.get(orderCode);
      expect(order?.resultStatus).toBe('PENDING_VERIFY');
      expect(order?.isResultFinalized).toBe(false);
    }

    // UI truth: UC38 stays locked and names the performed-but-unsigned results.
    await useSession(page, state.doctor, `/doctor/consultation/${state.visitCode}`);
    // #919: the doctor's order cards label the unverified results "Chờ duyệt kết quả",
    // not the final "Đã có kết quả".
    await expect(page.getByText('Chờ duyệt kết quả', { exact: true })).toHaveCount(2);
    await expect(page.getByText('Chưa đủ điều kiện hoàn tất').first()).toBeVisible();
    await expect(page.getByText('Tạm khóa hoàn tất')).toBeVisible();
    await expect(
      page.getByText(
        'Đã lấy mẫu / thực hiện 2 chỉ định nhưng chưa ký trả kết quả',
      ),
    ).toBeVisible();

    const blocked = await page.request.post(
      `${API_URL}/api/v1/doctor/consultation/${state.visitCode}/complete`,
      {
        headers: { Authorization: `Bearer ${state.doctor.accessToken}` },
        data: { confirmNoPrescription: true },
      },
    );
    expect(blocked.status()).toBe(409);
  });

  test('second diagnostic staff verifies both results (two-person rule)', async ({ page }) => {
    await useSession(page, state.staff2, '/diagnostic');

    await page.goto('/diagnostic/results');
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

    // Backend truth: results are now final/verified.
    const workspace = await apiOk<{
      clinicalContext: {
        diagnosticOrders: Array<{
          orderCode: string;
          resultStatus: string;
          isResultFinalized: boolean;
        }>;
      };
    }>(
      page.request,
      'GET',
      `/api/v1/doctor/consultation/${state.visitCode}`,
      state.doctor.accessToken,
    );
    for (const order of workspace.clinicalContext.diagnosticOrders) {
      if (!state.orderCodes.includes(order.orderCode)) continue;
      expect(order.resultStatus).toBe('VERIFIED');
      expect(order.isResultFinalized).toBe(true);
    }

    const finalized = await state.pool.query<{ status: string }>(
      `SELECT dr.status
         FROM diagnostic_results dr
         JOIN diagnostic_orders o ON o.id = dr.diagnostic_order_id
        WHERE o.visit_id = $1`,
      [state.visitId],
    );
    expect(finalized.rowCount).toBe(2);
    for (const row of finalized.rows) {
      expect(['VERIFIED', 'FINALIZED']).toContain(row.status);
    }
  });

  test('patient returns to the SAME doctor, reviews results, and the doctor completes the visit', async ({
    page,
    browser,
  }) => {
    //----- Reception coordinates the return (RETURN_CONSULTATION) -----
    await useSession(page, state.reception, '/reception/queue');
    await page.getByRole('button', { name: 'Điều phối khám kết luận' }).click();

    const returnDialog = page.getByRole('dialog');
    await expect(returnDialog).toBeVisible();
    await returnDialog.getByLabel('Mã lượt khám').fill(state.visitCode);
    await returnDialog.getByRole('button', { name: 'Tra cứu' }).click();

    await expect(returnDialog.getByText(state.visitCode, { exact: true }).first()).toBeVisible();
    await expect(returnDialog.getByText('Sẵn sàng khám kết luận')).toBeVisible();
    await expect(returnDialog.getByText('Bác sĩ gốc')).toBeVisible();

    // EDGE 3 — the returning patient is routed to the original doctor, not the general queue head.
    const originalDoctorRadio = returnDialog.getByRole('radio', {
      name: new RegExp(DOCTOR_NAME),
    });
    await expect(originalDoctorRadio).toHaveCount(1);
    await originalDoctorRadio.check();

    await returnDialog.getByRole('checkbox').check(); // "Xác nhận bệnh nhân có mặt tại quầy"

    const enrollResponse = page.waitForResponse(
      (res) =>
        res.url().includes(`/reception/visits/${state.visitCode}/return-enrollment`) &&
        res.request().method() === 'POST' &&
        res.ok(),
    );
    await returnDialog.getByRole('button', { name: 'Cấp số & điều phối' }).click();
    const enrollment = (await (await enrollResponse).json()) as {
      visitCode: string;
      visitStatus: string;
      assignedDoctorId: number;
      assignedDoctorName: string;
      doctorWasReassigned: boolean;
      ticket: {
        queueType: string;
        status: string;
        servicePointId: number;
        queueNumber: number;
      };
    };

    expect(enrollment.visitCode).toBe(state.visitCode);
    expect(enrollment.visitStatus).toBe('RETURN_CONSULTATION');
    expect(enrollment.assignedDoctorId).toBe(DOCTOR_ID);
    expect(enrollment.assignedDoctorName).toContain(DOCTOR_NAME);
    expect(enrollment.doctorWasReassigned).toBe(false);
    expect(enrollment.ticket.queueType).toBe('RETURN_CONSULTATION');
    expect(enrollment.ticket.servicePointId).toBe(Number(EXAM_SERVICE_POINT_ID));
    expect(enrollment.ticket.status).toBe('READY');

    await expect(page.getByText(/Đã cấp số khám kết luận/).first()).toBeVisible();

    //----- The same doctor calls the returning patient back -----
    const doctorContext = await browser.newContext();
    try {
      const doctorPage = await doctorContext.newPage();
      await useSession(doctorPage, state.doctor, '/doctor/assigned-queue');

      const queueTable = doctorPage.getByRole('table', { name: /Hàng đợi RM-001/ });
      const returnRow = queueTable.getByRole('row', { name: new RegExp(state.visitCode) });
      await expect(returnRow).toContainText(PATIENT_NAME);
      await expect(returnRow).toContainText('Đọc KQ CLS');

      await doctorPage
        .getByRole('button', { name: 'Gọi bệnh nhân tiếp theo tại RM-001' })
        .click();
      const callBanner = doctorPage
        .getByRole('status')
        .filter({ hasText: 'Đã gọi bệnh nhân' });
      await expect(callBanner).toContainText('Đọc KQ CLS');
      await expect(callBanner).toContainText(state.visitCode);
      await callBanner.getByRole('button', { name: 'Mở bàn khám lâm sàng' }).click();

      // Same visit, same doctor.
      await expect(doctorPage).toHaveURL(
        new RegExp(`/doctor/consultation/${state.visitCode}$`),
      );
      await expect(doctorPage.getByText(state.visitCode).first()).toBeVisible();
      // The workspace header renders the doctor's composed display name (e.g. "BS.CKI Nguyễn Minh
      // Đức"); match the core name so the honorific/degree prefix does not matter.
      await expect(doctorPage.getByText(/Nguyễn Minh Đức/).first()).toBeVisible();
      await doctorPage.getByRole('button', { name: 'Bắt đầu khám lâm sàng' }).click();
      await expect(doctorPage.getByText('Đang khám lâm sàng').first()).toBeVisible();

      // #919: once verified, the order status is final ("Đã có kết quả"), not the pending label.
      await expect(doctorPage.getByText('Đã có kết quả', { exact: true })).toHaveCount(2);

      // Published results are visible in the doctor's workspace.
      await expect(doctorPage.getByText('Đọc KQ CLS').first()).toBeVisible();
      await expect(
        doctorPage.getByText('Kết quả cận lâm sàng đã trả').first(),
      ).toBeVisible();
      for (const orderCode of state.orderCodes) {
        await expect(
          doctorPage.getByText(state.resultTextByOrder[orderCode], { exact: true }),
        ).toBeVisible();
      }

      //----- Diagnosis (UC36) + completion (UC38) -----
      await doctorPage.goto(`/doctor/consultation/${state.visitCode}/diagnosis`);
      // Stable HTML ids owned by the diagnosis page (the ICD-10 combobox has no accessible label
      // that distinguishes it from the secondary-diagnosis combobox).
      const primarySearch = doctorPage.locator('#diagnosis-primary-search');
      await primarySearch.fill('K29.5');
      await doctorPage
        .getByRole('option', { name: /K29\.5/ })
        .first()
        .click();
      await expect(doctorPage.getByTestId('primary-diagnosis')).toContainText('K29.5');
      await doctorPage
        .locator('#diagnosis-clinical-conclusion')
        .fill('Viêm dạ dày mạn tính, đã loại trừ biến chứng qua nội soi và xét nghiệm máu.');
      await doctorPage.getByRole('button', { name: 'Xác nhận chẩn đoán & kết luận' }).click();
      await expect(
        doctorPage.getByText(/Đã xác nhận chẩn đoán chính K29\.5/).first(),
      ).toBeVisible();

      await doctorPage.goto(`/doctor/consultation/${state.visitCode}/complete`);
      const completeForm = doctorPage.getByRole('form', { name: 'Biểu mẫu hoàn tất lượt khám' });
      await expect(completeForm).toBeVisible();
      // Stable HTML id on the UC38 conclusion textarea; the field also has an aria-label, but the
      // id keeps this locator independent from the nearby "Hướng dẫn..." textareas.
      await doctorPage
        .locator('#uc38-clinical-conclusion')
        .fill('Viêm dạ dày mạn tính; kết quả CLS không ghi nhận biến chứng.');
      await doctorPage
        .getByRole('checkbox', {
          name: /Xác nhận hoàn tất không kê đơn thuốc ngoại trú/,
        })
        .check();

      const completeResponse = doctorPage.waitForResponse(
        (res) =>
          res.url().includes(`/doctor/consultation/${state.visitCode}/complete`) &&
          res.request().method() === 'POST' &&
          res.ok(),
      );
      await completeForm
        .getByRole('button', { name: 'Xác nhận hoàn tất & Khóa bệnh án' })
        .click();
      await completeResponse;
      await expect(
        doctorPage.getByText('Hồ sơ bệnh án đã khóa hoàn tất').first(),
      ).toBeVisible();

      // Database truth: the same visit/doctor, a finalized record, verified results.
      const visit = await state.pool.query<{
        status: string;
        assigned_doctor_id: string;
        record_status: string | null;
      }>(
        `SELECT v.status, v.assigned_doctor_id, m.status AS record_status
           FROM visits v
           LEFT JOIN medical_records m ON m.visit_id = v.id
          WHERE v.id = $1`,
        [state.visitId],
      );
      expect(visit.rows[0]?.status).toBe('COMPLETED');
      expect(Number(visit.rows[0]?.assigned_doctor_id)).toBe(DOCTOR_ID);
      expect(visit.rows[0]?.record_status).toBe('FINALIZED');

      const verifiedResults = await state.pool.query<{ status: string }>(
        `SELECT dr.status
           FROM diagnostic_results dr
           JOIN diagnostic_orders o ON o.id = dr.diagnostic_order_id
          WHERE o.visit_id = $1
            AND o.order_code = ANY($2::text[])`,
        [state.visitId, state.orderCodes],
      );
      expect(verifiedResults.rowCount).toBe(2);
      for (const row of verifiedResults.rows) {
        expect(['VERIFIED', 'FINALIZED']).toContain(row.status);
      }
    } finally {
      await doctorContext.close();
    }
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

/**
 * Seeds the exact localStorage shape the Zustand auth store and axios interceptor read.
 * Tokens are obtained ONCE per role in beforeAll (the login policy is 10/min/IP).
 */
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
 * Deletes only the visit graph created by this spec (walk-in visit), in FK order.
 * Payments, results, queue tickets and the medical record are all test-owned.
 * Audit logs are intentionally retained (no FK to visits; they are append-only evidence).
 */
async function deleteVisitGraph(pool: Pool, visitId: number): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const statements: Array<[string, unknown[]]> = [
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
            SELECT o.id FROM diagnostic_orders o WHERE o.visit_id = $1)`,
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
      ['DELETE FROM payments WHERE visit_id = $1', [visitId]], // allocations cascade
      ['DELETE FROM visit_charges WHERE visit_id = $1', [visitId]],
      [
        `DELETE FROM prescription_items
          WHERE prescription_id IN (SELECT rx.id FROM prescriptions rx WHERE rx.visit_id = $1)`,
        [visitId],
      ],
      ['DELETE FROM prescriptions WHERE visit_id = $1', [visitId]],
      [
        'UPDATE queue_entries SET diagnostic_order_id = NULL, prescription_id = NULL WHERE visit_id = $1',
        [visitId],
      ],
      ['UPDATE diagnostic_orders SET queue_entry_id = NULL WHERE visit_id = $1', [visitId]],
      ['DELETE FROM diagnostic_orders WHERE visit_id = $1', [visitId]],
      [
        `DELETE FROM medical_record_revisions
          WHERE medical_record_id IN (SELECT m.id FROM medical_records m WHERE m.visit_id = $1)`,
        [visitId],
      ],
      ['DELETE FROM visit_diagnoses WHERE visit_id = $1', [visitId]],
      ['DELETE FROM medical_records WHERE visit_id = $1', [visitId]],
      ['DELETE FROM notifications WHERE visit_id = $1', [visitId]],
      ['DELETE FROM visit_return_schedules WHERE visit_id = $1', [visitId]],
      ['DELETE FROM clinical_addenda WHERE visit_id = $1', [visitId]],
      ['DELETE FROM clinical_session_recovery_requests WHERE visit_id = $1', [visitId]],
      [
        `UPDATE queue_fairness_states SET last_started_queue_entry_id = NULL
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

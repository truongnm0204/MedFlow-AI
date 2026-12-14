import {
  expect,
  request as playwrightRequest,
  test,
  type APIRequestContext,
  type Page,
} from "@playwright/test";
import type { Pool } from "pg";

import { resetDemoClock, setDemoClock } from "../fixtures/clock";
import { closeE2EPool, createE2EPool } from "../fixtures/db";

/**
 * E2E verification for GitHub Issues #1043 & #1044:
 * - #1043: Doctor on /doctor/workbench cannot order CLS until vital signs are recorded
 *          (UI stepper/button locked + backend 409 [VITAL_SIGNS_REQUIRED]); recording vitals unlocks CLS ordering.
 * - #1044: Doctor creates CLS order with transitionToAwaitingResults=false -> Reception cash settlement
 *          returns SKIPPED_NOT_ELIGIBLE / CLINICAL_HANDOFF_REQUIRED and diagnostic staff queue does NOT see patient ->
 *          Doctor clicks "Bàn giao đi làm CLS" (POST .../handoff-to-diagnostic) -> diagnostic_staff01 immediately sees
 *          patient's CLS ticket in /diagnostic/queue.
 */

const API_URL = (process.env.E2E_API_URL ?? "http://localhost:5168").replace(
  /\/+$/,
  "",
);
const DEMO_PASSWORD = "Demo@12345";
const PATIENT_CODE = "PAT-0001";
const PATIENT_NAME = "Nguyễn Văn An";
const DOCTOR_ID = 1;
const EXAM_ROOM_ID = 1;
const REASON_PREFIX = "E2E DOC-1043-1044:";
const LAB_SERVICE = { id: 5, code: "DIA-CBC", name: "Công thức máu" };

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
  visitId: number;
  visitCode: string;
  orderCode: string;
  clsChargeId: number;
}

test.describe.configure({ mode: "serial" });

let state: SeedState;
let clockMovedBySpec = false;

test.describe("Issues #1043 & #1044 — vitals gate + CLS handoff auto-enrollment", () => {
  test.beforeAll(async () => {
    state = {
      pool: createE2EPool(),
      reception: undefined as unknown as AuthSession,
      doctor: undefined as unknown as AuthSession,
      staff1: undefined as unknown as AuthSession,
      visitId: 0,
      visitCode: "",
      orderCode: "",
      clsChargeId: 0,
    };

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
        WHERE lower(btrim(u.email)) IN ('diagnostic_staff01@medflow.test')
          AND NOT EXISTS (
            SELECT 1 FROM diagnostic_staff_assignments a
             WHERE a.staff_id = s.id
               AND a.service_point_id = sp.id
               AND a.is_active)`,
    );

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

    await setDemoClock("2026-12-01T08:30");
    clockMovedBySpec = true;

    const ctx = await newApiContext();
    try {
      state.reception = await loginViaApi(ctx, "reception01@medflow.test");
      state.doctor = await loginViaApi(ctx, "doctor01@medflow.test");
      state.staff1 = await loginViaApi(ctx, "diagnostic_staff01@medflow.test");

      const walkIn = await apiOk<{ visitId: number; visitCode: string }>(
        ctx,
        "POST",
        "/api/v1/reception/visits/walk-in",
        state.reception.accessToken,
        {
          patientCode: PATIENT_CODE,
          departmentId: "2",
          serviceId: "1",
          reasonForVisit: `${REASON_PREFIX} kiểm thử sinh hiệu và bàn giao CLS`,
          symptoms: ["Đau đầu"],
          priority: "NORMAL",
          clinicalPriority: "NORMAL",
          priorityVerificationConfirmed: false,
          paymentMethod: "CASHIER",
          isIdentityVerified: true,
        },
      );

      state.visitId = walkIn.visitId;
      state.visitCode = walkIn.visitCode;

      // Settle examination fee via real reception cash endpoint before room assignment so queue entry stays READY/WAITING.
      const examCharges = await apiOk<{
        charges: Array<{ chargeId: number; status: string }>;
      }>(
        ctx,
        "GET",
        `/api/v1/reception/visits/${state.visitCode}/charges`,
        state.reception.accessToken,
      );
      const unpaidExamChargeIds = examCharges.charges
        .filter((c) => c.status !== "PAID")
        .map((c) => c.chargeId);
      if (unpaidExamChargeIds.length > 0) {
        await apiOk(
          ctx,
          "POST",
          `/api/v1/reception/visits/${state.visitCode}/payments/cash`,
          state.reception.accessToken,
          {
            visitChargeIds: unpaidExamChargeIds,
            idempotencyKey: `e2e-exam-${state.visitCode}`,
          },
        );
      }

      await apiOk(
        ctx,
        "PUT",
        `/api/v1/reception/visits/${state.visitCode}/doctor`,
        state.reception.accessToken,
        { doctorId: DOCTOR_ID },
      );
      await apiOk(
        ctx,
        "PUT",
        `/api/v1/reception/visits/${state.visitCode}/examination-room`,
        state.reception.accessToken,
        { examinationRoomId: EXAM_ROOM_ID },
      );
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
            `DOCTOR-1043-1044 cleanup could not delete visit ${state.visitCode}: ${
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

  test("#1043 — blocks CLS ordering before vital signs and unlocks after saving vitals on /doctor/workbench", async ({
    page,
  }) => {
    await useSession(
      page,
      state.doctor,
      `/doctor/workbench?visit=${state.visitCode}`,
    );

    // Wait until the workspace finishes loading before inspecting state.
    await expect(page.getByTestId("workbench-step-exam")).toBeVisible();
    const startExamBtn = page.getByRole("button", { name: "Bắt đầu khám" });
    if (!(await startExamBtn.isVisible())) {
      await page
        .getByRole("button", {
          name: new RegExp(`Gọi bệnh nhân ${PATIENT_NAME}`),
        })
        .first()
        .click();
      const callResp = page.waitForResponse(
        (res) =>
          res.url().includes("/call") &&
          res.request().method() === "POST" &&
          res.ok(),
      );
      await page.getByRole("button", { name: "Xác nhận gọi" }).click();
      await callResp;
    }

    // Start consultation (CALLED -> IN_PROGRESS).
    await expect(startExamBtn).toBeEnabled();
    await startExamBtn.click();
    await expect(page.getByText("Đang khám lâm sàng").first()).toBeVisible();

    // Before vitals: step 2 ("Chỉ định CLS") AND primary footer "Chỉ định cận lâm sàng" are disabled.
    const diagnosticStepBtn = page.getByTestId("workbench-step-diagnostic");
    const primaryNextDiagnosticBtn = page.getByRole("button", {
      name: "Chỉ định cận lâm sàng",
    });
    await expect(diagnosticStepBtn).toBeDisabled();
    await expect(primaryNextDiagnosticBtn).toBeDisabled();

    // Direct navigation to step=diagnostic is also clamped back and remains gated by missing vitals.
    await page.goto(
      `/doctor/workbench?visit=${state.visitCode}&step=diagnostic`,
    );
    await expect(diagnosticStepBtn).toBeDisabled();
    await expect(primaryNextDiagnosticBtn).toBeDisabled();
    await expect(diagnosticStepBtn).toHaveAttribute(
      "title",
      /Vui lòng ghi nhận số liệu sinh hiệu cho bệnh nhân trước khi chỉ định cận lâm sàng\./,
    );

    // Backend enforces 409 [VITAL_SIGNS_REQUIRED] if API is called directly.
    const blocked = await page.request.post(
      `${API_URL}/api/v1/doctor/consultation/${state.visitCode}/diagnostic-orders`,
      {
        headers: { Authorization: `Bearer ${state.doctor.accessToken}` },
        data: {
          serviceId: LAB_SERVICE.id,
          instruction: "Bypass UI without vitals",
        },
      },
    );
    expect(blocked.status()).toBe(409);
    const blockedBody = (await blocked.json()) as {
      detail?: string;
      title?: string;
    };
    expect(blockedBody.detail ?? blockedBody.title ?? "").toContain(
      "VITAL_SIGNS_REQUIRED",
    );

    // Return to step 1 (Khám) and record vital signs + clinical findings.
    await page.getByTestId("workbench-step-exam").click();
    await page
      .getByRole("button", { name: /Ghi nhận \/ Cập nhật khám lâm sàng/ })
      .click();
    await page.getByLabel("Huyết áp tâm thu (mmHg)").fill("120");
    await page.getByLabel("Huyết áp tâm trương (mmHg)").fill("80");
    await page.getByLabel("Mạch (lần/phút)").fill("76");
    await page.getByLabel("Nhiệt độ (°C)").fill("36.7");
    await page
      .getByLabel("Lý do đến khám / Triệu chứng chính")
      .fill("Đau đầu nhẹ, sinh hiệu ổn định");

    const saveExamResp = page.waitForResponse(
      (res) =>
        res
          .url()
          .includes(
            `/doctor/consultation/${state.visitCode}/clinical-examination`,
          ) &&
        res.request().method() === "POST" &&
        res.ok(),
    );
    await page.getByRole("button", { name: /Lưu khám lâm sàng/ }).click();
    await saveExamResp;

    // After saving vitals, the primary "Chỉ định cận lâm sàng" CTA unlocks -> clicking enters Step 2.
    await expect(primaryNextDiagnosticBtn).toBeEnabled();
    await primaryNextDiagnosticBtn.click();
    await expect(
      page.locator("button[aria-expanded]", {
        hasText: "Chỉ định cận lâm sàng",
      }),
    ).toBeEnabled();
  });

  test('#1044 — keeps patient out while IN_PROGRESS, shows handoff banner, and auto-enrolls into diagnostic queue on "Bàn giao đi làm CLS"', async ({
    page,
  }) => {
    await useSession(
      page,
      state.doctor,
      `/doctor/workbench?visit=${state.visitCode}`,
    );

    // Advance from Step 1 (vitals already saved in Test 1) to Step 2 via primary CTA if needed.
    const openOrderPanelBtn = page.locator("button[aria-expanded]", {
      hasText: "Chỉ định cận lâm sàng",
    });
    if (!(await openOrderPanelBtn.isVisible())) {
      await page.getByRole("button", { name: "Chỉ định cận lâm sàng" }).click();
    }

    // Order LAB_SERVICE without checking "Chuyển ca khám sang trạng thái Chờ kết quả CLS".
    await openOrderPanelBtn.click();
    const orderForm = page.getByRole("form", {
      name: "Biểu mẫu chỉ định cận lâm sàng",
    });
    await expect(orderForm).toBeVisible();
    await orderForm
      .getByRole("button", { name: `Chọn dịch vụ ${LAB_SERVICE.name}` })
      .click();

    const handoffCheckbox = orderForm.getByRole("checkbox", {
      name: "Chuyển ca khám sang trạng thái Chờ kết quả CLS",
    });
    await expect(handoffCheckbox).not.toBeChecked();

    const createOrderResp = page.waitForResponse(
      (res) =>
        res
          .url()
          .includes(
            `/doctor/consultation/${state.visitCode}/diagnostic-orders`,
          ) &&
        res.request().method() === "POST" &&
        res.ok(),
    );
    await orderForm
      .getByRole("button", { name: /Tạo phiếu chỉ định CLS/ })
      .click();
    const created = (await (await createOrderResp).json()) as {
      clinicalContext: {
        diagnosticOrders: Array<{ orderCode: string; orderId: number }>;
      };
    };
    state.orderCode = created.clinicalContext.diagnosticOrders[0].orderCode;

    // Prominent handoff banner and button must be visible while session remains IN_PROGRESS.
    await expect(
      page.getByText(
        "Phiên khám lâm sàng vẫn đang mở — bệnh nhân chưa được chuyển sang hàng đợi CLS",
      ),
    ).toBeVisible();
    const handoffBtn = page.getByRole("button", {
      name: "Bàn giao đi làm CLS",
    });
    await expect(handoffBtn).toBeVisible();

    // Reception collects cash while clinical session is still IN_PROGRESS -> backend returns SKIPPED_NOT_ELIGIBLE / CLINICAL_HANDOFF_REQUIRED.
    const chargesResp = await page.request.get(
      `${API_URL}/api/v1/reception/visits/${state.visitCode}/charges`,
      { headers: { Authorization: `Bearer ${state.reception.accessToken}` } },
    );
    expect(chargesResp.ok()).toBe(true);
    const chargesJson = (await chargesResp.json()) as {
      charges: Array<{
        chargeId: number;
        diagnosticOrderId: number | null;
        status: string;
      }>;
    };
    const unpaidClsCharge = chargesJson.charges.find(
      (c) => c.diagnosticOrderId !== null && c.status !== "PAID",
    );
    expect(unpaidClsCharge).toBeTruthy();
    state.clsChargeId = unpaidClsCharge!.chargeId;

    const cashResp = await page.request.post(
      `${API_URL}/api/v1/reception/visits/${state.visitCode}/payments/cash`,
      {
        headers: { Authorization: `Bearer ${state.reception.accessToken}` },
        data: {
          visitChargeIds: [state.clsChargeId],
          idempotencyKey: `e2e-1044-${state.visitCode}`,
        },
      },
    );
    expect(cashResp.status()).toBe(201);
    const cashJson = (await cashResp.json()) as {
      enrollmentStatus: string;
      enrollmentOutcomeCode: string | null;
      enrollmentOutcomeMessage: string | null;
      enrolledQueueEntry: unknown;
    };
    expect(cashJson.enrollmentStatus).toBe("SKIPPED_NOT_ELIGIBLE");
    expect(cashJson.enrollmentOutcomeCode).toBe("CLINICAL_HANDOFF_REQUIRED");
    expect(cashJson.enrollmentOutcomeMessage).toBeTruthy();
    expect(cashJson.enrolledQueueEntry).toBeNull();

    // Before handoff: diagnostic_staff01 must NOT see this order or visit in /diagnostic/queue.
    await useSession(page, state.staff1, "/diagnostic/queue");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByText(state.visitCode)).toHaveCount(0);
    await expect(page.getByText(state.orderCode)).toHaveCount(0);

    // Doctor returns to workbench via alias query `?visit=vis-<id>` (#1052) and clicks "Bàn giao đi làm CLS".
    await useSession(
      page,
      state.doctor,
      `/doctor/workbench?visit=vis-${state.visitId}&step=diagnostic`,
    );
    const handoffResp = page.waitForResponse(
      (res) =>
        res
          .url()
          .includes(
            `/doctor/consultation/${state.visitCode}/handoff-to-diagnostic`,
          ) &&
        res.request().method() === "POST" &&
        res.ok(),
    );
    await page.getByRole("button", { name: "Bàn giao đi làm CLS" }).click();
    await handoffResp;

    // Without refreshing, visit transitions to AWAITING_RESULTS, shows handoff banner, and order card receives CLS ticket!
    await expect(
      page.getByText(
        "Đã bàn giao bệnh nhân sang phòng cận lâm sàng để lấy số thứ tự và thực hiện CLS.",
      ),
    ).toBeVisible();
    await expect(
      page.getByText("Chờ kết quả cận lâm sàng").first(),
    ).toBeVisible();
    await expect(page.getByText(/Số CLS:\s*\S+/).first()).toBeVisible();

    // Diagnostic staff refreshes /diagnostic/queue and immediately sees the CLS order + visit!
    await useSession(page, state.staff1, "/diagnostic/queue");
    const diagTable = page.getByTestId("diagnostic-queue-manage-table");
    await expect(diagTable).toBeVisible();
    const row = diagTable.getByRole("row", {
      name: new RegExp(state.orderCode),
    });
    await expect(row).toContainText(PATIENT_NAME);
    await expect(row).toContainText(LAB_SERVICE.name);
    await expect(page.getByText(state.visitCode).first()).toBeVisible();
  });
});

async function newApiContext(): Promise<APIRequestContext> {
  return playwrightRequest.newContext({
    baseURL: API_URL,
    extraHTTPHeaders: { "Content-Type": "application/json" },
  });
}

async function loginViaApi(
  ctx: APIRequestContext,
  email: string,
): Promise<AuthSession> {
  const response = await ctx.post("/api/v1/auth/login", {
    data: { email, password: DEMO_PASSWORD },
  });
  const text = await response.text();
  if (!response.ok()) {
    throw new Error(
      `POST /api/v1/auth/login (${email}) failed (${response.status()}): ${text}`,
    );
  }
  return JSON.parse(text) as AuthSession;
}

async function apiOk<T>(
  ctx: APIRequestContext,
  method: "GET" | "POST" | "PUT" | "DELETE",
  path: string,
  accessToken: string,
  data?: unknown,
): Promise<T> {
  const response = await ctx.fetch(path, {
    method,
    headers: { Authorization: `Bearer ${accessToken}` },
    ...(data !== undefined ? { data } : {}),
  });
  const body = await response.text();
  if (!response.ok()) {
    throw new Error(`${method} ${path} failed (${response.status()}): ${body}`);
  }
  return (body ? JSON.parse(body) : null) as T;
}

async function useSession(
  page: Page,
  session: AuthSession,
  homePath: string,
): Promise<void> {
  await page.addInitScript(({ accessToken, refreshToken, user }) => {
    localStorage.setItem("medflow.access_token", accessToken);
    localStorage.setItem("medflow.refresh_token", refreshToken);
    localStorage.setItem(
      "medflow.auth",
      JSON.stringify({
        state: { user, accessToken, refreshToken, sessionEpoch: 0 },
        version: 0,
      }),
    );
  }, session);
  await page.goto(homePath);
}

async function deleteVisitGraph(pool: Pool, visitId: number): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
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
      ["DELETE FROM diagnostic_order_declines WHERE visit_id = $1", [visitId]],
      [
        "DELETE FROM diagnostic_order_routing_history WHERE visit_id = $1",
        [visitId],
      ],
      [
        `DELETE FROM payment_gateway_events
          WHERE payment_id IN (SELECT p.id FROM payments p WHERE p.visit_id = $1)`,
        [visitId],
      ],
      ["DELETE FROM payment_exceptions WHERE visit_id = $1", [visitId]],
      ["DELETE FROM payment_enrollment_intents WHERE visit_id = $1", [visitId]],
      ["DELETE FROM payments WHERE visit_id = $1", [visitId]],
      ["DELETE FROM visit_charges WHERE visit_id = $1", [visitId]],
      ["DELETE FROM prescriptions WHERE visit_id = $1", [visitId]],
      [
        "UPDATE queue_entries SET diagnostic_order_id = NULL, prescription_id = NULL WHERE visit_id = $1",
        [visitId],
      ],
      [
        "UPDATE diagnostic_orders SET queue_entry_id = NULL WHERE visit_id = $1",
        [visitId],
      ],
      ["DELETE FROM diagnostic_orders WHERE visit_id = $1", [visitId]],
      [
        `DELETE FROM medical_record_revisions
          WHERE medical_record_id IN (SELECT m.id FROM medical_records m WHERE m.visit_id = $1)`,
        [visitId],
      ],
      ["DELETE FROM visit_diagnoses WHERE visit_id = $1", [visitId]],
      ["DELETE FROM medical_records WHERE visit_id = $1", [visitId]],
      ["DELETE FROM notifications WHERE visit_id = $1", [visitId]],
      ["DELETE FROM visit_return_schedules WHERE visit_id = $1", [visitId]],
      ["DELETE FROM clinical_addenda WHERE visit_id = $1", [visitId]],
      [
        "DELETE FROM clinical_session_recovery_requests WHERE visit_id = $1",
        [visitId],
      ],
      [
        `UPDATE queue_fairness_states SET last_started_queue_entry_id = NULL
          WHERE last_started_queue_entry_id IN (
            SELECT q.id FROM queue_entries q WHERE q.visit_id = $1)`,
        [visitId],
      ],
      ["DELETE FROM queue_entries WHERE visit_id = $1", [visitId]],
      ["DELETE FROM visits WHERE id = $1", [visitId]],
    ];

    for (const [sql, params] of statements) {
      await client.query(sql, params);
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

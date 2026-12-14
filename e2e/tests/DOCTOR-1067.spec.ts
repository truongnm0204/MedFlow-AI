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
 * E2E verification for GitHub Issue #1067:
 * After CLS results return and the doctor opens the return consultation at
 * `/doctor/workbench?visit=vis-<id>` (lowercase alias), confirming an ICD-10 diagnosis
 * via "Xác nhận chẩn đoán & kết luận" must immediately transition the UI badge to
 * "Đã xác nhận chẩn đoán", unlock "Hoàn tất lượt khám" / step 5 "Ký & hoàn tất",
 * and avoid `revision_no mismatch` on subsequent saves without requiring a reload.
 */

const API_URL = (process.env.E2E_API_URL ?? "http://localhost:5168").replace(
  /\/+$/,
  "",
);
const DEMO_PASSWORD = "Demo@12345";
const PATIENT_CODE = "PAT-0001";
const DOCTOR_ID = 1;
const EXAM_ROOM_ID = 1;
const CBC_SERVICE_ID = 5;
const REASON_PREFIX = "E2E DOC-1067:";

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
  examServicePointId: number;
}

test.describe.configure({ mode: "serial" });

let state: SeedState;
let clockMovedBySpec = false;

test.describe('Issue #1067 — immediate UI sync on "Xác nhận chẩn đoán & kết luận" with ?visit=vis-<id> alias', () => {
  test.beforeAll(async () => {
    state = {
      pool: createE2EPool(),
      reception: undefined as unknown as AuthSession,
      doctor: undefined as unknown as AuthSession,
      staff1: undefined as unknown as AuthSession,
      staff2: undefined as unknown as AuthSession,
      visitId: 0,
      visitCode: "",
      examServicePointId: 0,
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
        WHERE lower(btrim(u.email)) IN ('diagnostic_staff01@medflow.test', 'diagnostic_staff02@medflow.test')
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
      state.staff2 = await loginViaApi(ctx, "diagnostic_staff02@medflow.test");

      const walkIn = await apiOk<{ visitId: number; visitCode: string }>(
        ctx,
        "POST",
        "/api/v1/reception/visits/walk-in",
        state.reception.accessToken,
        {
          patientCode: PATIENT_CODE,
          departmentId: "2",
          serviceId: "1",
          reasonForVisit: `${REASON_PREFIX} xác nhận chẩn đoán ICD-10`,
          symptoms: ["Đau bụng"],
          priority: "NORMAL",
          clinicalPriority: "NORMAL",
          priorityVerificationConfirmed: false,
          paymentMethod: "CASHIER",
          isIdentityVerified: true,
        },
      );
      state.visitId = walkIn.visitId;
      state.visitCode = walkIn.visitCode;

      const examCharges = await apiOk<{
        charges: Array<{ chargeId: number; status: string }>;
      }>(
        ctx,
        "GET",
        `/api/v1/reception/visits/${state.visitCode}/charges`,
        state.reception.accessToken,
      );
      const unpaidExamIds = examCharges.charges
        .filter((c) => c.status !== "PAID")
        .map((c) => c.chargeId);
      if (unpaidExamIds.length > 0) {
        await apiOk(
          ctx,
          "POST",
          `/api/v1/reception/visits/${state.visitCode}/payments/cash`,
          state.reception.accessToken,
          {
            visitChargeIds: unpaidExamIds,
            idempotencyKey: `e2e-1067-exam-${state.visitCode}`,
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

      const wsBeforeCall = await apiOk<{
        queue: { servicePointId: string | number } | null;
      }>(
        ctx,
        "GET",
        `/api/v1/doctor/consultation/${state.visitCode}`,
        state.doctor.accessToken,
      );
      state.examServicePointId = Number(
        String(wsBeforeCall.queue!.servicePointId).replace(/^sp-/i, ""),
      );

      await apiOk(
        ctx,
        "POST",
        `/api/v1/queue/service-points/${state.examServicePointId}/call-next`,
        state.reception.accessToken,
        {},
      );
      await apiOk(
        ctx,
        "POST",
        `/api/v1/doctor/consultation/${state.visitCode}/open`,
        state.doctor.accessToken,
        {},
      );
      await apiOk(
        ctx,
        "POST",
        `/api/v1/doctor/consultation/${state.visitCode}/clinical-examination`,
        state.doctor.accessToken,
        {
          presentingComplaint: "Đau bụng vùng thượng vị",
          symptomHistory: "Khám chuẩn bị CLS",
          bpSystolicMmhg: 120,
          bpDiastolicMmhg: 80,
          pulseBpm: 76,
          temperatureC: 36.7,
          clinicalFindings: "Ấn đau thượng vị",
          clinicalConclusion: "Chỉ định công thức máu",
          isConfirmed: true,
        },
      );

      const created = await apiOk<{
        createdDiagnosticOrders: Array<{
          orderId: number;
          orderCode: string;
          servicePointId: number | null;
          visitChargeId: number | null;
        }>;
      }>(
        ctx,
        "POST",
        `/api/v1/doctor/consultation/${state.visitCode}/diagnostic-orders`,
        state.doctor.accessToken,
        {
          items: [
            {
              serviceId: CBC_SERVICE_ID,
              requiredForConclusion: true,
              priority: "NORMAL",
              instruction: `${REASON_PREFIX} CBC`,
            },
          ],
          transitionToAwaitingResults: true,
        },
      );

      const order = created.createdDiagnosticOrders[0];
      await apiOk(
        ctx,
        "POST",
        `/api/v1/reception/visits/${state.visitCode}/payments/cash`,
        state.reception.accessToken,
        {
          visitChargeIds: [order.visitChargeId],
          idempotencyKey: `e2e-1067-cls-${state.visitCode}`,
        },
      );

      await apiOk(
        ctx,
        "POST",
        `/api/v1/diagnostic/orders/${order.orderCode}/confirm`,
        state.staff1.accessToken,
        { isEligibilityVerified: true, patientPresent: true },
      );
      await apiOk(
        ctx,
        "POST",
        `/api/v1/diagnostic/orders/${order.orderCode}/receive`,
        state.staff1.accessToken,
        {
          isPatientPresent: true,
          isIdentityVerified: true,
          isPreparationVerified: true,
        },
      );
      await apiOk(
        ctx,
        "POST",
        `/api/v1/diagnostic/queue/service-points/${order.servicePointId}/call-next`,
        state.staff1.accessToken,
        {},
      );
      await apiOk(
        ctx,
        "POST",
        `/api/v1/diagnostic/orders/${order.orderCode}/start`,
        state.staff1.accessToken,
        {},
      );
      await apiOk(
        ctx,
        "POST",
        `/api/v1/diagnostic/orders/${order.orderCode}/complete`,
        state.staff1.accessToken,
        {},
      );
      await apiOk(
        ctx,
        "POST",
        `/api/v1/diagnostic/orders/${order.orderCode}/result`,
        state.staff1.accessToken,
        {
          resultText: "WBC 7.0 G/L, RBC 4.6 T/L",
          conclusion: "Bình thường",
          resultStatus: "PENDING_VERIFY",
        },
      );
      await apiOk(
        ctx,
        "POST",
        `/api/v1/diagnostic/orders/${order.orderCode}/result/verify`,
        state.staff2.accessToken,
        {},
      );

      await apiOk(
        ctx,
        "POST",
        `/api/v1/reception/visits/${state.visitCode}/return-enrollment`,
        state.reception.accessToken,
        {
          doctorId: DOCTOR_ID,
          confirmPresent: true,
          idempotencyKey: `e2e-1067-return-${state.visitCode}`,
        },
      );
      await apiOk(
        ctx,
        "POST",
        `/api/v1/queue/service-points/${state.examServicePointId}/call-next`,
        state.reception.accessToken,
        {},
      );
      await apiOk(
        ctx,
        "POST",
        `/api/v1/doctor/consultation/${state.visitCode}/open`,
        state.doctor.accessToken,
        {},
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
            `DOCTOR-1067 cleanup failed for visit ${state.visitCode}: ${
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

  test('confirming ICD-10 diagnosis updates badge, step CTA, and avoids revision_no mismatch on ?visit=vis-<id>', async ({
    page,
  }) => {
    await useSession(
      page,
      state.doctor,
      `/doctor/workbench?visit=vis-${state.visitId}`,
    );

    await expect(page.getByText(state.visitCode).first()).toBeVisible();
    await expect(
      page.getByRole("heading", { name: /2\. XÁC LẬP CHẨN ĐOÁN BỆNH ICD-10/ }),
    ).toBeVisible();

    const icdSearch = page.getByRole("combobox", {
      name: "Chọn bệnh chính (ICD-10)",
    });
    await icdSearch.click();
    await icdSearch.fill("K29.5");
    await page.getByRole("option", { name: /K29\.5/ }).first().click();

    const conclusionBox = page.getByLabel(/Kết luận lâm sàng/i);
    await conclusionBox.fill(
      "Theo dõi và điều trị viêm dạ dày theo phác đồ chuẩn.",
    );

    const diagRespPromise1 = page.waitForResponse(
      (res) =>
        res.url().includes(`/doctor/consultation/${state.visitCode}/diagnosis`) &&
        res.request().method() === "POST",
    );
    await page
      .getByRole("button", { name: /Xác nhận chẩn đoán & kết luận/i })
      .click();
    const diagResp1 = await diagRespPromise1;
    expect(diagResp1.ok()).toBe(true);

    // Immediately transitions to Step 5 (Ký) without page reload
    await expect(
      page.getByRole("heading", {
        name: /Hoàn tất lượt khám & Khóa hồ sơ bệnh án/i,
      }),
    ).toBeVisible();
    await expect(page.getByText("Đủ điều kiện hoàn tất")).toBeVisible();
    await expect(page.getByText(/Đã ghi nhận: K29\.5/).first()).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Xác nhận hoàn tất & khóa bệnh án" }),
    ).toBeVisible();
    await expect(page.getByText(/revision_no mismatch/i)).toHaveCount(0);

    // Navigate back to step 4 (Kết luận & kê đơn): badge must show "Đã xác nhận chẩn đoán"
    // and re-confirming must use updated revisionNo without 409 mismatch
    await page.getByRole("button", { name: "Kết luận & kê đơn" }).click();
    await expect(page.getByText("Đã xác nhận chẩn đoán").first()).toBeVisible();
    await page
      .getByLabel(/Kết luận lâm sàng/i)
      .fill("Cập nhật kết luận lâm sàng lần 2 sau khi rà soát đơn.");
    const diagRespPromise2 = page.waitForResponse(
      (res) =>
        res.url().includes(`/doctor/consultation/${state.visitCode}/diagnosis`) &&
        res.request().method() === "POST",
    );
    await page
      .getByRole("button", { name: /Xác nhận chẩn đoán & kết luận/i })
      .click();
    const diagResp2 = await diagRespPromise2;
    expect(diagResp2.ok()).toBe(true);
    await expect(page.getByText(/revision_no mismatch/i)).toHaveCount(0);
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
        `DELETE FROM diagnostic_result_files
          WHERE diagnostic_order_id IN (
            SELECT o.id FROM diagnostic_orders o WHERE o.visit_id = $1)`,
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

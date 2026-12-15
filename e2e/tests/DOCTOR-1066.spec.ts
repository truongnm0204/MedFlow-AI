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
 * E2E verification for GitHub Issue #1066:
 * On `/doctor/workbench?visit=vis-<id>` (lowercase alias), entering vital signs and clicking
 * "Lưu khám lâm sàng" must immediately update the workspace cache (Revision #1 -> #2,
 * recorded vital signs summary, and unlock step 2 "Chỉ định cận lâm sàng") without requiring
 * a page reload, and subsequent saves must not hit HTTP 409 (revision_no mismatch).
 */

const API_URL = (process.env.E2E_API_URL ?? "http://localhost:5168").replace(
  /\/+$/,
  "",
);
const DEMO_PASSWORD = "Demo@12345";
const PATIENT_CODE = "PAT-0001";
const DOCTOR_ID = 1;
const EXAM_ROOM_ID = 1;
const REASON_PREFIX = "E2E DOC-1066:";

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
  visitId: number;
  visitCode: string;
  examServicePointId: number;
}

test.describe.configure({ mode: "serial" });

let state: SeedState;
let clockMovedBySpec = false;

test.describe('Issue #1066 — immediate UI sync on "Lưu khám lâm sàng" with ?visit=vis-<id> alias', () => {
  test.beforeAll(async () => {
    state = {
      pool: createE2EPool(),
      reception: undefined as unknown as AuthSession,
      doctor: undefined as unknown as AuthSession,
      visitId: 0,
      visitCode: "",
      examServicePointId: 0,
    };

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

      const walkIn = await apiOk<{ visitId: number; visitCode: string }>(
        ctx,
        "POST",
        "/api/v1/reception/visits/walk-in",
        state.reception.accessToken,
        {
          patientCode: PATIENT_CODE,
          departmentId: "2",
          serviceId: "1",
          reasonForVisit: `${REASON_PREFIX} lưu sinh hiệu qua alias`,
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
            idempotencyKey: `e2e-1066-exam-${state.visitCode}`,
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
            `DOCTOR-1066 cleanup failed for visit ${state.visitCode}: ${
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

  test('saving vitals via "Lưu khám lâm sàng" updates state immediately and avoids revision_no mismatch on ?visit=vis-<id>', async ({
    page,
  }) => {
    await useSession(
      page,
      state.doctor,
      `/doctor/workbench?visit=vis-${state.visitId}`,
    );

    await expect(page.getByText(state.visitCode).first()).toBeVisible();
    await expect(page.getByText(/Phiên bản #1/)).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Chỉ định cận lâm sàng" }),
    ).toBeDisabled();

    await page
      .getByRole("button", { name: /Ghi nhận \/ Cập nhật khám lâm sàng/ })
      .click();
    await page.getByLabel("Huyết áp tâm thu (mmHg)").fill("120");
    await page.getByLabel("Huyết áp tâm trương (mmHg)").fill("80");
    await page.getByLabel("Mạch (lần/phút)").fill("72");
    await page.getByLabel("Nhiệt độ (°C)").fill("36.6");
    await page.getByLabel("SpO2 (%)").fill("98");
    await page.getByLabel("Chiều cao (cm)").fill("170");
    await page.getByLabel("Cân nặng (kg)").fill("65");

    const saveRespPromise1 = page.waitForResponse(
      (res) =>
        res
          .url()
          .includes(
            `/doctor/consultation/${state.visitCode}/clinical-examination`,
          ) &&
        res.request().method() === "POST",
    );
    await page.getByRole("button", { name: /Lưu khám lâm sàng/ }).click();
    const saveResp1 = await saveRespPromise1;
    expect(saveResp1.ok()).toBe(true);

    // Immediately updates UI without page reload
    await expect(page.getByText(/Phiên bản #2/)).toBeVisible();
    await expect(page.getByText("120/80 mmHg").first()).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Chỉ định cận lâm sàng" }),
    ).toBeEnabled();
    await expect(page.getByText(/revision_no mismatch/i)).toHaveCount(0);

    // Second save must send updated expectedRevisionNo (2) and succeed cleanly
    await page.getByLabel("Mạch (lần/phút)").fill("75");
    const saveRespPromise2 = page.waitForResponse(
      (res) =>
        res
          .url()
          .includes(
            `/doctor/consultation/${state.visitCode}/clinical-examination`,
          ) &&
        res.request().method() === "POST",
    );
    await page.getByRole("button", { name: /Lưu khám lâm sàng/ }).click();
    const saveResp2 = await saveRespPromise2;
    expect(saveResp2.ok()).toBe(true);
    await expect(page.getByText(/Phiên bản #3/)).toBeVisible();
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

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
 * E2E verification for GitHub Issue #1053:
 * Replace text-input ReportFileUrl at CLS technical completion / result entry with file upload
 * and synchronize uploaded result files + authenticated preview/download across Diagnostic,
 * Doctor, and Patient portals.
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
const REASON_PREFIX = "E2E DIAG-1053:";
const SAMPLE_PDF_BYTES = Buffer.from(
  "%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >> endobj\nxref\n0 4\n0000000000 65535 f \n0000000009 00000 n \n0000000058 00000 n \n0000000115 00000 n \ntrailer << /Size 4 /Root 1 0 R >>\nstartxref\n190\n%%EOF\n",
  "utf8",
);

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
  patient: AuthSession;
  visitId: number;
  visitCode: string;
  orderId: number;
  orderCode: string;
  uploadedFileId: number;
}

test.describe.configure({ mode: "serial" });

let state: SeedState;
let clockMovedBySpec = false;

test.describe("Issue #1053 — CLS result file upload and full-system synchronization", () => {
  test.beforeAll(async () => {
    state = {
      pool: createE2EPool(),
      reception: undefined as unknown as AuthSession,
      doctor: undefined as unknown as AuthSession,
      staff1: undefined as unknown as AuthSession,
      staff2: undefined as unknown as AuthSession,
      patient: undefined as unknown as AuthSession,
      visitId: 0,
      visitCode: "",
      orderId: 0,
      orderCode: "",
      uploadedFileId: 0,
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
      state.patient = await loginViaApi(ctx, "patient01@medflow.test");

      const walkIn = await apiOk<{ visitId: number; visitCode: string }>(
        ctx,
        "POST",
        "/api/v1/reception/visits/walk-in",
        state.reception.accessToken,
        {
          patientCode: PATIENT_CODE,
          departmentId: "2",
          serviceId: "1",
          reasonForVisit: `${REASON_PREFIX} kiểm thử upload file kết quả CLS`,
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
            idempotencyKey: `e2e-1053-exam-${state.visitCode}`,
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
      const examServicePointId = Number(
        String(wsBeforeCall.queue!.servicePointId).replace(/^sp-/i, ""),
      );

      await apiOk(
        ctx,
        "POST",
        `/api/v1/queue/service-points/${examServicePointId}/call-next`,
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
          presentingComplaint: "Đau đầu nhẹ",
          symptomHistory: "Khám chuẩn bị CLS upload file",
          bpSystolicMmhg: 120,
          bpDiastolicMmhg: 80,
          pulseBpm: 76,
          temperatureC: 36.7,
          clinicalFindings: "Ổn định",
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
      state.orderId = order.orderId;
      state.orderCode = order.orderCode;

      await apiOk(
        ctx,
        "POST",
        `/api/v1/reception/visits/${state.visitCode}/payments/cash`,
        state.reception.accessToken,
        {
          visitChargeIds: [order.visitChargeId],
          idempotencyKey: `e2e-1053-cls-${state.visitCode}`,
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
            `DIAGNOSTIC-1053 cleanup failed for visit ${state.visitCode}: ${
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

  test("diagnostic staff uploads PDF file in /diagnostic/workbench, saves result, verifies, and file syncs to doctor & patient", async ({
    page,
  }) => {
    await useSession(
      page,
      state.staff1,
      `/diagnostic/workbench?order=${state.orderCode}`,
    );

    await expect(page.getByText(state.orderCode).first()).toBeVisible();

    // Complete technical execution (step 3: Hoàn tất kỹ thuật).
    const completeResp = page.waitForResponse(
      (res) =>
        (res.url().includes(`/diagnostic/orders/${state.orderCode}/complete`) ||
          res.url().includes("/diagnostic/queue")) &&
        res.request().method() === "POST" &&
        res.ok(),
    );
    await page.getByRole("button", { name: "Hoàn tất kỹ thuật" }).click();
    await completeResp;
    await expect(
      page.getByRole("button", { name: "Nhập KQ + PDF" }),
    ).toBeVisible();

    // Text input for ReportFileUrl must be replaced by file uploader component.
    await expect(
      page.getByTestId("diagnostic-result-file-uploader"),
    ).toBeVisible();
    await expect(page.getByLabel(/Đường dẫn tệp kết quả/)).toHaveCount(0);

    // Upload real PDF via file input inside uploader.
    const uploadRespPromise = page.waitForResponse(
      (res) =>
        res
          .url()
          .includes(`/diagnostic/orders/${state.orderCode}/result-files`) &&
        res.request().method() === "POST" &&
        (res.status() === 200 || res.status() === 201),
    );
    await page.getByLabel("Tải tệp kết quả đính kèm").setInputFiles({
      name: "ket-qua-cbc-1053.pdf",
      mimeType: "application/pdf",
      buffer: SAMPLE_PDF_BYTES,
    });
    const uploadResp = await uploadRespPromise;
    const uploadJson = (await uploadResp.json()) as {
      files: Array<{ fileId: number; fileName: string }>;
    };
    expect(uploadJson.files.length).toBeGreaterThan(0);
    state.uploadedFileId = uploadJson.files[0].fileId;

    await expect(page.getByTestId("uploaded-result-files-list")).toContainText(
      "ket-qua-cbc-1053.pdf",
    );

    // Fill result + conclusion and save result (PENDING_VERIFY for DIA-CBC).
    await page
      .getByLabel("Nội dung kết quả cận lâm sàng")
      .fill("Hồng cầu 4.7 T/L, Hemoglobin 13.8 g/dL, Bạch cầu 6.9 G/L.");
    await page
      .getByLabel("Kết luận chẩn đoán cận lâm sàng")
      .fill("Công thức máu bình thường.");

    const saveResultResp = page.waitForResponse(
      (res) =>
        res.url().includes(`/diagnostic/orders/${state.orderCode}/result`) &&
        res.request().method() === "POST" &&
        res.ok(),
    );
    await page.getByRole("button", { name: "Lưu kết quả" }).click();
    await saveResultResp;

    // Second staff verifies result so it publishes across doctor & patient portals.
    const verifyResp = await page.request.post(
      `${API_URL}/api/v1/diagnostic/orders/${state.orderCode}/result/verify`,
      {
        headers: { Authorization: `Bearer ${state.staff2.accessToken}` },
        data: {},
      },
    );
    expect(verifyResp.status(), await verifyResp.text()).toBe(200);

    // Authenticated report-file endpoint streams the actual uploaded PDF bytes.
    const reportResp = await page.request.get(
      `${API_URL}/api/v1/diagnostic/orders/${state.orderCode}/report-file`,
      { headers: { Authorization: `Bearer ${state.staff1.accessToken}` } },
    );
    expect(reportResp.status()).toBe(200);
    expect(reportResp.headers()["content-type"]).toContain("application/pdf");
    expect((await reportResp.body()).toString("utf8")).toContain("%PDF-1.4");

    // Diagnostic result view page also exposes the uploaded file cleanly.
    await useSession(
      page,
      state.staff1,
      `/diagnostic/results/${state.orderCode}/view`,
    );
    await expect(page.getByText("ket-qua-cbc-1053.pdf").first()).toBeVisible();

    // Doctor opens /doctor/workbench?visit=<visitCode>&step=results, opens details, and sees the synchronized file.
    await useSession(
      page,
      state.doctor,
      `/doctor/workbench?visit=${state.visitCode}&step=results`,
    );
    await page.getByRole("button", { name: "Xem chi tiết phiếu KQ" }).click();
    const doctorResultPanel = page.getByTestId(
      "diagnostic-result-detail-panel",
    );
    await expect(doctorResultPanel).toBeVisible();
    await expect(doctorResultPanel).toContainText("ket-qua-cbc-1053.pdf");

    // Patient opens /patient/diagnostic-results/<orderCode> and sees the synchronized file + can fetch bytes.
    await useSession(
      page,
      state.patient,
      `/patient/diagnostic-results/${state.orderCode}`,
    );
    await expect(page.getByText("ket-qua-cbc-1053.pdf").first()).toBeVisible();

    const patientFileResp = await page.request.get(
      `${API_URL}/api/v1/diagnostic/result-files/${state.uploadedFileId}/content`,
      { headers: { Authorization: `Bearer ${state.patient.accessToken}` } },
    );
    expect(patientFileResp.status()).toBe(200);
    expect((await patientFileResp.body()).toString("utf8")).toContain(
      "%PDF-1.4",
    );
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

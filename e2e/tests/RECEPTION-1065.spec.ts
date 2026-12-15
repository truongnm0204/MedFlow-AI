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
 * E2E verification for GitHub Issue #1065:
 * In Reception -> "Tạo hồ sơ bệnh nhân" (and "Tạo hồ sơ không xác minh"),
 * DateOfBirthInput must enforce `dd/MM/yyyy` input/validation, normalize pasted ISO `yyyy-MM-dd`,
 * block invalid calendar dates (e.g. 31/02/2004) with clear format errors instead of submitting
 * empty/undefined DOB, and persist valid DOBs as ISO `yyyy-MM-dd` in PostgreSQL.
 */

const API_URL = (process.env.E2E_API_URL ?? "http://localhost:5168").replace(
  /\/+$/,
  "",
);
const DEMO_PASSWORD = "Demo@12345";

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

let pool: Pool;
let receptionSession: AuthSession;
let clockMovedBySpec = false;
const createdPatientCodes: string[] = [];

test.describe.configure({ mode: "serial" });

test.describe("Issue #1065 — Reception Create Patient DOB standard format (dd/MM/yyyy -> ISO)", () => {
  test.beforeAll(async () => {
    pool = createE2EPool();
    await setDemoClock("2026-12-01T08:30");
    clockMovedBySpec = true;

    const ctx = await newApiContext();
    try {
      receptionSession = await loginViaApi(ctx, "reception01@medflow.test");
    } finally {
      await ctx.dispose();
    }
  });

  test.afterAll(async () => {
    if (pool) {
      for (const code of createdPatientCodes) {
        try {
          await pool.query("DELETE FROM patients WHERE patient_code = $1", [
            code,
          ]);
        } catch (error) {
          console.warn(
            `RECEPTION-1065 cleanup failed for ${code}: ${
              error instanceof Error ? error.message : String(error)
            }`,
          );
        }
      }
      await closeE2EPool(pool);
    }
    if (clockMovedBySpec) {
      await resetDemoClock();
    }
  });

  test("validates dd/MM/yyyy format, normalizes pasted ISO, and persists standard DOB in Tạo hồ sơ bệnh nhân", async ({
    page,
  }) => {
    await useSession(page, receptionSession, "/reception");

    await page.getByRole("button", { name: /Thao tác khác/i }).click();
    await page.getByText("Tạo bệnh nhân", { exact: true }).click();

    const dialog = page.getByRole("dialog");
    await expect(
      dialog.getByRole("heading", { name: "Tạo hồ sơ bệnh nhân" }),
    ).toBeVisible();

    const dobInput = dialog.getByLabel("Ngày sinh", { exact: true });
    await expect(dobInput).toHaveAttribute("placeholder", "dd/MM/yyyy");

    await dialog
      .getByLabel("Họ và tên", { exact: true })
      .fill("Nguyễn Minh Tuấn E2E");
    await dialog.getByLabel("Số điện thoại", { exact: true }).fill("0988112233");
    await dialog
      .getByLabel("Địa chỉ thường trú", { exact: true })
      .fill("123 Giải Phóng, Hà Nội");

    // 1. Invalid calendar date must show format error, NOT "Vui lòng nhập ngày sinh"
    await dobInput.fill("31/02/2004");
    await dialog
      .getByRole("button", { name: "Tạo hồ sơ bệnh nhân" })
      .click();
    await expect(
      dialog.getByText(
        "Ngày sinh phải theo định dạng dd/MM/yyyy và là ngày hợp lệ",
      ),
    ).toBeVisible();

    // 2. Year < 1900 must be rejected
    await dobInput.fill("01/01/1800");
    await dialog
      .getByRole("button", { name: "Tạo hồ sơ bệnh nhân" })
      .click();
    await expect(
      dialog.getByText("Năm sinh phải từ 1900 trở đi"),
    ).toBeVisible();

    // 3. Pasted ISO yyyy-MM-dd normalizes to dd/MM/yyyy and saves ISO yyyy-MM-dd in DB
    await dobInput.fill("1990-05-20");
    await expect(dobInput).toHaveValue("20/05/1990");
    await expect(dialog.getByText("Ngày 20 tháng 5 năm 1990")).toBeVisible();

    const createRespPromise = page.waitForResponse(
      (res) =>
        res.url().includes("/api/v1/reception/patients") &&
        res.request().method() === "POST" &&
        res.ok(),
    );
    await dialog
      .getByRole("button", { name: "Tạo hồ sơ bệnh nhân" })
      .click();
    const createResp = await createRespPromise;
    const createdBody = (await createResp.json()) as {
      patientCode: string;
      fullName: string;
      dateOfBirth: string;
    };
    createdPatientCodes.push(createdBody.patientCode);
    expect(createdBody.dateOfBirth).toBe("1990-05-20");
    await expect(page.getByText(createdBody.patientCode).first()).toBeVisible();

    const dbRow = await pool.query<{ dob: string }>(
      "SELECT to_char(date_of_birth, 'YYYY-MM-DD') AS dob FROM patients WHERE patient_code = $1",
      [createdBody.patientCode],
    );
    expect(dbRow.rows[0]?.dob).toBe("1990-05-20");
  });

  test("blocks invalid DOB on Tạo hồ sơ không xác minh instead of silently dropping it", async ({
    page,
  }) => {
    await useSession(page, receptionSession, "/reception");

    await page.getByRole("button", { name: /Thao tác khác/i }).click();
    await page.getByText("Tạo bệnh nhân", { exact: true }).click();
    await page
      .getByRole("button", { name: "Tạo hồ sơ không xác minh" })
      .click();

    const unverifiedDialog = page
      .getByRole("dialog")
      .filter({ hasText: "Lý do tạo hồ sơ không xác minh" });
    await expect(unverifiedDialog).toBeVisible();

    await unverifiedDialog.getByLabel("Họ và tên").fill("Bé Trần Thảo Vy E2E");
    const dobInput = unverifiedDialog.getByLabel("Ngày sinh");
    await dobInput.fill("31/02/2004");
    await unverifiedDialog.getByLabel("Lý do").selectOption("CHILD");

    await unverifiedDialog
      .getByRole("button", { name: "Tạo hồ sơ không xác minh" })
      .click();
    await expect(
      unverifiedDialog.getByText(
        "Ngày sinh phải theo định dạng dd/MM/yyyy và là ngày hợp lệ",
      ),
    ).toBeVisible();

    // Fix to valid dd/MM/yyyy -> saves 2018-08-15 in DB
    await dobInput.fill("15/08/2018");
    const createRespPromise = page.waitForResponse(
      (res) =>
        res.url().includes("/api/v1/reception/ekyc/patients/unverified") &&
        res.request().method() === "POST" &&
        res.ok(),
    );
    await unverifiedDialog
      .getByRole("button", { name: "Tạo hồ sơ không xác minh" })
      .click();
    const createResp = await createRespPromise;
    const createdBody = (await createResp.json()) as {
      patientCode: string;
    };
    createdPatientCodes.push(createdBody.patientCode);

    const dbRow = await pool.query<{ dob: string }>(
      "SELECT to_char(date_of_birth, 'YYYY-MM-DD') AS dob FROM patients WHERE patient_code = $1",
      [createdBody.patientCode],
    );
    expect(dbRow.rows[0]?.dob).toBe("2018-08-15");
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

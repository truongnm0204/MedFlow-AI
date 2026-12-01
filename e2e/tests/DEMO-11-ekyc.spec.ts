import { expect, test, type Page } from '@playwright/test';
import { createHmac } from 'node:crypto';
import type { Pool } from 'pg';

import { closeE2EPool, createE2EPool } from '../fixtures/db';
import {
  MOCK_DOCUMENT_HASH,
  MOCK_VNPT_IDENTITY,
  startMockVnptServer,
  type MockVnptServer,
} from '../fixtures/ekyc-mock/server';

/**
 * DEMO-11 — L2 eKYC: register → PENDING verify-identity → mocked VNPT OCR → VERIFIED/mismatch/quota.
 *
 * VNPT is NEVER called for real. The backend's `Ekyc:BackendUrl` points at the local mock started
 * in `beforeAll` (run-all.ps1 generates the RSA keypair + config env); every mock AI response is
 * signed exactly as the backend verifies it (RSA-SHA256/PKCS1v15 over the verbatim dataBase64).
 *
 * The VNPT browser SDK is replaced by a minimal stub (`window.SDK.launch`) because the real bundle
 * needs a camera. The stub only stores the documented `CALL_BACK_END_FLOW` callback; the test
 * uploads the same evidence the SDK would upload through the backend proxy, then invokes the
 * callback. The verdict is still 100% backend-decided — nothing is faked client-side.
 *
 * OTP delivery is simulated: run-all.ps1 fixes `Auth:OtpSecret`, so the test rewrites the pending
 * challenge's HMAC to the known code 123456 before submitting. No email leaves the machine.
 */

const API_URL = (process.env.E2E_API_URL ?? 'http://localhost:5168').replace(/\/+$/, '');
const E2E_PASSWORD = 'MedFlow@2026';
const SIMULATED_OTP = '123456';
const OTP_SECRET = process.env.E2E_OTP_SECRET ?? '';

interface RegisterResponse {
  userId: number;
  email: string;
}

interface LoginResponse {
  accessToken: string;
  accessTokenExpiresIn: number;
  refreshToken: string;
  refreshTokenExpiresIn: number;
  requiresEkycVerification: boolean;
  user: {
    id: number;
    email: string;
    fullName: string | null;
    roles: string[];
    patientCode: string | null;
  };
}

interface CreateSessionResponse {
  sessionId: string;
  proxyBasePath: string;
  status: string;
  expiresAt: string;
}

interface FinalizeResponse {
  sessionId: string;
  status: string;
  failureCode: string | null;
  failureReason: string | null;
  accountActivated: boolean | null;
  activationOutcome: string | null;
}

test.describe.configure({ mode: 'serial' });

test.describe('DEMO-11 — L2 eKYC registration verification', () => {
  let pool: Pool;
  let mock: MockVnptServer;
  let accountEmail = '';
  const password = E2E_PASSWORD;

  test.beforeAll(async () => {
    if (!OTP_SECRET) {
      throw new Error(
        'E2E_OTP_SECRET is missing. Run this spec through e2e/run-all.ps1 so the simulated OTP ' +
          'secret matches the backend Auth:OtpSecret override.',
      );
    }
    pool = createE2EPool();
    mock = await startMockVnptServer();
  });

  test.afterAll(async () => {
    await mock?.close();
    await closeE2EPool(pool);
  });

  test('register → OTP (simulated) → PENDING gate validates DOB dd/MM/yyyy and 12-digit CCCD', async ({
    page,
  }) => {
    accountEmail = `e2e-ekyc-${Date.now()}@example.com`;

    await page.goto('/register');

    await page.getByLabel('Email đăng ký nhận mã xác thực').fill(accountEmail);
    await page.getByLabel('Mật khẩu bảo mật').fill(password);
    await page.getByLabel('Xác nhận mật khẩu').fill(password);
    await page
      .getByLabel('Họ và tên người bệnh (Theo CCCD/Định danh)')
      .fill(MOCK_VNPT_IDENTITY.name);
    await page.getByLabel('Số điện thoại liên hệ').fill('0912345678');
    await page.getByRole('checkbox').check();

    // DateOfBirthInput is dd/MM/yyyy regardless of browser locale.
    const dob = page.getByLabel('Ngày tháng năm sinh');
    await expect(dob).toHaveAttribute('placeholder', 'dd/mm/yyyy');
    await dob.fill('31021995');
    await expect(dob).toHaveValue('31/02/1995');
    // 31/02 is not a calendar date → parseVnToIso returns null → required-field error.
    await page.getByRole('button', { name: /Tạo tài khoản/ }).click();
    await expect(page.getByText('Vui lòng chọn ngày sinh')).toBeVisible();
    await expect(page).toHaveURL(/\/register$/);

    await dob.fill('15061995');
    await expect(dob).toHaveValue('15/06/1995');
    await expect(page.getByText('Ngày 15 tháng 6 năm 1995')).toBeVisible();

    const registerResponsePromise = page.waitForResponse(
      (res) => res.url().endsWith('/api/v1/auth/register') && res.request().method() === 'POST',
    );
    await page.getByRole('button', { name: /Tạo tài khoản/ }).click();
    const registerResponse = await registerResponsePromise;
    expect(registerResponse.status(), await registerResponse.text()).toBe(200);
    const registered = (await registerResponse.json()) as RegisterResponse;
    expect(registered.email).toBe(accountEmail);

    await expect(page).toHaveURL(/\/verify-otp\?email=/);
    await expect(page.getByRole('heading', { name: 'Xác thực Tài khoản Người bệnh' })).toBeVisible();

    // Simulated OTP delivery: rewrite the pending REGISTER_EMAIL challenge to the known code.
    await rewritePendingRegisterOtp(pool, accountEmail, SIMULATED_OTP);

    const otpResponsePromise = page.waitForResponse(
      (res) => res.url().endsWith('/api/v1/auth/verify-otp') && res.request().method() === 'POST',
    );
    await page.getByRole('group', { name: 'Mã OTP 6 chữ số' }).getByRole('textbox').first().click();
    await page.keyboard.type(SIMULATED_OTP);
    await page.getByRole('button', { name: /Xác nhận kích hoạt tài khoản/ }).click();

    const otpResponse = await otpResponsePromise;
    expect(otpResponse.status(), await otpResponse.text()).toBe(200);
    const otpBody = (await otpResponse.json()) as {
      accessToken: string | null;
      requiresEkycVerification: boolean;
    };
    expect(otpBody.requiresEkycVerification).toBe(true);
    expect(otpBody.accessToken).toBeTruthy();

    // PENDING account lands on the eKYC gate (mandatory registration ON).
    await expect(page).toHaveURL(/\/register\/verify-identity$/);
    await expect(page.getByRole('heading', { name: 'Xác minh danh tính điện tử' })).toBeVisible();
    await expect(
      page.getByText('Tài khoản của bạn đã được xác thực email. Hoàn tất xác minh giấy tờ'),
    ).toBeVisible();

    // CCCD validation: consent is required and only 9/12 digits are accepted.
    const confirmButton = page.getByRole('button', { name: 'Đồng ý và tiếp tục' });
    const cccd = page.getByLabel('Số CCCD/CMND');
    await expect(confirmButton).toBeDisabled();
    await page.getByRole('checkbox', { name: /Tôi đã đọc và đồng ý/ }).check();
    await expect(confirmButton).toBeEnabled();

    await confirmButton.click();
    await expect(
      page.getByText('Số giấy tờ phải gồm 12 chữ số (CCCD) hoặc 9 chữ số (CMND).'),
    ).toBeVisible();

    await cccd.fill('01234567890'); // 11 digits
    await expect(cccd).toHaveAttribute('aria-invalid', 'true');
    await expect(
      page.getByText('Số giấy tờ phải gồm 12 chữ số (CCCD) hoặc 9 chữ số (CMND).'),
    ).toBeVisible();

    await cccd.fill(MOCK_VNPT_IDENTITY.id); // 12 digits
    await expect(cccd).toHaveAttribute('aria-invalid', 'false');
    await expect(
      page.getByText('Số giấy tờ phải gồm 12 chữ số (CCCD) hoặc 9 chữ số (CMND).'),
    ).toHaveCount(0);
  });

  test('mocked VNPT OCR match → finalize VERIFIED and account activated', async ({ page }) => {
    expect(accountEmail, 'registration test must run first').not.toBe('');

    const login = await loginThroughApi(page, accountEmail, password);
    expect(login.requiresEkycVerification).toBe(true);
    expect(login.refreshToken).toBe('');
    expect(login.accessToken).toBeTruthy();

    await installRegistrationSessionAndSdkStub(page, login.accessToken);
    await page.goto('/register/verify-identity');

    await page.getByLabel('Số CCCD/CMND').fill(MOCK_VNPT_IDENTITY.id);
    await page.getByRole('checkbox', { name: /Tôi đã đọc và đồng ý/ }).check();

    const sessionPromise = page.waitForResponse(
      (res) => res.url().endsWith('/api/v1/ekyc/sessions') && res.request().method() === 'POST',
    );
    await page.getByRole('button', { name: 'Đồng ý và tiếp tục' }).click();
    const sessionResponse = await sessionPromise;
    expect(sessionResponse.status(), await sessionResponse.text()).toBe(201);
    const session = (await sessionResponse.json()) as CreateSessionResponse;
    expect(session.status).toBe('INITIATED');
    expect(session.proxyBasePath).toMatch(/^\/api\/v1\/ekyc\/proxy\/\d+\/[A-Za-z0-9_-]+$/);

    // The stub SDK exposes the documented end-of-flow callback once launch() runs.
    await page.waitForFunction(
      () =>
        typeof (window as unknown as Record<string, unknown>).__ekycOnEndFlow === 'function',
    );
    await uploadDocumentEvidence(page, session.proxyBasePath);

    const finalizePromise = page.waitForResponse(
      (res) =>
        res.url().endsWith(`/api/v1/ekyc/sessions/${session.sessionId}/finalize`) &&
        res.request().method() === 'POST',
    );
    await page.evaluate(() => {
      const w = window as unknown as { __ekycOnEndFlow?: (result: unknown) => void };
      if (typeof w.__ekycOnEndFlow !== 'function') throw new Error('eKYC SDK stub not launched');
      w.__ekycOnEndFlow({});
    });

    const finalizeResponse = await finalizePromise;
    expect(finalizeResponse.status(), await finalizeResponse.text()).toBe(200);
    const finalize = (await finalizeResponse.json()) as FinalizeResponse;
    expect(finalize.status).toBe('VERIFIED');
    expect(finalize.failureCode).toBeNull();
    expect(finalize.accountActivated).toBe(true);
    expect(finalize.activationOutcome).toBe('NEW_IDENTITY_ACTIVATED');

    const resultRegion = page.getByRole('region', { name: 'Kết quả xác minh' });
    await expect(resultRegion).toContainText('Tài khoản đã được kích hoạt');
    await expect(resultRegion).toContainText(
      'Vui lòng đăng nhập lại bằng email và mật khẩu đã đăng ký',
    );

    // Every upstream call went to the local mock — never api.idg.vnpt.vn.
    expect(mock.calls).toContain('/file-service/v1/addFile');
    expect(mock.calls).toContain('/ai/v1/web/ocr/id/front');
    expect(mock.calls).toContain('/ai/v1/web/card/liveness');

    // Activation is real: the same credentials now yield a full session.
    const activeLogin = await loginThroughApi(page, accountEmail, password);
    expect(activeLogin.requiresEkycVerification).toBe(false);
    expect(activeLogin.refreshToken).not.toBe('');
  });

  test('mocked VNPT OCR mismatch → finalize REJECTED with OCR_MISMATCH', async ({ page }) => {
    const login = await loginThroughApi(page, accountEmail, password);
    expect(login.requiresEkycVerification).toBe(false);

    await installRegistrationSessionAndSdkStub(page, login.accessToken);
    await page.goto('/register/verify-identity');

    // Declared CCCD intentionally differs from the mock OCR id (012345678901).
    await page.getByLabel('Số CCCD/CMND').fill('099999999999');
    await page.getByRole('checkbox', { name: /Tôi đã đọc và đồng ý/ }).check();

    const sessionPromise = page.waitForResponse(
      (res) => res.url().endsWith('/api/v1/ekyc/sessions') && res.request().method() === 'POST',
    );
    await page.getByRole('button', { name: 'Đồng ý và tiếp tục' }).click();
    const sessionResponse = await sessionPromise;
    expect(sessionResponse.status(), await sessionResponse.text()).toBe(201);
    const session = (await sessionResponse.json()) as CreateSessionResponse;

    await page.waitForFunction(
      () =>
        typeof (window as unknown as Record<string, unknown>).__ekycOnEndFlow === 'function',
    );
    await uploadDocumentEvidence(page, session.proxyBasePath);

    const finalizePromise = page.waitForResponse(
      (res) =>
        res.url().endsWith(`/api/v1/ekyc/sessions/${session.sessionId}/finalize`) &&
        res.request().method() === 'POST',
    );
    await page.evaluate(() => {
      const w = window as unknown as { __ekycOnEndFlow?: (result: unknown) => void };
      if (typeof w.__ekycOnEndFlow !== 'function') throw new Error('eKYC SDK stub not launched');
      w.__ekycOnEndFlow({});
    });

    const finalizeResponse = await finalizePromise;
    expect(finalizeResponse.status(), await finalizeResponse.text()).toBe(200);
    const finalize = (await finalizeResponse.json()) as FinalizeResponse;
    expect(finalize.status).toBe('REJECTED');
    expect(finalize.failureCode).toBe('OCR_MISMATCH');
    expect(finalize.failureReason).toContain('không khớp');

    const resultRegion = page.getByRole('region', { name: 'Kết quả xác minh' });
    await expect(resultRegion).toContainText('Chưa thể xác minh danh tính');
    await expect(resultRegion).toContainText(
      'Thông tin trên giấy tờ không khớp với thông tin đăng ký',
    );
    // OCR_MISMATCH is not retriable → no "Thử lại" button.
    await expect(resultRegion.getByRole('button', { name: 'Thử lại' })).toHaveCount(0);
  });

  test('daily session quota → QUOTA_EXHAUSTED error state', async ({ page }) => {
    const login = await loginThroughApi(page, accountEmail, password);

    // Tests 2 and 3 created one session each. One more reaches the default quota of 3/day;
    // the next (UI) attempt must be refused with 429 QUOTA_EXHAUSTED.
    const third = await page.request.post(`${API_URL}/api/v1/ekyc/sessions`, {
      headers: { Authorization: `Bearer ${login.accessToken}` },
      data: {
        consentVersion: 'ekyc-consent-v1',
        consentAccepted: true,
        identityCard: MOCK_VNPT_IDENTITY.id,
      },
    });
    expect(third.status(), await third.text()).toBe(201);

    await installRegistrationSessionAndSdkStub(page, login.accessToken);
    await page.goto('/register/verify-identity');
    await page.getByLabel('Số CCCD/CMND').fill(MOCK_VNPT_IDENTITY.id);
    await page.getByRole('checkbox', { name: /Tôi đã đọc và đồng ý/ }).check();

    const quotaPromise = page.waitForResponse(
      (res) => res.url().endsWith('/api/v1/ekyc/sessions') && res.request().method() === 'POST',
    );
    await page.getByRole('button', { name: 'Đồng ý và tiếp tục' }).click();
    const quotaResponse = await quotaPromise;
    expect(quotaResponse.status(), await quotaResponse.text()).toBe(429);
    const problem = (await quotaResponse.json()) as { code?: string; detail?: string };
    expect(problem.code).toBe('QUOTA_EXHAUSTED');
    expect(problem.detail).toContain('Đã vượt giới hạn số phiên xác minh danh tính trong ngày');

    await expect(page.getByRole('region', { name: 'Lỗi xác minh' })).toContainText(
      'Đã vượt giới hạn số phiên xác minh danh tính trong ngày',
    );
    await expect(page.getByRole('button', { name: 'Thử lại' })).toBeVisible();
  });
});

async function loginThroughApi(page: Page, email: string, password: string): Promise<LoginResponse> {
  const response = await page.request.post(`${API_URL}/api/v1/auth/login`, {
    data: { email, password },
  });
  if (!response.ok()) {
    throw new Error(`Login failed (${response.status()}): ${await response.text()}`);
  }
  return (await response.json()) as LoginResponse;
}

/**
 * Seeds only the registration-scope access token (no refresh) — exactly what /auth/verify-otp
 * hands the PENDING user — and replaces the camera-based VNPT SDK with a launch stub.
 */
async function installRegistrationSessionAndSdkStub(page: Page, accessToken: string) {
  await page.addInitScript((token: string) => {
    localStorage.setItem('medflow.access_token', token);
    // Remove any full-session artefact left by an earlier login in the same context.
    localStorage.removeItem('medflow.refresh_token');

    const w = window as unknown as Record<string, unknown>;
    w.SDK = {
      launch: (config: unknown) => {
        const callbacks = config as { CALL_BACK_END_FLOW?: (result: unknown) => void };
        w.__ekycOnEndFlow = callbacks.CALL_BACK_END_FLOW;
      },
    };
    w.FaceVNPTBrowserSDK = {};
  }, accessToken);
}

async function uploadDocumentEvidence(page: Page, proxyBasePath: string): Promise<void> {
  const upload = await page.request.post(
    `${API_URL}${proxyBasePath}/file-service/v1/addFile`,
    { data: 'e2e-fake-image-bytes', headers: { 'Content-Type': 'text/plain' } },
  );
  expect(upload.status(), await upload.text()).toBe(200);

  const ocr = await page.request.post(`${API_URL}${proxyBasePath}/ai/v1/web/ocr/id/front`, {
    data: { img_front: MOCK_DOCUMENT_HASH, client_session: 'e2e' },
  });
  expect(ocr.status(), await ocr.text()).toBe(200);

  const liveness = await page.request.post(`${API_URL}${proxyBasePath}/ai/v1/web/card/liveness`, {
    data: { img: MOCK_DOCUMENT_HASH },
  });
  expect(liveness.status(), await liveness.text()).toBe(200);
}

/** Simulated OTP delivery: point the pending REGISTER_EMAIL challenge at the known code. */
async function rewritePendingRegisterOtp(
  pool: Pool,
  email: string,
  otp: string,
): Promise<void> {
  const secretHash = createHmac('sha256', OTP_SECRET).update(otp).digest('hex');

  for (let attempt = 0; attempt < 20; attempt += 1) {
    const result = await pool.query(
      `UPDATE auth_verification_challenges
          SET secret_hash = $1
        WHERE id = (
          SELECT c.id
            FROM auth_verification_challenges c
            JOIN users u ON u.id = c.user_id
           WHERE u.email = $2
             AND c.purpose = 'REGISTER_EMAIL'
             AND c.status = 'PENDING'
           ORDER BY c.id DESC
           LIMIT 1
        )`,
      [secretHash, email],
    );
    if (result.rowCount === 1) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }

  throw new Error(`No PENDING REGISTER_EMAIL challenge found for ${email}`);
}

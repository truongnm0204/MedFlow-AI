import { expect, test, type Page } from '@playwright/test';

/**
 * DEMO-12 — L3 family member (người thân) by CCCD: pending redaction, staff verification,
 * booking availability, and cross-account isolation.
 *
 * Flow under test (all against real endpoints):
 *   1. patient01 adds a brand-new CCCD through the UI → create response is redacted and the card
 *      shows "Chờ xác minh"; the patient is NOT bookable yet.
 *   2. patient02 cannot see patient01's member (404). Then patient02 adds the SAME CCCD — the
 *      response stays structurally identical and never reveals the stored person's name/DOB;
 *      the list masks the member as "Hồ sơ chờ xác minh".
 *   3. reception01 verifies the family link via the real staff endpoint
 *      (POST /reception/patient-identity-claims/family-links/{owner}:{member}/verify) — the
 *      DB is never hand-edited to fake verification; the service decides.
 *   4. patient01's list now shows a verified, bookable member and the booking page offers them
 *      under the "Hồ sơ người thăm khám" radiogroup.
 *
 * The family verification is NOT eKYC: the product model lets staff verify a pending family link
 * directly after reception review (PatientIdentityClaimService.VerifyFamilyLinkAsync).
 */

const API_URL = (process.env.E2E_API_URL ?? 'http://localhost:5168').replace(/\/+$/, '');
const DEMO_PASSWORD = 'Demo@12345';

const PATIENT01_EMAIL = 'patient01@medflow.test';
const PATIENT02_EMAIL = 'patient02@medflow.test';
const RECEPTION_EMAIL = 'reception01@medflow.test';

const MEMBER_NAME = 'Nguyễn Văn Con';
const MEMBER_DOB = '15/08/2018';
const MEMBER_CCCD = '011111111111';
const MEMBER_ADDRESS = 'Số 12 phố E2E, Hà Nội';

// patient02's fabricated input — must be echoed back, never replaced by stored data.
const IMPOSTOR_NAME = 'Trần Thị Giả';
const IMPOSTOR_DOB = '01/01/2000';

const E2E_SERVICE_ID = '1';

interface LoginResponse {
  accessToken: string;
  refreshToken: string;
  requiresEkycVerification?: boolean;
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

interface FamilyMemberResponse {
  id: string;
  memberPatientId: number;
  fullName: string;
  relationship: string;
  patientCode: string | null;
  subStatus: string;
  isPrimaryAccount: boolean;
  birthDate: string | null;
  age: number | null;
  gender: string | null;
  identificationNo: string | null;
  isIdentityVerified: boolean;
  phone: string | null;
  email: string | null;
  address: string | null;
  emergencyPhone: string | null;
  permissions: {
    canManage: boolean;
    canBookAppointments: boolean;
    canViewMedicalRecords: boolean;
    relationshipStatus: string;
  };
}

interface ServiceShiftsResponse {
  profiles: Array<{ id: string; fullName: string; relationshipLabel: string; patientCode?: string }>;
}

test.describe.configure({ mode: 'serial' });

test.describe('DEMO-12 — L3 family member by CCCD', () => {
  let memberPatientId = 0;
  let ownerPatientId = 0;

  test('BUG: add-family modal is taller than a 1280×720 viewport → submit unreachable', async ({
    page,
  }) => {
    // BUG: Modal (shared/ui/modal.tsx) centers a panel taller than the viewport over a fixed
    // overlay and locks body scroll (overflow: hidden). On a standard 1280×720 laptop the panel is
    // clipped top and bottom, and the "Thêm người thân" submit button is outside the viewport and
    // cannot be scrolled into view — the add flow is unusable without browser zoom.
    // Expected failure documents the product bug; the flow tests below use a taller viewport.
    test.fail(true, 'BUG: modal submit outside viewport at 1280x720');

    await loginAs(page, PATIENT01_EMAIL);
    await page.goto('/family');
    await page.getByRole('button', { name: /Thêm người thân mới/ }).click();

    const dialog = page.getByRole('dialog');
    const submit = dialog.getByRole('button', { name: 'Thêm người thân', exact: true });
    await expect(submit).toBeInViewport({ timeout: 5_000 });
  });

  test('patient01 adds a family member by CCCD → "Chờ xác minh" and redacted create response', async ({
    page,
  }) => {
    // Workaround for the BUG above: give the modal enough viewport height to be fully interactive.
    // This changes only the test browser, not the page.
    await page.setViewportSize({ width: 1280, height: 2200 });

    await loginAs(page, PATIENT01_EMAIL);
    await page.goto('/family');
    await expect(
      page.getByRole('heading', { name: 'Quản lý Hồ sơ Người thân trong Gia đình' }),
    ).toBeVisible();

    await page.getByRole('button', { name: /Thêm người thân mới/ }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('heading', { name: 'Thêm Hồ sơ Người thân' })).toBeVisible();

    await dialog.getByPlaceholder('VD: NGUYỄN VĂN B').fill(MEMBER_NAME);
    await dialog.locator('select').selectOption('Con trai');
    await dialog.getByPlaceholder('15/08/2018').fill(MEMBER_DOB);
    await dialog.getByPlaceholder('VD: 001218... (nếu có)').fill(MEMBER_CCCD);
    await dialog.locator('#add-family-address').fill(MEMBER_ADDRESS);

    const createPromise = page.waitForResponse(
      (res) =>
        res.url().endsWith('/api/v1/patients/me/family-members') &&
        res.request().method() === 'POST',
    );
    await dialog.getByRole('button', { name: 'Thêm người thân', exact: true }).click();
    const createResponse = await createPromise;
    expect(createResponse.status(), await createResponse.text()).toBe(201);
    const created = (await createResponse.json()) as FamilyMemberResponse;

    memberPatientId = created.memberPatientId;
    expect(memberPatientId).toBeGreaterThan(0);

    // Anti-enumeration: the POST never reveals a patient code or the CCCD, even for the owner's
    // own input, and never grants rights before verification.
    expect(created.identificationNo).toBe('Chưa cập nhật CCCD');
    expect(created.patientCode).toBeNull();
    expect(created.isIdentityVerified).toBe(false);
    expect(created.permissions.relationshipStatus).toBe('PENDING');
    expect(created.permissions.canBookAppointments).toBe(false);
    expect(created.permissions.canViewMedicalRecords).toBe(false);
    expect(created.phone).toBeNull();
    expect(created.email).toBeNull();
    expect(created.address).toBeNull();

    // UI reflects the pending state after the list refetch.
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByRole('link', { name: MEMBER_NAME, exact: true })).toBeVisible();
    await expect(page.getByText('Chờ xác minh', { exact: true })).toBeVisible();

    // Not bookable while pending.
    const shiftsBefore = await fetchServiceShifts(page, PATIENT01_EMAIL);
    expect(shiftsBefore.profiles.map((p) => p.id)).not.toContain(String(memberPatientId));
  });

  test('patient02 cannot view the member (404); same CCCD stays uniformly redacted', async ({
    page,
  }) => {
    // Identify patient01's own record id for the later staff verify composite key.
    const patient01 = await loginThroughApi(page, PATIENT01_EMAIL);
    const list01 = await fetchFamilyList(page, patient01.accessToken);
    const self = list01.find((m) => m.isPrimaryAccount);
    expect(self).toBeTruthy();
    ownerPatientId = self!.memberPatientId;
    expect(ownerPatientId).toBeGreaterThan(0);

    // Cross-account isolation before patient02 has any link of their own.
    const patient02 = await loginThroughApi(page, PATIENT02_EMAIL);
    const forbidden = await page.request.get(
      `${API_URL}/api/v1/patients/me/family-members/${memberPatientId}`,
      { headers: { Authorization: `Bearer ${patient02.accessToken}` } },
    );
    expect(forbidden.status(), await forbidden.text()).toBe(404);

    await loginAs(page, PATIENT02_EMAIL);
    await page.goto(`/family/${memberPatientId}`);
    await expect(
      page.getByRole('heading', { name: 'Không tìm thấy hồ sơ người thân' }),
    ).toBeVisible();

    // patient02 links the SAME CCCD with fabricated demographics.
    const createResponse = await page.request.post(
      `${API_URL}/api/v1/patients/me/family-members`,
      {
        headers: { Authorization: `Bearer ${patient02.accessToken}` },
        data: {
          fullName: IMPOSTOR_NAME,
          relationship: 'Mẹ ruột',
          gender: 'Nữ',
          birthDate: IMPOSTOR_DOB,
          identificationNo: MEMBER_CCCD,
          nationality: 'Việt Nam',
          address: MEMBER_ADDRESS,
        },
      },
    );
    expect(createResponse.status(), await createResponse.text()).toBe(201);
    const created = (await createResponse.json()) as FamilyMemberResponse;

    // Uniform shape + redaction: no patient code / CCCD / permissions, even though the patient
    // already exists and belongs to patient01's family.
    expect(Object.keys(created).sort()).toEqual(
      [
        'id',
        'memberPatientId',
        'fullName',
        'relationship',
        'relationshipBadgeColor',
        'patientCode',
        'subStatus',
        'isPrimaryAccount',
        'avatarUrl',
        'birthDate',
        'age',
        'gender',
        'nationality',
        'identificationNo',
        'identityIssueDate',
        'identityIssuePlace',
        'isIdentityVerified',
        'phone',
        'email',
        'address',
        'guardian',
        'emergencyContactName',
        'emergencyContactRelation',
        'emergencyPhone',
        'latestVisit',
        'followUpSchedule',
        'servicePackage',
        'clinicalNotes',
        'hasActiveAppointment',
        'activeAppointmentDetails',
        'outpatientVisitsCount',
        'activePrescriptionsCount',
        'vitals',
        'permissions',
      ].sort(),
    );
    expect(created.memberPatientId).toBe(memberPatientId);
    expect(created.fullName).toBe(IMPOSTOR_NAME); // echoed requester input
    expect(created.birthDate).toBe(IMPOSTOR_DOB);
    expect(created.identificationNo).toBe('Chưa cập nhật CCCD');
    expect(created.patientCode).toBeNull();
    expect(created.isIdentityVerified).toBe(false);
    expect(created.permissions.relationshipStatus).toBe('PENDING');
    expect(created.permissions.canBookAppointments).toBe(false);
    // Never the stored person's real data.
    expect(created.fullName).not.toBe(MEMBER_NAME);
    expect(created.birthDate).not.toBe(MEMBER_DOB);

    // List view masks the existing person for a different account.
    const list02 = await fetchFamilyList(page, patient02.accessToken);
    const masked = list02.find((m) => m.memberPatientId === memberPatientId);
    expect(masked).toBeTruthy();
    expect(masked!.fullName).toBe('Hồ sơ chờ xác minh');
    expect(masked!.birthDate).toBeNull();
    expect(masked!.age).toBeNull();
    expect(masked!.gender).toBeNull();
    expect(masked!.patientCode).toBeNull();
    expect(JSON.stringify(list02)).not.toContain(MEMBER_NAME);
    expect(JSON.stringify(list02)).not.toContain(MEMBER_DOB);
  });

  test('reception verifies the link → verified profile appears under "Hồ sơ người thăm khám"', async ({
    page,
  }) => {
    const reception = await loginThroughApi(page, RECEPTION_EMAIL);
    const verifyResponse = await page.request.post(
      `${API_URL}/api/v1/reception/patient-identity-claims/family-links/${ownerPatientId}:${memberPatientId}/verify`,
      { headers: { Authorization: `Bearer ${reception.accessToken}` } },
    );
    expect(verifyResponse.status(), await verifyResponse.text()).toBe(200);
    const verified = (await verifyResponse.json()) as {
      ownerPatientId: number;
      memberPatientId: number;
      verificationStatus: string;
      verificationMethod: string;
    };
    expect(verified.ownerPatientId).toBe(ownerPatientId);
    expect(verified.memberPatientId).toBe(memberPatientId);
    expect(verified.verificationStatus).toBe('VERIFIED');
    expect(verified.verificationMethod).toBe('STAFF');

    // patient01 now sees the member as verified/bookable (masked CCCD, no plaintext).
    const patient01 = await loginThroughApi(page, PATIENT01_EMAIL);
    const list01 = await fetchFamilyList(page, patient01.accessToken);
    const member = list01.find((m) => m.memberPatientId === memberPatientId);
    expect(member).toBeTruthy();
    expect(member!.fullName).toBe(MEMBER_NAME);
    expect(member!.isIdentityVerified).toBe(true);
    expect(member!.identificationNo).toBe('****** (Đã xác thực CCCD)');
    expect(member!.patientCode).not.toBeNull();
    expect(member!.permissions.relationshipStatus).toBe('VERIFIED');
    expect(member!.permissions.canBookAppointments).toBe(true);

    // Booking API now offers the member as a booking profile.
    const shiftsAfter = await fetchServiceShifts(page, PATIENT01_EMAIL);
    const profile = shiftsAfter.profiles.find((p) => p.id === String(memberPatientId));
    expect(profile).toBeTruthy();
    expect(profile!.fullName).toBe(MEMBER_NAME);

    // ... and so does the UI radiogroup.
    await loginAs(page, PATIENT01_EMAIL);
    await page.goto(`/services/${E2E_SERVICE_ID}/booking?patientId=${memberPatientId}`);
    const profileGroup = page.getByRole('radiogroup', { name: 'Hồ sơ người thăm khám' });
    await expect(profileGroup).toBeVisible();
    const memberRadio = profileGroup.getByRole('radio', { name: new RegExp(MEMBER_NAME) });
    await expect(memberRadio).toBeVisible();
    await memberRadio.click();
    await expect(memberRadio).toHaveAttribute('aria-checked', 'true');

    // patient02 still only has a PENDING placeholder — no PII leak after verification.
    const patient02 = await loginThroughApi(page, PATIENT02_EMAIL);
    const list02 = await fetchFamilyList(page, patient02.accessToken);
    const stillMasked = list02.find((m) => m.memberPatientId === memberPatientId);
    expect(stillMasked!.fullName).toBe('Hồ sơ chờ xác minh');
    expect(stillMasked!.birthDate).toBeNull();
    expect(JSON.stringify(list02)).not.toContain(MEMBER_NAME);
  });
});

async function loginThroughApi(page: Page, email: string): Promise<LoginResponse> {
  const response = await page.request.post(`${API_URL}/api/v1/auth/login`, {
    data: { email, password: DEMO_PASSWORD },
  });
  if (!response.ok()) {
    throw new Error(`Login ${email} failed (${response.status()}): ${await response.text()}`);
  }
  return (await response.json()) as LoginResponse;
}

async function fetchFamilyList(page: Page, accessToken: string): Promise<FamilyMemberResponse[]> {
  const response = await page.request.get(`${API_URL}/api/v1/patients/me/family-members`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  expect(response.status(), await response.text()).toBe(200);
  return (await response.json()) as FamilyMemberResponse[];
}

async function fetchServiceShifts(page: Page, email: string): Promise<ServiceShiftsResponse> {
  const login = await loginThroughApi(page, email);
  const response = await page.request.get(`${API_URL}/api/v1/appointments/service-shifts`, {
    headers: { Authorization: `Bearer ${login.accessToken}` },
    params: { serviceId: E2E_SERVICE_ID },
  });
  expect(response.status(), await response.text()).toBe(200);
  return (await response.json()) as ServiceShiftsResponse;
}

/** Logs in through the API and seeds the localStorage shape the app expects. */
async function loginAs(page: Page, email: string): Promise<void> {
  const tokens = await loginThroughApi(page, email);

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
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      user: tokens.user,
    },
  );
}

import { createHash } from 'node:crypto';

import { expect, test, type APIRequestContext } from '@playwright/test';
import type { Pool } from 'pg';

import { closeE2EPool, createE2EPool } from '../fixtures/db';

/**
 * EKYC-identity — Business Baseline V1 criteria 49-53 (identity verification at the counter).
 *
 * VNPT eKYC is AUTO-DONE per owner decision: this spec NEVER calls the real VNPT API.
 *
 * Where the VNPT boundary is (read from the backend source):
 *   - POST /api/v1/reception/ekyc/patients/{id}/sessions (EkycReceptionController ->
 *     EkycSessionService.CreateReceptionAsync) is pure DB work: permission + staff check, patient
 *     eligibility, consent, declared-CCCD HMAC/dedupe, quota, then one INITIATED
 *     `ekyc_verification_sessions` row. It makes NO upstream call, so criteria 50/51/53 can be
 *     asserted end-to-end here.
 *   - Everything AFTER INITIATED needs VNPT: capture steps travel through the transparent proxy
 *     (ANY /api/v1/ekyc/proxy/{sessionId}/{proxyToken}/{**path}) and
 *     POST /api/v1/ekyc/sessions/{id}/finalize verifies VNPT signed evidence + `Ekyc:PublicKeyCa`
 *     before it may write `patients.identity_status = VERIFIED`. That part is out of scope; this
 *     spec asserts sessions stay INITIATED, `ekyc_proxy_call_logs` stays empty for them, and no
 *     patient is ever flipped to VERIFIED (staff can never set VERIFIED directly — no such path).
 *   - Criterion 52 uses the NON-VNPT verification path that really exists: staff verification of a
 *     pending patient_family_links row
 *     (POST /api/v1/reception/patient-identity-claims/family-links/{owner}:{member}/verify).
 *     It does not fabricate anything in DB — the product writes it — and it must land on the
 *     correct patient pair only.
 */

const API_URL = (process.env.E2E_API_URL ?? 'http://localhost:5168').replace(/\/+$/, '');
const DEMO_PASSWORD = 'Demo@12345';

// Ekyc:ConsentVersion in appsettings.json.
const CONSENT_VERSION = 'ekyc-consent-v1';

const RECEPTION01_EMAIL = 'reception01@medflow.test'; // users.id = 5, staff.id = 3, hospital 1
const RECEPTION02_EMAIL = 'reception02@medflow.test'; // users.id = 6, staff.id = 4, hospital 1
const PATIENT01_EMAIL = 'patient01@medflow.test'; // users.id = 1, patients.id = 1

const PATIENT01_ID = 1;
const RECEPTION01_USER_ID = 5;

// Distinct 12-digit CCCDs per criterion: the service HMACs the declared number and rejects a
// number already attached to another patient profile (dedupe matrix).
const CARD_REGISTERED_PATIENT = '079200000050';
const CARD_WALKIN_PATIENT = '079200000051';
const CARD_FAMILY_MEMBER = '079200000052';
const CARD_PERMISSION_PROOF = '079200000053';
const CARD_SELF_PATIENT = '079200000054';

const BACKEND_FORBIDDEN_MESSAGE = 'Bạn không có quyền xác minh danh tính bệnh nhân.';
const BACKEND_SELF_VERIFY_MESSAGE =
  'Không thể tự xác minh danh tính cho hồ sơ gắn với chính tài khoản đang thao tác.';

interface LoginResponse {
  accessToken: string;
  user: { id: number; email: string; roles: string[] };
}

interface CreateSessionResponse {
  sessionId: string;
  proxyBasePath: string;
  status: string;
  expiresAt: string;
}

interface SessionStatusResponse {
  sessionId: string;
  status: string;
  verificationMode: string;
  purpose: string;
  bindingState: string;
  attemptCount: number;
  expiresAt: string;
  expired: boolean;
  failureReason: string | null;
  createdAt: string;
}

interface CreateUnverifiedResponse {
  patientId: number;
  patientCode: string;
  fullName: string;
  identityStatus: string;
  unverifiedReason: string;
}

interface FamilyMemberResponse {
  memberPatientId: number;
  fullName: string;
  isIdentityVerified: boolean;
  permissions: {
    relationshipStatus: string;
    canBookAppointments: boolean;
  };
}

interface VerifyFamilyLinkResponse {
  ownerPatientId: number;
  memberPatientId: number;
  verificationStatus: string;
  verificationMethod: string;
  verifiedByStaffId: number | null;
  verifiedAt: string;
}

interface ProblemDetailsBody {
  status: number;
  title: string;
  detail: string;
  code?: string;
}

interface PgError {
  code?: string;
  constraint?: string;
}

interface SessionRow {
  id: string;
  user_id: string | null;
  patient_id: string | null;
  status: string;
  verification_mode: string;
  purpose: string;
  performed_by: string | null;
  declared_identification_hmac: string | null;
  identification_hmac: string | null;
  proxy_token_hash: string | null;
  binding_state: string;
  ttl_minutes: number;
}

interface FamilyLinkRow {
  owner_patient_id: string;
  member_patient_id: string;
  verification_status: string;
  verification_method: string | null;
  verified_by_staff_id: string | null;
  verified_at: Date | null;
}

test.describe.configure({ mode: 'serial' });

test.describe('EKYC-identity — eKYC at reception (criteria 49-53)', () => {
  let pool: Pool;
  let reception01: string;
  let reception02: string;
  let patient01: string;

  test.beforeAll(async ({ request }) => {
    pool = createE2EPool();
    reception01 = (await apiLogin(request, RECEPTION01_EMAIL)).accessToken;
    reception02 = (await apiLogin(request, RECEPTION02_EMAIL)).accessToken;
    patient01 = (await apiLogin(request, PATIENT01_EMAIL)).accessToken;
  });

  test.afterAll(async () => {
    // Safety net: if a permission test crashed, restore the RECEPTION grant (migration 033).
    await restoreIdentityVerifyGrant(pool);
    await closeE2EPool(pool);
  });

  test('EKYC::self-verify-skip — patient self-eKYC needs real VNPT capture (criterion 49)', async () => {
    // SKIP (documented): a patient self-eKYC session (POST /api/v1/ekyc/sessions) can be created
    // without VNPT, but proving the criterion means driving the capture steps through
    // /api/v1/ekyc/proxy/** and finalizing on VNPT signed evidence — the real VNPT API is
    // auto-done per owner decision and must not be called from E2E.
    test.skip(
      true,
      'Criterion 49 (patient self-eKYC): requires real VNPT eKYC capture + signed evidence; VNPT is auto-done/out of scope. Stays SKIP in COVERAGE.md.',
    );
  });

  test('EKYC::assist-session — reception creates an assisted session for a registered patient (criterion 50)', async ({
    request,
  }) => {
    // Patient 1 (patient01) is a registered patient, ACTIVE and UNVERIFIED. Reception cannot ask
    // the patient to self-verify (no smartphone/at-counter assistance), so staff drives the same
    // engine for that profile.
    const response = await createAssistedSession(request, reception01, PATIENT01_ID, {
      identityCard: CARD_REGISTERED_PATIENT,
    });
    expect(response.status(), await response.text()).toBe(201);

    const created = (await response.json()) as CreateSessionResponse;
    expect(created.status).toBe('INITIATED');
    expect(created.sessionId).toMatch(/^\d+$/);

    // Capability token appears exactly once, in the create response (ADR 0067).
    const proxy = /^\/api\/v1\/ekyc\/proxy\/(\d+)\/([A-Za-z0-9_-]{32,})$/.exec(created.proxyBasePath);
    expect(proxy, `unexpected proxyBasePath: ${created.proxyBasePath}`).toBeTruthy();
    expect(proxy![1]).toBe(created.sessionId);

    const session = await loadSession(pool, Number(created.sessionId));
    expect(session).toBeTruthy();
    expect(Number(session!.patient_id)).toBe(PATIENT01_ID);
    expect(Number(session!.user_id)).toBe(1);
    expect(Number(session!.performed_by)).toBe(RECEPTION01_USER_ID);
    expect(session!.verification_mode).toBe('RECEPTION_ASSISTED');
    expect(session!.purpose).toBe('PATIENT_PROFILE');
    expect(session!.status).toBe('INITIATED');
    expect(session!.binding_state).toBe('PENDING');
    expect(session!.ttl_minutes).toBe(15); // Ekyc:SessionTtlMinutes

    // Plaintext CCCD never stored; declared value is HMAC-only.
    expect(session!.declared_identification_hmac).toBeTruthy();
    expect(session!.declared_identification_hmac).not.toContain(CARD_REGISTERED_PATIENT);
    expect(session!.identification_hmac).toBeNull();

    // Token is stored hash-only (sha256 hex), never plaintext.
    expect(session!.proxy_token_hash).toBe(
      createHash('sha256').update(proxy![2], 'utf8').digest('hex'),
    );

    // No VNPT call happened: creation is DB-only and the proxy log for this session stays empty.
    expect(await countProxyCalls(pool, Number(created.sessionId))).toBe(0);

    // Session state machine is queryable by the reception operator (GET status).
    const statusResponse = await request.get(
      `${API_URL}/api/v1/reception/ekyc/sessions/${created.sessionId}`,
      { headers: { Authorization: `Bearer ${reception01}` } },
    );
    expect(statusResponse.status(), await statusResponse.text()).toBe(200);
    const status = (await statusResponse.json()) as SessionStatusResponse;
    expect(status.sessionId).toBe(created.sessionId);
    expect(status.status).toBe('INITIATED');
    expect(status.verificationMode).toBe('RECEPTION_ASSISTED');
    expect(status.purpose).toBe('PATIENT_PROFILE');
    expect(status.bindingState).toBe('PENDING');
    expect(status.attemptCount).toBe(0);
    expect(status.expired).toBe(false);
    expect(status.failureReason).toBeNull();

    // Reception-assisted work is audited against the patient.
    const audits = await pool.query<{ action: string; entity_id: string | null }>(
      `SELECT action, entity_id
         FROM audit_logs
        WHERE actor_user_id = $1
          AND action IN ('EKYC_SESSION_CREATED', 'RECEPTION_EKYC_ASSISTED')
        ORDER BY id DESC
        LIMIT 2`,
      [RECEPTION01_USER_ID],
    );
    expect(audits.rows.map((r) => r.action).sort()).toEqual([
      'EKYC_SESSION_CREATED',
      'RECEPTION_EKYC_ASSISTED',
    ]);
    const assistedAudit = audits.rows.find((r) => r.action === 'RECEPTION_EKYC_ASSISTED');
    expect(assistedAudit!.entity_id).toBe(String(PATIENT01_ID));

    // Creating a session never verifies the patient: only a VNPT-backed finalize may do that.
    expect(await patientIdentityStatus(pool, PATIENT01_ID)).toBe('UNVERIFIED');

    // A different staff operator cannot read this session (operator ownership is enforced).
    const otherOperator = await request.get(
      `${API_URL}/api/v1/reception/ekyc/sessions/${created.sessionId}`,
      { headers: { Authorization: `Bearer ${reception02}` } },
    );
    expect(otherOperator.status(), await otherOperator.text()).toBe(404);
  });

  test('EKYC::walkin-assist — reception assists a walk-in patient with no user account (criterion 51)', async ({
    request,
  }) => {
    // Walk-in intake without eKYC (owner-approved exception): creates a patient profile with NO
    // linked user account (patients.user_id IS NULL). DP-13: identity verification is not
    // dependent on an account existing.
    const intake = await request.post(
      `${API_URL}/api/v1/reception/ekyc/patients/unverified`,
      {
        headers: { Authorization: `Bearer ${reception01}` },
        data: {
          fullName: 'Lê Văn Vãng Lai',
          dateOfBirth: '1994-09-09',
          gender: 'MALE',
          phone: '0912000051',
          identityCard: CARD_WALKIN_PATIENT,
          reason: 'CONSENT_DECLINED',
          note: 'E2E walk-in without a user account',
        },
      },
    );
    expect(intake.status(), await intake.text()).toBe(201);
    const walkin = (await intake.json()) as CreateUnverifiedResponse;
    expect(walkin.patientId).toBeGreaterThan(0);
    expect(walkin.identityStatus).toBe('UNVERIFIED');

    const profile = await pool.query<{ user_id: string | null; status: string }>(
      `SELECT user_id, status FROM patients WHERE id = $1`,
      [walkin.patientId],
    );
    expect(profile.rowCount).toBe(1);
    expect(profile.rows[0].user_id).toBeNull();
    expect(profile.rows[0].status).toBe('ACTIVE');

    // No IdentityCard needed here: the intake stored the declared CCCD's HMAC on the profile, and
    // the service falls back to it — the assistant verifies the same person who was registered.
    const response = await createAssistedSession(request, reception01, walkin.patientId);
    expect(response.status(), await response.text()).toBe(201);
    const created = (await response.json()) as CreateSessionResponse;
    expect(created.status).toBe('INITIATED');

    const session = await loadSession(pool, Number(created.sessionId));
    expect(session).toBeTruthy();
    expect(Number(session!.patient_id)).toBe(walkin.patientId);
    // The engine's subject is the patient, but this profile has no account — allowed (DP-13).
    expect(session!.user_id).toBeNull();
    expect(Number(session!.performed_by)).toBe(RECEPTION01_USER_ID);
    expect(session!.verification_mode).toBe('RECEPTION_ASSISTED');
    expect(session!.purpose).toBe('PATIENT_PROFILE');
    expect(session!.declared_identification_hmac).toBeTruthy();
    expect(await countProxyCalls(pool, Number(created.sessionId))).toBe(0);

    const statusResponse = await request.get(
      `${API_URL}/api/v1/reception/ekyc/sessions/${created.sessionId}`,
      { headers: { Authorization: `Bearer ${reception01}` } },
    );
    expect(statusResponse.status(), await statusResponse.text()).toBe(200);
    const walkinStatus = (await statusResponse.json()) as SessionStatusResponse;
    expect(walkinStatus.status).toBe('INITIATED');

    // Still no account was invented, and the profile is still unverified.
    const after = await pool.query<{ user_id: string | null; identity_status: string }>(
      `SELECT user_id, identity_status FROM patients WHERE id = $1`,
      [walkin.patientId],
    );
    expect(after.rows[0].user_id).toBeNull();
    expect(after.rows[0].identity_status).toBe('UNVERIFIED');
  });

  test('EKYC::verify-persists-profile — verification result lands on the correct patient pair only (criterion 52)', async ({
    request,
  }) => {
    // The non-VNPT verification path that exists in the product: staff verifies a pending family
    // link at the counter. The link is the identity artifact; a successful eKYC finalize is the
    // only path that may flip patients.identity_status (VNPT, out of scope).
    const create = await request.post(`${API_URL}/api/v1/patients/me/family-members`, {
      headers: { Authorization: `Bearer ${patient01}` },
      data: {
        fullName: 'Nguyễn Thị Xác Minh',
        relationship: 'Con gái',
        gender: 'Nữ',
        birthDate: '12/03/2015',
        identificationNo: CARD_FAMILY_MEMBER,
        nationality: 'Việt Nam',
        address: 'Số 12 phố E2E, Hà Nội',
      },
    });
    expect(create.status(), await create.text()).toBe(201);
    const member = (await create.json()) as FamilyMemberResponse;
    const memberId = member.memberPatientId;
    expect(memberId).toBeGreaterThan(0);
    expect(member.permissions.relationshipStatus).toBe('PENDING');

    const ownerId = PATIENT01_ID;
    const linksBefore = await loadAllLinks(pool);
    const targetBefore = linksBefore.find(
      (l) => Number(l.owner_patient_id) === ownerId && Number(l.member_patient_id) === memberId,
    );
    expect(targetBefore, 'pending link was not created').toBeTruthy();
    expect(targetBefore!.verification_status).toBe('PENDING');
    expect(targetBefore!.verified_at).toBeNull();

    const memberIdentityBefore = await patientIdentityStatus(pool, memberId);

    const verify = await request.post(
      `${API_URL}/api/v1/reception/patient-identity-claims/family-links/${ownerId}:${memberId}/verify`,
      { headers: { Authorization: `Bearer ${reception01}` }, data: {} },
    );
    expect(verify.status(), await verify.text()).toBe(200);
    const verified = (await verify.json()) as VerifyFamilyLinkResponse;

    // Right patient pair, right method, right verifier, fresh timestamp.
    expect(verified.ownerPatientId).toBe(ownerId);
    expect(verified.memberPatientId).toBe(memberId);
    expect(verified.verificationStatus).toBe('VERIFIED');
    expect(verified.verificationMethod).toBe('STAFF');
    expect(verified.verifiedByStaffId).toBe(3); // staff.id of reception01, not the booker
    const verifiedAt = new Date(verified.verifiedAt);
    expect(Number.isNaN(verifiedAt.getTime())).toBe(false);

    // DB: the result is attached to (owner, member) — not to the booker's profile, not to another
    // member, not to a different link.
    const target = (
      await pool.query<FamilyLinkRow>(
        `SELECT owner_patient_id, member_patient_id, verification_status, verification_method,
                verified_by_staff_id, verified_at
           FROM patient_family_links
          WHERE owner_patient_id = $1 AND member_patient_id = $2`,
        [ownerId, memberId],
      )
    ).rows;
    expect(target).toHaveLength(1);
    expect(target[0].verification_status).toBe('VERIFIED');
    expect(target[0].verification_method).toBe('STAFF');
    expect(Number(target[0].verified_by_staff_id)).toBe(3);
    expect(target[0].verified_at).not.toBeNull();

    // No other link moved: everything captured before the verify is byte-identical afterwards,
    // except the single target row.
    const linksAfter = await loadAllLinks(pool);
    expect(linksAfter).toHaveLength(linksBefore.length);
    for (const before of linksBefore) {
      const isTarget =
        Number(before.owner_patient_id) === ownerId &&
        Number(before.member_patient_id) === memberId;
      const after = linksAfter.find(
        (l) =>
          Number(l.owner_patient_id) === Number(before.owner_patient_id) &&
          Number(l.member_patient_id) === Number(before.member_patient_id),
      );
      expect(after, `link ${before.owner_patient_id}:${before.member_patient_id} disappeared`).toBeTruthy();
      if (!isTarget) {
        expect(after, `link ${before.owner_patient_id}:${before.member_patient_id} was modified`).toEqual(
          before,
        );
      }
    }

    // Member linkage is unique: only one link row carries this member.
    const memberLinks = await pool.query<{ c: string }>(
      `SELECT COUNT(*)::text AS c FROM patient_family_links WHERE member_patient_id = $1`,
      [memberId],
    );
    expect(Number(memberLinks.rows[0].c)).toBe(1);

    // Staff verification of a family link is NOT patient identity verification — only a VNPT
    // finalize may flip identity_status, so it must stay UNVERIFIED.
    expect(await patientIdentityStatus(pool, memberId)).toBe(memberIdentityBefore);
    expect(memberIdentityBefore).toBe('UNVERIFIED');
    expect(await patientIdentityStatus(pool, ownerId)).toBe('UNVERIFIED');

    // Audit row names the exact pair and the staff verifier.
    const audit = await pool.query<{ change_data: { ownerPatientId: number; memberPatientId: number; verifiedByStaffId: number } }>(
      `SELECT change_data
         FROM audit_logs
        WHERE action = 'PATIENT_FAMILY_LINK_VERIFIED'
          AND entity_id = $1
        ORDER BY id DESC
        LIMIT 1`,
      [`${ownerId}:${memberId}`],
    );
    expect(audit.rowCount).toBe(1);
    expect(audit.rows[0].change_data.ownerPatientId).toBe(ownerId);
    expect(audit.rows[0].change_data.memberPatientId).toBe(memberId);
    expect(audit.rows[0].change_data.verifiedByStaffId).toBe(3);

    // End-to-end persistence: the owner now sees the member as verified/bookable.
    const list = await request.get(`${API_URL}/api/v1/patients/me/family-members`, {
      headers: { Authorization: `Bearer ${patient01}` },
    });
    expect(list.status(), await list.text()).toBe(200);
    const rows = (await list.json()) as FamilyMemberResponse[];
    const persisted = rows.find((r) => r.memberPatientId === memberId);
    expect(persisted).toBeTruthy();
    expect(persisted!.isIdentityVerified).toBe(true);
    expect(persisted!.permissions.relationshipStatus).toBe('VERIFIED');
    expect(persisted!.permissions.canBookAppointments).toBe(true);

    // A closed link cannot be verified twice.
    const again = await request.post(
      `${API_URL}/api/v1/reception/patient-identity-claims/family-links/${ownerId}:${memberId}/verify`,
      { headers: { Authorization: `Bearer ${reception01}` }, data: {} },
    );
    expect(again.status(), await again.text()).toBe(409);

    // Unknown patient pair is a 404, never a silent write.
    const unknown = await request.post(
      `${API_URL}/api/v1/reception/patient-identity-claims/family-links/${ownerId}:999999/verify`,
      { headers: { Authorization: `Bearer ${reception01}` }, data: {} },
    );
    expect(unknown.status(), await unknown.text()).toBe(404);
  });

  test('EKYC::permission-and-not-self (a) — missing PATIENT_IDENTITY_VERIFY is 403 at the permission layer (criterion 53)', async ({
    request,
  }) => {
    // Layer 1 ([Authorize(Roles=RECEPTION,...)]) passes because reception01 keeps the RECEPTION
    // role; layer 2 (EkycStaffAuthority) must reject without PATIENT_IDENTITY_VERIFY.
    const permissionId = await identityVerifyPermissionId(pool);
    await pool.query(
      `DELETE FROM role_permissions
        WHERE role_id = (SELECT id FROM roles WHERE code = 'RECEPTION')
          AND permission_id = $1`,
      [permissionId],
    );

    try {
      const denied = await createAssistedSession(request, reception01, PATIENT01_ID, {
        identityCard: CARD_REGISTERED_PATIENT,
      });
      expect(denied.status(), await denied.text()).toBe(403);
      const body = (await denied.json()) as ProblemDetailsBody;
      expect(body.detail).toBe(BACKEND_FORBIDDEN_MESSAGE);
    } finally {
      await restoreIdentityVerifyGrant(pool);
    }

    // Same operator, permission restored: the 403 was the permission gate, not a coincidence.
    const allowed = await createAssistedSession(request, reception01, 4, {
      identityCard: CARD_PERMISSION_PROOF,
    });
    expect(allowed.status(), await allowed.text()).toBe(201);
  });

  test('EKYC::permission-and-not-self (b) — the verifier must differ from the verified patient (criterion 53)', async ({
    request,
  }) => {
    // A staff member who is also a patient (staff profile linked to the same user account as a
    // patient profile). reception01 (users.id=5) is the subject; reception02 (users.id=6) is the
    // operator.
    const inserted = await pool.query<{ id: string }>(
      `INSERT INTO patients (patient_code, user_id, full_name, date_of_birth, gender, status, identity_status)
       VALUES ($1, $2, $3, '1990-01-01', 'MALE', 'ACTIVE', 'UNVERIFIED')
       RETURNING id`,
      [`PAT-E2E-EKYC-${Date.now().toString(36).toUpperCase()}`, RECEPTION01_USER_ID, 'Lễ Tân Lê Lan'],
    );
    const selfPatientId = Number(inserted.rows[0].id);

    // Verifier != verified: a different staff member may start the session.
    const other = await createAssistedSession(request, reception02, selfPatientId, {
      identityCard: CARD_SELF_PATIENT,
    });
    expect(other.status(), await other.text()).toBe(201);
    const created = (await other.json()) as CreateSessionResponse;
    const session = await loadSession(pool, Number(created.sessionId));
    expect(Number(session!.user_id)).toBe(RECEPTION01_USER_ID);
    expect(Number(session!.performed_by)).toBe(6); // reception02, never the subject

    // Self-verification at the counter is blocked before anything is written.
    const selfAttempt = await createAssistedSession(request, reception01, selfPatientId, {
      identityCard: CARD_SELF_PATIENT,
    });
    expect(selfAttempt.status(), await selfAttempt.text()).toBe(403);
    const selfBody = (await selfAttempt.json()) as ProblemDetailsBody;
    expect(selfBody.detail).toBe(BACKEND_SELF_VERIFY_MESSAGE);

    const count = await pool.query<{ c: string }>(
      `SELECT COUNT(*)::text AS c FROM ekyc_verification_sessions WHERE patient_id = $1`,
      [selfPatientId],
    );
    expect(Number(count.rows[0].c)).toBe(1); // the blocked attempt wrote nothing

    // Defense in depth: the DB refuses the same self-verification shape too.
    let dbError: PgError | null = null;
    try {
      await pool.query(
        `INSERT INTO ekyc_verification_sessions
           (user_id, patient_id, status, verification_mode, purpose, performed_by, expires_at)
         VALUES ($1, $2, 'INITIATED', 'RECEPTION_ASSISTED', 'PATIENT_PROFILE', $1,
                 (now() AT TIME ZONE 'Asia/Ho_Chi_Minh') + interval '15 minutes')`,
        [RECEPTION01_USER_ID, selfPatientId],
      );
    } catch (error) {
      dbError = error as PgError;
    }
    expect(dbError?.code).toBe('23514');
    expect(dbError?.constraint).toBe('chk_ekyc_performed_by_consistency');
  });
});

// ---------------------------------------------------------------------------
// API helpers
// ---------------------------------------------------------------------------

async function apiLogin(request: APIRequestContext, email: string): Promise<LoginResponse> {
  const response = await request.post(`${API_URL}/api/v1/auth/login`, {
    data: { email, password: DEMO_PASSWORD },
  });
  if (!response.ok()) {
    throw new Error(`Login ${email} failed (${response.status()}): ${await response.text()}`);
  }
  return (await response.json()) as LoginResponse;
}

async function createAssistedSession(
  request: APIRequestContext,
  accessToken: string,
  patientId: number,
  options: { identityCard?: string } = {},
) {
  return request.post(`${API_URL}/api/v1/reception/ekyc/patients/${patientId}/sessions`, {
    headers: { Authorization: `Bearer ${accessToken}` },
    data: {
      consentAccepted: true,
      consentVersion: CONSENT_VERSION,
      ...(options.identityCard ? { identityCard: options.identityCard } : {}),
    },
  });
}

// ---------------------------------------------------------------------------
// DB helpers (setup/verification only; database must end in _e2e)
// ---------------------------------------------------------------------------

async function loadSession(pool: Pool, sessionId: number): Promise<SessionRow | null> {
  const result = await pool.query<SessionRow>(
    `SELECT id, user_id, patient_id, status, verification_mode, purpose, performed_by,
            declared_identification_hmac, identification_hmac, proxy_token_hash, binding_state,
            (EXTRACT(EPOCH FROM (expires_at - created_at)) / 60)::int AS ttl_minutes
       FROM ekyc_verification_sessions
      WHERE id = $1`,
    [sessionId],
  );
  return result.rows[0] ?? null;
}

async function countProxyCalls(pool: Pool, sessionId: number): Promise<number> {
  const result = await pool.query<{ c: string }>(
    `SELECT COUNT(*)::text AS c FROM ekyc_proxy_call_logs WHERE session_id = $1`,
    [sessionId],
  );
  return Number(result.rows[0].c);
}

async function patientIdentityStatus(pool: Pool, patientId: number): Promise<string> {
  const result = await pool.query<{ identity_status: string }>(
    `SELECT identity_status FROM patients WHERE id = $1`,
    [patientId],
  );
  expect(result.rowCount).toBe(1);
  return result.rows[0].identity_status;
}

async function loadAllLinks(pool: Pool): Promise<FamilyLinkRow[]> {
  const result = await pool.query<FamilyLinkRow>(
    `SELECT owner_patient_id, member_patient_id, verification_status, verification_method,
            verified_by_staff_id, verified_at
       FROM patient_family_links
      ORDER BY owner_patient_id, member_patient_id`,
  );
  return result.rows;
}

async function identityVerifyPermissionId(pool: Pool): Promise<number> {
  const result = await pool.query<{ id: string }>(
    `SELECT id FROM permissions WHERE code = 'PATIENT_IDENTITY_VERIFY'`,
  );
  expect(result.rowCount).toBe(1);
  return Number(result.rows[0].id);
}

/** Restores the RECEPTION grant from migration 033 (idempotent, safe after a crashed test). */
async function restoreIdentityVerifyGrant(pool: Pool): Promise<void> {
  await pool.query(
    `INSERT INTO role_permissions (role_id, permission_id)
     SELECT r.id, p.id
       FROM roles r
       CROSS JOIN permissions p
      WHERE p.code = 'PATIENT_IDENTITY_VERIFY'
        AND r.code = 'RECEPTION'
     ON CONFLICT DO NOTHING`,
  );
}

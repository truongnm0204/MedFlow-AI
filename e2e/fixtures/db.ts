import { Pool, type PoolClient } from 'pg';

/**
 * Direct PostgreSQL access for test *setup/teardown* only.
 *
 * Deliberately narrow:
 *  - connects to `medflow_e2e` (or another name ending in `_e2e`) and refuses anything else;
 *  - never touches `medflow_db`, `medflow_dev` or `medflow_test`;
 *  - payment is simulated here instead of going through SePay/VietQR.
 *
 * The UI is always asserted after a reload/refetch; realtime push is not trusted.
 */

const E2E_DB_SUFFIX = /^[A-Za-z0-9_]+_e2e$/;

export interface E2EDbConfig {
  host: string;
  port: number;
  database: string;
  user: string;
  password: string;
}

export interface MarkFeePaidOptions {
  /** `visits.visit_code` (e.g. `VIS-202611-0001`) or numeric visit id as string. */
  visitCode: string;
  /** Optional subset of `visit_charges.id`; default = all ACTIVE unpaid charges of the visit. */
  chargeIds?: number[];
  /** Optional stable code; a unique code is generated otherwise. */
  paymentCode?: string;
}

export interface MarkFeePaidResult {
  visitId: number;
  /** `null` when every charge was already PAID (idempotent no-op). */
  paymentId: number | null;
  amount: number;
  chargeIds: number[];
}

export function resolveE2EDbConfig(): E2EDbConfig {
  const database = (process.env.E2E_DB_NAME ?? 'medflow_e2e').trim();

  if (!E2E_DB_SUFFIX.test(database)) {
    throw new Error(
      `Refusing to use database "${database}". E2E fixtures only connect to a *_e2e database ` +
        `(expected "medflow_e2e"); never medflow_db/medflow_dev.`,
    );
  }

  return {
    host: process.env.E2E_DB_HOST ?? 'localhost',
    port: Number(process.env.E2E_DB_PORT ?? 5433),
    database,
    user: process.env.E2E_DB_USER ?? 'postgres',
    password: process.env.E2E_DB_PASSWORD ?? 'medflow_dev',
  };
}

export function createE2EPool(): Pool {
  const cfg = resolveE2EDbConfig();
  return new Pool({
    host: cfg.host,
    port: cfg.port,
    database: cfg.database,
    user: cfg.user,
    password: cfg.password,
    max: 2,
  });
}

export async function closeE2EPool(pool: Pool): Promise<void> {
  await pool.end();
}

/**
 * Marks every ACTIVE, still-unpaid charge of a visit as settled by inserting one grouped
 * `payment_scope = 'ALLOCATED'` payment plus one PAID allocation per charge.
 *
 * Why this shape:
 *  - `payment_method = 'CASH'` would require `collected_by_staff_id` + `idempotency_key`;
 *  - grouped ALLOCATED payments are the same ledger shape the real grouped VietQR/cash flow
 *    produces, and `VisitChargeAssessor` derives "PAID" from PAID allocations;
 *  - `ux_payment_allocations_one_paid_per_charge` makes a rerun safe (no second PAID row).
 *
 * NOT a substitute for a real payment test: it bypasses SePay entirely.
 */
export async function markFeePaid(
  pool: Pool,
  options: MarkFeePaidOptions,
): Promise<MarkFeePaidResult> {
  const visitIdentifier = options.visitCode?.trim();
  if (!visitIdentifier) throw new Error('markFeePaid: visitCode is required.');

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const visit = await client.query<{ id: string }>(
      `SELECT id FROM visits WHERE visit_code = $1 OR id::text = $1 LIMIT 1`,
      [visitIdentifier],
    );

    if (visit.rowCount !== 1) {
      throw new Error(`markFeePaid: visit "${visitIdentifier}" not found.`);
    }

    const visitId = Number(visit.rows[0].id);
    const chargeIds = options.chargeIds ?? null;

    const charges = await client.query<{ id: string; unit_price: string | null }>(
      `SELECT vc.id, vc.unit_price
         FROM visit_charges vc
        WHERE vc.visit_id = $1
          AND vc.status = 'ACTIVE'
          AND ($2::bigint[] IS NULL OR vc.id = ANY($2::bigint[]))
          AND NOT EXISTS (
                SELECT 1
                  FROM payment_allocations pa
                 WHERE pa.visit_charge_id = vc.id
                   AND upper(btrim(pa.status)) = 'PAID'
              )
        ORDER BY vc.id`,
      [visitId, chargeIds],
    );

    if (charges.rowCount === 0) {
      await client.query('COMMIT');
      return { visitId, paymentId: null, amount: 0, chargeIds: [] };
    }

    const rows = charges.rows.map((row) => ({
      id: Number(row.id),
      amount: Number(row.unit_price ?? 0),
    }));

    if (rows.some((row) => !Number.isFinite(row.amount) || row.amount < 0)) {
      throw new Error(`markFeePaid: invalid unit_price for visit ${visitIdentifier}.`);
    }

    const total = rows.reduce((sum, row) => sum + row.amount, 0);
    const paymentCode =
      options.paymentCode ??
      `PT-E2E-${Date.now().toString(36).toUpperCase()}-${Math.floor(Math.random() * 1e4)
        .toString()
        .padStart(4, '0')}`;

    const payment = await client.query<{ id: string }>(
      `INSERT INTO payments
         (payment_code, visit_id, amount, status, paid_at, created_at, payment_scope, external_reference)
       VALUES
         ($1, $2, $3, 'PAID',
          (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'),
          (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'),
          'ALLOCATED', $4)
       RETURNING id`,
      [paymentCode, visitId, total, `E2E-DB-${paymentCode}`],
    );

    const paymentId = Number(payment.rows[0].id);
    await insertPaidAllocations(client, paymentId, visitId, rows);

    await client.query('COMMIT');
    return { visitId, paymentId, amount: total, chargeIds: rows.map((row) => row.id) };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function insertPaidAllocations(
  client: PoolClient,
  paymentId: number,
  visitId: number,
  rows: Array<{ id: number; amount: number }>,
): Promise<void> {
  for (const row of rows) {
    await client.query(
      `INSERT INTO payment_allocations
         (payment_id, visit_charge_id, visit_id, allocated_amount, status)
       VALUES ($1, $2, $3, $4, 'PAID')`,
      [paymentId, row.id, visitId, row.amount],
    );
  }
}

export interface MarkFamilyMemberVerifiedOptions {
  /** `patients.id` of the account that owns the family list (e.g. patient01). */
  ownerPatientId: number;
  /** `patients.id` of the linked member (create response `memberPatientId`). */
  memberPatientId: number;
  /** Optional staff id for the audit column; NULL is allowed by the schema. */
  staffId?: number | null;
}

/**
 * SIMULATED family-link verification for E2E setup ONLY.
 *
 * This bypasses the reception/staff verification workflow and writes `patient_family_links`
 * directly as VERIFIED/STAFF, which is exactly what `PatientAccessScope` checks before exposing a
 * member as bookable or ủy quyền PHI. It exists because DEMO-12 must assert the post-verification
 * booking UI without driving the eKYC/staff workflow (out of scope, external VNPT).
 *
 * Clearly NOT a substitute for testing verification itself: the link is forced, not verified.
 * Only call with a pool created by {@link createE2EPool} (database must end in `_e2e`).
 */
export async function markFamilyMemberVerified(
  pool: Pool,
  options: MarkFamilyMemberVerifiedOptions,
): Promise<void> {
  const { ownerPatientId, memberPatientId, staffId = null } = options;
  if (!Number.isInteger(ownerPatientId) || ownerPatientId <= 0) {
    throw new Error('markFamilyMemberVerified: ownerPatientId must be a positive integer.');
  }
  if (!Number.isInteger(memberPatientId) || memberPatientId <= 0) {
    throw new Error('markFamilyMemberVerified: memberPatientId must be a positive integer.');
  }

  const result = await pool.query(
    `UPDATE patient_family_links
        SET verification_status = 'VERIFIED',
            verification_method = 'STAFF',
            verified_by_staff_id = $3,
            verified_at = (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'),
            legacy_access_until = NULL
      WHERE owner_patient_id = $1
        AND member_patient_id = $2
        AND revoked_at IS NULL`,
    [ownerPatientId, memberPatientId, staffId],
  );

  if (result.rowCount !== 1) {
    throw new Error(
      `markFamilyMemberVerified: expected 1 active link for owner ${ownerPatientId} / member ` +
        `${memberPatientId}, updated ${result.rowCount ?? 0}.`,
    );
  }
}

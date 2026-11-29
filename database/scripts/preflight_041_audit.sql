-- Preflight (read-only) for migration 041 — administrative check-out (#876).
-- Run before applying 041; nothing here mutates data.

-- 1. Columns should be absent before the migration.
SELECT column_name
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name = 'visits'
  AND column_name LIKE 'administrative%';

-- 2. Clinically completed visits that would become check-out candidates (PENDING by default).
SELECT "status" AS visit_status, COUNT(*) AS rows
FROM "visits"
WHERE "completed_at" IS NOT NULL
GROUP BY 1
ORDER BY 2 DESC;

-- 3. Outstanding unpaid ACTIVE charges by visit (visibility only; no debt is moved by this migration).
SELECT COUNT(DISTINCT vc."visit_id") AS visits_with_unpaid_active_charges
FROM "visit_charges" vc
WHERE vc."status" = 'ACTIVE'
  AND vc."payment_requirement" = 'REQUIRED'
  AND vc."unit_price" > 0;

-- 4. Permission catalog collision check.
SELECT "code" FROM "permissions" WHERE "code" = 'VISIT_ADMIN_CHECKOUT';

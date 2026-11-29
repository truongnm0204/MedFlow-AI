-- Preflight (read-only) for migration 040 — payment exceptions (#872).
-- Run before applying 040; nothing here mutates data.

-- 1. Table should not exist yet (or be empty if re-running an earlier 040 shape).
SELECT to_regclass('public.payment_exceptions') AS existing_table;

-- 2. Source rows that already look like financial anomalies (must remain untouched by the migration).
SELECT
  p."status" AS payment_status,
  pge."outcome" AS gateway_outcome,
  COUNT(*) AS rows
FROM "payment_gateway_events" pge
LEFT JOIN "payments" p ON p."id" = pge."payment_id"
WHERE pge."outcome" IN ('DUPLICATE_RECONCILE', 'CANCELLED_REFUND_PENDING', 'OVERPAID')
GROUP BY 1, 2
ORDER BY 3 DESC;

-- 3. Cancelled/refund-pending charges with a paid allocation (manual refund candidates).
SELECT vc."status" AS charge_status, COUNT(*) AS rows
FROM "visit_charges" vc
WHERE vc."status" IN ('PAID_NOT_PERFORMED', 'CANCELLED_REFUND_PENDING')
GROUP BY 1;

-- 4. Permission catalog collision check.
SELECT "code" FROM "permissions" WHERE "code" = 'PAYMENT_EXCEPTION_RESOLVE';

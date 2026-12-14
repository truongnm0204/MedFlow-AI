-- Migration 067: Backfill MEDICINE visit_charges & PAID allocations for historical dispensed seed prescriptions (Issue #1072).
--
-- Problem: Seed 003_v41_priority1_seed.sql created RX-202610-0001..0010 as DISPENSED
-- (medication_dispenses.status = 'COMPLETED') before migration 035 added MEDICINE visit_charges.
-- Opening any of those orders on /pharmacy/dispense-workbench causes PrescriptionPaymentSummaryReader
-- to classify them as UNPRICED ("Chưa có giá — báo bộ phận bảng giá") even when medicine_prices
-- already has an effective price.
--
-- Scope: Idempotent backfill restricted to historical dispensed seed prescriptions (RX-202610-00%)
-- that already have an effective price in medicine_prices. Never touches active/unpriced orders.
--
-- ROLLBACK:
--   DELETE FROM "payment_allocations" pa
--   USING "payments" p
--   WHERE pa."payment_id" = p."id"
--     AND p."idempotency_key" LIKE 'seed-rx-med-pay-%';
--   DELETE FROM "payments" WHERE "idempotency_key" LIKE 'seed-rx-med-pay-%';
--   DELETE FROM "visit_charges" vc
--   USING "prescriptions" p
--   WHERE vc."prescription_id" = p."id"
--     AND p."prescription_code" LIKE 'RX-202610-00%'
--     AND vc."charge_type" = 'MEDICINE';

BEGIN;

SET LOCAL lock_timeout = '10s';

-- 1. Backfill one MEDICINE visit_charge per prescription_item for dispensed seed prescriptions.
INSERT INTO "visit_charges" (
  "visit_id",
  "service_id",
  "diagnostic_order_id",
  "unit_price",
  "payment_requirement",
  "charge_type",
  "status",
  "created_at",
  "prescription_id",
  "prescription_item_id",
  "medicine_id",
  "quantity",
  "medicine_unit_price"
)
SELECT
  p."visit_id",
  NULL,
  NULL,
  ROUND(mp."price_amount" * pi."prescribed_quantity", 2),
  'REQUIRED',
  'MEDICINE',
  'ACTIVE',
  COALESCE(p."issued_at", p."created_at"),
  p."id",
  pi."id",
  pi."medicine_id",
  pi."prescribed_quantity",
  mp."price_amount"
FROM "prescriptions" p
JOIN "prescription_items" pi
  ON pi."prescription_id" = p."id"
JOIN "medicines" m
  ON m."id" = pi."medicine_id"
CROSS JOIN LATERAL (
  SELECT mp_inner."price_amount"
  FROM "medicine_prices" mp_inner
  WHERE mp_inner."medicine_id" = pi."medicine_id"
    AND (m."hospital_id" IS NULL OR mp_inner."hospital_id" = m."hospital_id")
    AND (mp_inner."effective_to" IS NULL OR mp_inner."effective_to" > COALESCE(p."issued_at", p."created_at"))
  ORDER BY
    (mp_inner."effective_from" <= COALESCE(p."issued_at", p."created_at")) DESC,
    mp_inner."effective_from" DESC,
    mp_inner."id" DESC
  LIMIT 1
) mp
WHERE p."prescription_code" LIKE 'RX-202610-00%'
  AND upper(btrim(coalesce(p."status", ''))) = 'DISPENSED'
  AND p."visit_id" IS NOT NULL
  AND pi."medicine_id" IS NOT NULL
  AND pi."prescribed_quantity" IS NOT NULL
  AND pi."prescribed_quantity" > 0
  AND NOT EXISTS (
    SELECT 1
    FROM "visit_charges" existing
    WHERE existing."prescription_item_id" = pi."id"
  )
ON CONFLICT DO NOTHING;

-- 2. Backfill one PAID ALLOCATED payment per dispensed seed prescription whose MEDICINE charges lack PAID allocation.
INSERT INTO "payments" (
  "payment_code",
  "visit_id",
  "amount",
  "status",
  "paid_at",
  "created_at",
  "visit_charge_id",
  "payment_scope",
  "payment_method",
  "collected_by_staff_id",
  "idempotency_key"
)
SELECT
  'PAY-RX-' || lpad(p."id"::text, 4, '0'),
  p."visit_id",
  SUM(COALESCE(vc."unit_price", 0)),
  'PAID',
  COALESCE(MAX(md."dispensed_at"), p."issued_at", p."created_at"),
  COALESCE(p."issued_at", p."created_at"),
  NULL,
  'ALLOCATED',
  'CASH',
  COALESCE(MAX(md."dispensed_by_staff_id"), (SELECT s."id" FROM "staff" s ORDER BY s."id" LIMIT 1)),
  'seed-rx-med-pay-' || p."id"::text
FROM "prescriptions" p
JOIN "visit_charges" vc
  ON vc."prescription_id" = p."id"
 AND vc."visit_id" = p."visit_id"
 AND vc."charge_type" = 'MEDICINE'
 AND vc."status" = 'ACTIVE'
LEFT JOIN "medication_dispenses" md
  ON md."prescription_id" = p."id"
 AND upper(btrim(coalesce(md."status", ''))) = 'COMPLETED'
WHERE p."prescription_code" LIKE 'RX-202610-00%'
  AND upper(btrim(coalesce(p."status", ''))) = 'DISPENSED'
  AND NOT EXISTS (
    SELECT 1
    FROM "payment_allocations" pa
    WHERE pa."visit_charge_id" = vc."id"
      AND upper(btrim(coalesce(pa."status", ''))) = 'PAID'
  )
GROUP BY p."id", p."visit_id", p."issued_at", p."created_at"
HAVING SUM(COALESCE(vc."unit_price", 0)) >= 0
ON CONFLICT DO NOTHING;

-- 3. Allocate each backfilled MEDICINE charge to its PAID seed payment.
INSERT INTO "payment_allocations" (
  "payment_id",
  "visit_charge_id",
  "visit_id",
  "allocated_amount",
  "status",
  "created_at"
)
SELECT
  pay."id",
  vc."id",
  vc."visit_id",
  COALESCE(vc."unit_price", 0),
  'PAID',
  COALESCE(pay."paid_at", pay."created_at")
FROM "prescriptions" p
JOIN "visit_charges" vc
  ON vc."prescription_id" = p."id"
 AND vc."visit_id" = p."visit_id"
 AND vc."charge_type" = 'MEDICINE'
 AND vc."status" = 'ACTIVE'
JOIN "payments" pay
  ON pay."idempotency_key" = 'seed-rx-med-pay-' || p."id"::text
 AND pay."visit_id" = vc."visit_id"
WHERE p."prescription_code" LIKE 'RX-202610-00%'
  AND upper(btrim(coalesce(p."status", ''))) = 'DISPENSED'
  AND NOT EXISTS (
    SELECT 1
    FROM "payment_allocations" pa
    WHERE pa."visit_charge_id" = vc."id"
      AND upper(btrim(coalesce(pa."status", ''))) = 'PAID'
  )
ON CONFLICT DO NOTHING;

COMMIT;

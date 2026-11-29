-- Migration 043: Doctor leave / Visit Purpose / status mapping (G6 #878, BF-01 + BF-05)
--
-- 1. visits.visit_purpose (FIRST_VISIT, FOLLOW_UP, HEALTH_CHECKUP, CONSULTATION)
--    + visits.follow_up_of_visit_id (traceability; Follow-up stays a new Visit).
-- 2. Normalize legacy diagnostic_orders.priority aliases and constrain to NORMAL/URGENT/STAT.
--    EMERGENCY is removed from outpatient/diagnostic priority handling (owner 7a: not emergency priority).
-- 3. Defensive normalization of queue_entries.manual_priority (migration 011 already constrains it).
--
-- Idempotent: guarded ADD COLUMN / constraint / index; safe to re-run.
-- ROLLBACK:
--   ALTER TABLE "visits" DROP CONSTRAINT IF EXISTS "chk_visits_visit_purpose";
--   ALTER TABLE "visits" DROP CONSTRAINT IF EXISTS "fk_visits_follow_up_of_visit";
--   DROP INDEX IF EXISTS "ix_visits_follow_up_of_visit";
--   ALTER TABLE "visits" DROP COLUMN IF EXISTS "follow_up_of_visit_id";
--   ALTER TABLE "visits" DROP COLUMN IF EXISTS "visit_purpose";
--   ALTER TABLE "diagnostic_orders" DROP CONSTRAINT IF EXISTS "chk_diagnostic_orders_priority";
--   (priority data normalization is intentionally not reverted)

BEGIN;

SET LOCAL lock_timeout = '10s';

-- ============================================================================
-- 1. visits.visit_purpose / follow_up_of_visit_id
-- ============================================================================
ALTER TABLE "visits"
  ADD COLUMN IF NOT EXISTS "visit_purpose" varchar(20) NULL,
  ADD COLUMN IF NOT EXISTS "follow_up_of_visit_id" bigint NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'chk_visits_visit_purpose'
      AND conrelid = '"visits"'::regclass
  ) THEN
    ALTER TABLE "visits"
      ADD CONSTRAINT "chk_visits_visit_purpose"
      CHECK (
        "visit_purpose" IS NULL
        OR "visit_purpose" IN ('FIRST_VISIT', 'FOLLOW_UP', 'HEALTH_CHECKUP', 'CONSULTATION')
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'fk_visits_follow_up_of_visit'
      AND conrelid = '"visits"'::regclass
  ) THEN
    ALTER TABLE "visits"
      ADD CONSTRAINT "fk_visits_follow_up_of_visit"
      FOREIGN KEY ("follow_up_of_visit_id") REFERENCES "visits" ("id") ON DELETE SET NULL;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "ix_visits_follow_up_of_visit"
  ON "visits" ("follow_up_of_visit_id");

CREATE INDEX IF NOT EXISTS "ix_visits_patient_purpose_checked_in"
  ON "visits" ("patient_id", "visit_purpose", "checked_in_at" DESC);

-- ============================================================================
-- 2. diagnostic_orders.priority: remove legacy EMERGENCY alias
-- ============================================================================
-- Preflight: only known aliases may be rewritten; unknown priorities abort the migration
-- instead of silently losing clinical intent.
DO $$
DECLARE
  v_unknown bigint := 0;
BEGIN
  SELECT COUNT(*)
  FROM "diagnostic_orders"
  WHERE "priority" IS NOT NULL
    AND upper(btrim("priority")) NOT IN ('NORMAL', 'URGENT', 'STAT', 'EMERGENCY', 'HIGH', 'STANDARD', 'ROUTINE')
  INTO v_unknown;

  IF v_unknown > 0 THEN
    RAISE EXCEPTION 'Migration 043 preflight failed: % diagnostic_orders row(s) have an unknown priority value.', v_unknown;
  END IF;
END $$;

UPDATE "diagnostic_orders"
SET "priority" = CASE upper(btrim("priority"))
    WHEN 'EMERGENCY' THEN 'STAT'
    WHEN 'HIGH' THEN 'URGENT'
    WHEN 'STANDARD' THEN 'NORMAL'
    WHEN 'ROUTINE' THEN 'NORMAL'
    ELSE upper(btrim("priority"))
  END
WHERE "priority" IS NOT NULL
  AND upper(btrim("priority")) IN ('NORMAL', 'URGENT', 'STAT', 'EMERGENCY', 'HIGH', 'STANDARD', 'ROUTINE');

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'chk_diagnostic_orders_priority'
      AND conrelid = '"diagnostic_orders"'::regclass
  ) THEN
    ALTER TABLE "diagnostic_orders"
      ADD CONSTRAINT "chk_diagnostic_orders_priority"
      CHECK ("priority" IS NULL OR "priority" IN ('NORMAL', 'URGENT', 'STAT'));
  END IF;
END $$;

-- ============================================================================
-- 3. queue_entries.manual_priority defensive normalization
--    (to_regclass guard keeps the script runnable on partial schemas)
-- ============================================================================
DO $$
BEGIN
  IF to_regclass('"queue_entries"') IS NOT NULL THEN
    UPDATE "queue_entries"
    SET "manual_priority" = 'NORMAL'
    WHERE "manual_priority" IS NOT NULL
      AND upper(btrim("manual_priority")) NOT IN ('NORMAL', 'ELDERLY', 'PREGNANT');
  END IF;
END $$;

COMMIT;

-- Notes for service logic (NOT executed here):
--   * notifications.notification_type is a free varchar(40); new value APPOINTMENT_SLOT_CLOSED needs no DDL.
--   * Bulk cancel/reschedule audit actions are free text in audit_logs.action.
--   * No new permission: slot-admin permissions (HOSPITAL_CONFIG / VISIT_ASSIGN / QUEUE_MANAGE) are reused.

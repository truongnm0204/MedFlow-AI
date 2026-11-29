-- Migration 041: administrative check-out lifecycle (#876, BR-BF04-14, BF-04 §8, CL-9).
--
-- Owner decision D9 (29/11): administrative check-out is BLOCKED while the visit still has debt,
-- EXCEPT for debt validly moved into the payment-exception process (#872). Clinical Finalize is
-- NEVER blocked: the administrative columns are written only by the check-out API.
--
-- Idempotent: guarded ADD COLUMN / constraint / index.
-- ROLLBACK:
--   ALTER TABLE "visits" DROP CONSTRAINT IF EXISTS "chk_visits_administrative_status";
--   DROP INDEX IF EXISTS "ix_visits_administrative_status_checked_in";
--   ALTER TABLE "visits" DROP COLUMN IF EXISTS "administrative_note",
--     DROP COLUMN IF EXISTS "administrative_checked_out_by_user_id",
--     DROP COLUMN IF EXISTS "administrative_checked_out_at",
--     DROP COLUMN IF EXISTS "administrative_status";

BEGIN;

SET LOCAL lock_timeout = '10s';

-- ============================================================================
-- 1. visits administrative lifecycle
-- ============================================================================
ALTER TABLE "visits"
  ADD COLUMN IF NOT EXISTS "administrative_status" varchar(16) NOT NULL DEFAULT 'PENDING',
  ADD COLUMN IF NOT EXISTS "administrative_checked_out_at" timestamp without time zone NULL,
  ADD COLUMN IF NOT EXISTS "administrative_checked_out_by_user_id" bigint NULL,
  ADD COLUMN IF NOT EXISTS "administrative_note" varchar(500) NULL;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_visits_administrative_status'
                   AND conrelid = '"visits"'::regclass) THEN
    ALTER TABLE "visits"
      ADD CONSTRAINT "chk_visits_administrative_status"
      CHECK ("administrative_status" IN ('PENDING', 'CHECKED_OUT'));
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_visits_administrative_shape'
                   AND conrelid = '"visits"'::regclass) THEN
    ALTER TABLE "visits"
      ADD CONSTRAINT "chk_visits_administrative_shape"
      CHECK (
        ("administrative_status" = 'PENDING' AND "administrative_checked_out_at" IS NULL)
        OR
        ("administrative_status" = 'CHECKED_OUT'
          AND "administrative_checked_out_at" IS NOT NULL
          AND "administrative_checked_out_by_user_id" IS NOT NULL)
      );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_visits_administrative_checked_out_by_user_id'
                   AND conrelid = '"visits"'::regclass) THEN
    ALTER TABLE "visits"
      ADD CONSTRAINT "fk_visits_administrative_checked_out_by_user_id"
      FOREIGN KEY ("administrative_checked_out_by_user_id") REFERENCES "users" ("id") ON DELETE SET NULL;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "ix_visits_administrative_status_checked_in"
  ON "visits" ("administrative_status", "checked_in_at" DESC);

-- ============================================================================
-- 2. Permission VISIT_ADMIN_CHECKOUT
--    Owner ruling (pre-approved): granted in EVERY environment. Reception runs the administrative
--    close-out at the counter; Hospital Admin supervises; SYSTEM_ADMIN keeps the service bypass.
-- ============================================================================
INSERT INTO "permissions" ("code")
VALUES ('VISIT_ADMIN_CHECKOUT')
ON CONFLICT ("code") DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission_id")
SELECT r."id", p."id"
FROM "roles" r
CROSS JOIN "permissions" p
WHERE p."code" = 'VISIT_ADMIN_CHECKOUT'
  AND r."code" IN ('RECEPTION', 'HOSPITAL_ADMIN', 'SYSTEM_ADMIN')
ON CONFLICT DO NOTHING;

COMMIT;

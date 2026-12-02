-- Migration 062: Persist default examination room and work phone on doctors (#954).
-- Idempotent: safe to re-run.

BEGIN;

SET LOCAL lock_timeout = '10s';

ALTER TABLE "doctors"
    ADD COLUMN IF NOT EXISTS "default_room_id" bigint,
    ADD COLUMN IF NOT EXISTS "work_phone" character varying(30);

CREATE INDEX IF NOT EXISTS "ix_doctors_default_room_id"
    ON "doctors" ("default_room_id");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'fk_doctors_default_room_id'
      AND conrelid = '"doctors"'::regclass
  ) THEN
    ALTER TABLE "doctors"
      ADD CONSTRAINT "fk_doctors_default_room_id"
      FOREIGN KEY ("default_room_id") REFERENCES "hospital_rooms" ("id") ON DELETE SET NULL;
  END IF;
END $$;

-- Backfill existing demo doctors' default rooms from their primary examination rooms if unset.
UPDATE "doctors" d
SET "default_room_id" = hr."id"
FROM "hospital_rooms" hr
WHERE d."default_room_id" IS NULL
  AND (
    (d."doctor_code" = 'DOC-001' AND hr."room_code" = 'RM-001' AND hr."hospital_id" = d."hospital_id")
    OR (d."doctor_code" = 'DOC-002' AND hr."room_code" = 'RM-003' AND hr."hospital_id" = d."hospital_id")
    OR (d."doctor_code" = 'DOC-003' AND hr."room_code" = 'RM-002' AND hr."hospital_id" = d."hospital_id")
  );

COMMIT;

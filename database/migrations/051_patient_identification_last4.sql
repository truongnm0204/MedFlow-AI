-- Migration 051: store ONLY the last 4 digits of the patient CCCD/CMND.
--
-- Owner decision 2026-12-02: reception may display "********" + the last 4 digits at check-in.
-- The full plaintext number is never stored. Before this migration patients carried only one-way
-- hashes (identification_hash SHA-256 + identification_hash_hmac), so no tail was available.
--
-- Changes:
--   patients.identification_last4 char(4) NULL
--     - last 4 characters of the canonical (digits-only, 9 or 12 characters) number written from
--       the same normalized value that feeds the existing hashes;
--     - NULL for legacy rows whose plaintext was never captured — never inferred from a hash.
--
-- The hash columns stay untouched so dedupe/search keep working exactly as before.
-- Idempotent: safe to re-run.

BEGIN;

SET LOCAL lock_timeout = '10s';

ALTER TABLE "patients"
  ADD COLUMN IF NOT EXISTS "identification_last4" char(4) NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'chk_patients_identification_last4'
      AND conrelid = '"patients"'::regclass
  ) THEN
    ALTER TABLE "patients"
      ADD CONSTRAINT "chk_patients_identification_last4"
      CHECK ("identification_last4" IS NULL OR "identification_last4" ~ '^[0-9]{4}$');
  END IF;
END $$;

COMMIT;

-- ============================================================================
-- Notes (NOT executed here):
--   - No backfill: a hash cannot be reversed. Rows created before this migration keep
--     identification_last4 NULL until the number is captured again at intake.
--   - identification_hash / identification_hash_hmac remain the dedupe keys; services write the
--     4-digit tail alongside them when the canonical number is available.
--   - Plaintext and the tail must never be written to audit_logs or application logs.
-- ============================================================================

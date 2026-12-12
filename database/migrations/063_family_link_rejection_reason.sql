-- Migration 063: Persist family-link rejection reason on patient_family_links (PR #970 follow-up).
-- Idempotent: safe to re-run.

BEGIN;

SET LOCAL lock_timeout = '10s';

ALTER TABLE "patient_family_links"
    ADD COLUMN IF NOT EXISTS "rejection_reason" character varying(500);

COMMIT;

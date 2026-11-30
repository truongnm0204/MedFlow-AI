-- Migration 045: distinguish owner-created family member profiles from links to existing patients.
--
-- Problem: every PENDING family link was fully redacted in patient-facing responses
-- ("Hồ sơ chờ xác minh", null DOB/gender/code), so an owner who had just typed their child's
-- details in the add-family-member form could not see the data they entered.
--
-- Two cases must be told apart:
--   (a) the member Patient row was created by this owner in the family flow
--       (no demographics match) — the owner may see the identity they entered,
--       while identity verification and every permission stay locked;
--   (b) the link points at a patient that already existed in the hospital
--       (identification hash / demographics match) — full redaction stays.
--
-- No creator column exists on patients/patient_family_links, so the flag lives on the link.
-- Existing rows backfill to false = case (b), preserving today's redacted display.
--
-- 100% idempotent. Never edits rows of other tables.

BEGIN;

SET LOCAL lock_timeout = '10s';

ALTER TABLE "patient_family_links"
  ADD COLUMN IF NOT EXISTS "member_created_by_owner" boolean NOT NULL DEFAULT false;

COMMIT;

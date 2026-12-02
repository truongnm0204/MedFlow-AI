-- Migration 052: default appointment check-in early window policy
-- Reason: reception may check a scheduled appointment in at most N minutes before the slot starts
--   (default 120). Stored under the existing hospital_policies mechanism as
--   APPOINTMENT/checkin_early_minutes {"minutes":120}; the hospital-admin appointment policy screen
--   edits it through PUT /api/v1/admin/appointment-policy.
-- Rule reference: docs/decisions/0070-checkin-early-window.md

BEGIN;

SELECT setval(pg_get_serial_sequence('"hospital_policies"', 'id'),
              (SELECT COALESCE(MAX("id"), 0) FROM "hospital_policies") + 1, false);

INSERT INTO "hospital_policies" ("hospital_id", "queue_service_point_id", "policy_type", "policy_key", "policy_value", "policy_version", "effective_from", "effective_to")
SELECT h."id", NULL, 'APPOINTMENT', 'checkin_early_minutes', '{"minutes":120}'::jsonb, 1, '2026-10-01 00:00:00', NULL
FROM "hospitals" h
WHERE NOT EXISTS (SELECT 1 FROM "hospital_policies" p
                  WHERE p."hospital_id" = h."id" AND p."queue_service_point_id" IS NULL
                    AND p."policy_type" = 'APPOINTMENT' AND p."policy_key" = 'checkin_early_minutes');

COMMIT;

-- Migration 064: Backfill missing queue_service_points for existing ACTIVE hospital_rooms (#972)
-- and normalize any legacy OUTPATIENT room_type rows to EXAMINATION (ADR-0082).
-- Idempotent: safe to re-run.

BEGIN;

SET LOCAL lock_timeout = '10s';

UPDATE "hospital_rooms"
SET "room_type" = 'EXAMINATION'
WHERE UPPER(COALESCE("room_type", '')) = 'OUTPATIENT';

INSERT INTO "queue_service_points" ("hospital_id", "room_id", "doctor_id", "service_id", "point_type", "name", "is_active")
SELECT
    r."hospital_id",
    r."id",
    NULL,
    NULL,
    CASE UPPER(COALESCE(r."room_type", ''))
        WHEN 'DIAGNOSTIC' THEN 'DIAGNOSTIC'
        WHEN 'PHARMACY' THEN 'PHARMACY'
        ELSE 'DOCTOR'
    END,
    r."name",
    TRUE
FROM "hospital_rooms" r
WHERE UPPER(COALESCE(r."status", '')) = 'ACTIVE'
  AND NOT EXISTS (
      SELECT 1
      FROM "queue_service_points" sp
      WHERE sp."room_id" = r."id"
  );

SELECT setval(
    pg_get_serial_sequence('"queue_service_points"', 'id'),
    COALESCE((SELECT MAX("id") FROM "queue_service_points"), 1)
);

COMMIT;

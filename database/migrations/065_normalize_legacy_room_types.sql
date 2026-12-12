-- Migration 065: Normalize every legacy/variant hospital_rooms.room_type to the canonical set
-- (EXAMINATION, DIAGNOSTIC, PHARMACY) following the frontend normalizeRoomType mapping
-- (medflow-ai-frontend/src/features/admin-rooms/api/room.api.ts), and realign
-- queue_service_points.point_type for the affected rooms (ADR-0082, completes #972).
--
-- Mapping (trimmed, case-insensitive):
--   DIAGNOSTIC, PROCEDURAL -> DIAGNOSTIC
--   PHARMACY               -> PHARMACY
--   anything else (OUTPATIENT, '', NULL, unknown, case variants) -> EXAMINATION
--
-- Rationale: legacy rows with OUTPATIENT/PROCEDURAL/empty/NULL or lowercase types fail the
-- EXAMINATION-only validators in DoctorAdminService/ExaminationSlotAdminService, which blocks
-- editing doctors' default rooms and any existing slot bound to such a room. Migration 064 only
-- covered exact-case OUTPATIENT inserts; this migration finishes the cleanup so no slot or
-- doctor default room remains stuck. Idempotent: safe to re-run.

BEGIN;

SET LOCAL lock_timeout = '10s';

-- 1) Normalize room_type for every room whose current value is not already canonical.
UPDATE "hospital_rooms" r
SET "room_type" = CASE
    WHEN UPPER(BTRIM(COALESCE(r."room_type", ''))) IN ('DIAGNOSTIC', 'PROCEDURAL') THEN 'DIAGNOSTIC'
    WHEN UPPER(BTRIM(COALESCE(r."room_type", ''))) = 'PHARMACY' THEN 'PHARMACY'
    ELSE 'EXAMINATION'
END
WHERE COALESCE(r."room_type", '') <> CASE
    WHEN UPPER(BTRIM(COALESCE(r."room_type", ''))) IN ('DIAGNOSTIC', 'PROCEDURAL') THEN 'DIAGNOSTIC'
    WHEN UPPER(BTRIM(COALESCE(r."room_type", ''))) = 'PHARMACY' THEN 'PHARMACY'
    ELSE 'EXAMINATION'
END;

-- 2) Realign point_type of existing queue_service_points bound to those rooms when drifted
--    (mirrors ExaminationRoomService.ResolveQueuePointType). Only points that are not
--    doctor/service-specific are renamed/retyped, matching EnsureRoomServicePointAsync.
UPDATE "queue_service_points" sp
SET "point_type" = CASE UPPER(COALESCE(r."room_type", ''))
        WHEN 'DIAGNOSTIC' THEN 'DIAGNOSTIC'
        WHEN 'PHARMACY' THEN 'PHARMACY'
        ELSE 'DOCTOR'
    END
FROM "hospital_rooms" r
WHERE sp."room_id" = r."id"
  AND sp."doctor_id" IS NULL
  AND sp."service_id" IS NULL
  AND COALESCE(sp."point_type", '') <> CASE UPPER(COALESCE(r."room_type", ''))
        WHEN 'DIAGNOSTIC' THEN 'DIAGNOSTIC'
        WHEN 'PHARMACY' THEN 'PHARMACY'
        ELSE 'DOCTOR'
    END;

-- 3) Backfill missing queue_service_points for ACTIVE rooms (same guard as 064: no point for
--    the room at all), now covering rooms normalized in step 1.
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

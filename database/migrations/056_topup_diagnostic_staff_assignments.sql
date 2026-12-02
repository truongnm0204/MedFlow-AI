-- Migration 056: top up room-scoped CLS staff assignments.
--
-- Migration 055 seeded assignments by service code and left several active DIAGNOSTIC
-- service points without any assigned staff. Room-scoped CLS APIs fail closed for those
-- points, so this migration mirrors the manual production mapping by room_code:
--   * every staff member is assigned to every active DIAGNOSTIC service point of the room
--     (a room may expose multiple service points);
--   * lookup is email (case-insensitive) + hospital_rooms.room_code + hospital, so the same
--     script works across demo/test databases with different surrogate IDs;
--   * missing accounts, rooms or hospitals are skipped safely.
-- Idempotent: NOT EXISTS guard keeps re-runs a no-op.

BEGIN;

SET LOCAL lock_timeout = '10s';

WITH mapping(room_code, email) AS (
    VALUES
        ('RM-005', 'diagnostic_staff01@medflow.test'),
        ('RM-008', 'diagnostic_staff01@medflow.test'),
        ('RM-009', 'diagnostic_staff01@medflow.test'),
        ('RM-LAB-01', 'diagnostic_staff01@medflow.test'),
        ('RM-005', 'cls.stf-062@benhvien-medflow.vn'),
        ('RM-008', 'cls.stf-062@benhvien-medflow.vn'),
        ('RM-009', 'cls.stf-062@benhvien-medflow.vn'),
        ('RM-LAB-01', 'cls.stf-062@benhvien-medflow.vn'),
        ('RM-LAB-02', 'cls.stf-063@benhvien-medflow.vn'),
        ('RM-LAB-02', 'cls.stf-064@benhvien-medflow.vn'),
        ('RM-IMG-01', 'cls.stf-065@benhvien-medflow.vn'),
        ('RM-IMG-02', 'cls.stf-065@benhvien-medflow.vn'),
        ('RM-006', 'cls.stf-065@benhvien-medflow.vn'),
        ('RM-010', 'cls.stf-065@benhvien-medflow.vn'),
        ('RM-IMG-02', 'cls.stf-066@benhvien-medflow.vn'),
        ('RM-006', 'cls.stf-066@benhvien-medflow.vn'),
        ('RM-010', 'cls.stf-066@benhvien-medflow.vn'),
        ('RM-FUNC-01', 'diagnostic_staff02@medflow.test'),
        ('RM-FUNC-02', 'diagnostic_staff02@medflow.test'),
        ('RM-007', 'diagnostic_staff02@medflow.test'),
        ('RM-FUNC-01', 'cls.stf-067@benhvien-medflow.vn'),
        ('RM-FUNC-02', 'cls.stf-067@benhvien-medflow.vn'),
        ('RM-007', 'cls.stf-067@benhvien-medflow.vn')
),
resolved AS (
    SELECT DISTINCT
        s."id" AS staff_id,
        sp."id" AS service_point_id,
        sp."hospital_id"
    FROM mapping m
    JOIN "hospital_rooms" r
      ON upper(btrim(r."room_code")) = upper(btrim(m.room_code))
     AND r."hospital_id" IS NOT NULL
    JOIN "queue_service_points" sp
      ON sp."room_id" = r."id"
     AND sp."hospital_id" = r."hospital_id"
     AND sp."is_active" IS TRUE
     AND upper(btrim(coalesce(sp."point_type", ''))) = 'DIAGNOSTIC'
    JOIN "users" u
      ON lower(btrim(u."email")) = lower(btrim(m.email))
    JOIN "staff" s
      ON s."user_id" = u."id"
     AND s."hospital_id" = r."hospital_id"
)
INSERT INTO "diagnostic_staff_assignments" (
    "staff_id",
    "service_point_id",
    "hospital_id",
    "effective_from",
    "effective_to",
    "is_active",
    "reason",
    "created_at"
)
SELECT
    r.staff_id,
    r.service_point_id,
    r.hospital_id,
    DATE '2026-01-01',
    NULL,
    TRUE,
    'Seed phu du phong CLS (migration 056)',
    (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')
FROM resolved r
WHERE NOT EXISTS (
    SELECT 1
    FROM "diagnostic_staff_assignments" a
    WHERE a."staff_id" = r.staff_id
      AND a."service_point_id" = r.service_point_id
      AND a."is_active" = TRUE
);

-- Surface (without failing) any active DIAGNOSTIC point still lacking an active assignment,
-- e.g. databases that do not contain the cls.stf-* demo accounts.
DO $$
DECLARE
    uncovered_count integer;
BEGIN
    SELECT count(*)
    INTO uncovered_count
    FROM "queue_service_points" sp
    WHERE sp."is_active" IS TRUE
      AND upper(btrim(coalesce(sp."point_type", ''))) = 'DIAGNOSTIC'
      AND NOT EXISTS (
          SELECT 1
          FROM "diagnostic_staff_assignments" a
          WHERE a."service_point_id" = sp."id"
            AND a."is_active" IS TRUE
            AND a."effective_from" <= CURRENT_DATE
            AND (a."effective_to" IS NULL OR a."effective_to" >= CURRENT_DATE)
      );

    IF uncovered_count > 0 THEN
        RAISE NOTICE 'Migration 056: % active DIAGNOSTIC service point(s) still have no active CLS staff assignment (missing demo accounts/rooms were skipped).', uncovered_count;
    END IF;
END $$;

COMMIT;

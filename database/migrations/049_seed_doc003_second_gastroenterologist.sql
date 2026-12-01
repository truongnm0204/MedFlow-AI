-- Migration 049: seed bác sĩ Tiêu hoá thứ 2 (DOC-003) cho luồng lễ tân đổi bác sĩ trước check-in.
--
-- Phạm vi: tạo user doctor03@medflow.test (mật khẩu demo Demo@12345 — dùng lại đúng hash PBKDF2
-- của doctor01/doctor02 trong migration 003), staff STF-013, doctor DOC-003 cùng khoa Tiêu hoá
-- (department GI) / chuyên khoa GI, phân quyền EX-GI-01 + EX-GI-02 và sinh examination_slots
-- trùng lịch trực BS Đức (DOC-001): Thứ 2 + Thứ 3 cả ngày, Thứ 5 chỉ buổi sáng.
--
-- Idempotent: mọi INSERT đều dùng NOT EXISTS theo email/code/tự nhiên (doctor_id, service_id, starts_at),
-- chạy lại không tạo trùng.
--
-- ROLLBACK (chỉ khi cần gỡ demo):
--   DELETE FROM "examination_slots" WHERE "doctor_id" IN (SELECT "id" FROM "doctors" WHERE "doctor_code" = 'DOC-003');
--   DELETE FROM "doctor_service_authorizations" WHERE "doctor_id" IN (SELECT "id" FROM "doctors" WHERE "doctor_code" = 'DOC-003');
--   DELETE FROM "doctors" WHERE "doctor_code" = 'DOC-003';
--   DELETE FROM "staff" WHERE "staff_code" = 'STF-013' AND "user_id" IN (SELECT "id" FROM "users" WHERE "email" = 'doctor03@medflow.test');
--   DELETE FROM "user_roles" WHERE "user_id" IN (SELECT "id" FROM "users" WHERE "email" = 'doctor03@medflow.test');
--   DELETE FROM "users" WHERE "email" = 'doctor03@medflow.test';

BEGIN;

SET LOCAL lock_timeout = '10s';

-- 1. User bác sĩ thứ 2 (cùng mật khẩu Demo@12345 với doctor01/doctor02).
INSERT INTO "users" (
    "email", "password_hash", "auth_provider", "status",
    "email_verified_at", "failed_login_attempts", "locked_until"
)
SELECT
    'doctor03@medflow.test',
    'AQAAAAIAAYagAAAAEBo+09S/ZoecEwLG1Q1yVDz5Gi4qVjfVdQsnM3f0nlTyc6477S1V/Ibmq2sJCJ3w3g==',
    'LOCAL',
    'ACTIVE',
    TIMESTAMP '2026-10-01 08:00:00',
    0,
    NULL
WHERE NOT EXISTS (
    SELECT 1 FROM "users" WHERE "email" = 'doctor03@medflow.test'
);

-- 2. Gán role DOCTOR.
INSERT INTO "user_roles" ("user_id", "role_id")
SELECT u."id", r."id"
FROM "users" u
JOIN "roles" r ON r."code" = 'DOCTOR'
WHERE u."email" = 'doctor03@medflow.test'
  AND NOT EXISTS (
      SELECT 1 FROM "user_roles" ur
      WHERE ur."user_id" = u."id" AND ur."role_id" = r."id"
  );

-- 3. Staff hồ sơ bác sĩ, cùng cơ sở/khoa Tiêu hoá.
INSERT INTO "staff" ("user_id", "hospital_id", "department_id", "staff_code", "full_name", "status")
SELECT u."id", h."id", d."id", 'STF-013', 'BS Lê Hoàng Nam', 'ACTIVE'
FROM "users" u
JOIN "hospitals" h ON h."hospital_code" = 'HOS-DEMO-01'
JOIN "departments" d ON d."hospital_id" = h."id" AND d."department_code" = 'GI'
WHERE u."email" = 'doctor03@medflow.test'
  AND NOT EXISTS (
      SELECT 1 FROM "staff" s
      WHERE s."user_id" = u."id"
         OR (s."hospital_id" = h."id" AND s."staff_code" = 'STF-013')
  );

-- 4. Doctor DOC-003, chuyên khoa Tiêu hoá (GI).
INSERT INTO "doctors" (
    "staff_id", "hospital_id", "doctor_code", "specialty_id",
    "professional_title", "is_active", "profile_image_url",
    "years_of_experience", "license_number", "professional_bio", "qualifications_summary"
)
SELECT
    s."id",
    s."hospital_id",
    'DOC-003',
    sp."id",
    'BS.CKI',
    TRUE,
    NULL,
    8,
    'DEMO-CCHN-003',
    'Bác sĩ khám ngoại trú chuyên khoa Tiêu hóa (dữ liệu demo).',
    'Bác sĩ chuyên khoa I'
FROM "staff" s
JOIN "users" u ON u."id" = s."user_id"
JOIN "specialties" sp ON sp."specialty_code" = 'GI'
WHERE u."email" = 'doctor03@medflow.test'
  AND NOT EXISTS (
      SELECT 1 FROM "doctors" d
      WHERE d."hospital_id" = s."hospital_id" AND d."doctor_code" = 'DOC-003'
  );

-- 5. Phân quyền dịch vụ Tiêu hoá: EX-GI-01 + EX-GI-02.
INSERT INTO "doctor_service_authorizations" ("doctor_id", "service_id", "is_active")
SELECT d."id", sv."id", TRUE
FROM "doctors" d
JOIN "services" sv ON sv."hospital_id" = d."hospital_id"
                   AND sv."service_code" IN ('EX-GI-01', 'EX-GI-02')
WHERE d."doctor_code" = 'DOC-003'
  AND NOT EXISTS (
      SELECT 1 FROM "doctor_service_authorizations" a
      WHERE a."doctor_id" = d."id" AND a."service_id" = sv."id"
  );

-- 6. Lịch trực + khung giờ khám trùng ngày BS Đức (DOC-001):
--    Thứ 2, Thứ 3: 07:30-11:00 và 13:30-16:00; Thứ 5: chỉ 07:30-11:00.
--    Phòng RM-002 (cùng khoa Tiêu hoá); mỗi khung 30 phút, sức chứa 3.
--    EX-GI-02 dùng cùng phòng nên lệch 15 phút để không vi phạm unique (room_id, starts_at).
INSERT INTO "examination_slots" (
    "service_id", "doctor_id", "room_id", "starts_at", "ends_at", "capacity", "status"
)
SELECT
    sv."id",
    d."id",
    r."id",
    d_day."day"::date + s."t" + svc."offset",
    d_day."day"::date + s."t" + svc."offset" + interval '30 minutes',
    3,
    'OPEN'
FROM "doctors" d
CROSS JOIN (VALUES ('EX-GI-01', interval '0 minutes'),
                   ('EX-GI-02', interval '15 minutes')) AS svc(service_code, "offset")
JOIN "services" sv ON sv."hospital_id" = d."hospital_id"
                   AND sv."service_code" = svc."service_code"
JOIN "hospital_rooms" r ON r."hospital_id" = d."hospital_id"
                       AND r."room_code" = 'RM-002'
CROSS JOIN generate_series(CURRENT_DATE, CURRENT_DATE + 30, interval '1 day') AS d_day("day")
CROSS JOIN (VALUES (time '07:30'), (time '08:00'), (time '08:30'), (time '09:00'), (time '09:30'),
                   (time '10:00'), (time '10:30'), (time '11:00'),
                   (time '13:30'), (time '14:00'), (time '14:30'), (time '15:00'), (time '15:30'), (time '16:00')) AS s("t")
WHERE d."doctor_code" = 'DOC-003'
  AND (
      EXTRACT(ISODOW FROM d_day."day") IN (1, 2)
      OR (EXTRACT(ISODOW FROM d_day."day") = 4 AND s."t" < TIME '12:00')
  )
  AND NOT EXISTS (
      SELECT 1 FROM "examination_slots" es
      WHERE es."doctor_id" = d."id"
        AND es."service_id" = sv."id"
        AND es."starts_at" = d_day."day"::date + s."t" + svc."offset"
  );

COMMIT;

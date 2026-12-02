-- =============================================================================
-- MedFlowAI - Seed demo v1 (single-file, idempotent)
-- Run AFTER schema + migrations 002..057 (i.e. the same order as
-- scripts/db/init-test-db.sh, skipping 001):
--   psql -d <db_demo> -f database/seed_demo_v1.sql
--
-- Ownership / guard
--   The script owns the demo hospital "HOS-DEMO-01" and everything below it.
--   Every run first removes that hospital's master + clinical rows (FK order),
--   plus its demo users' patient profiles, then re-creates the full demo data.
--   Result: run twice in a row => identical rows, no duplicates, no errors.
--   Rows of other hospitals and global catalogs (roles, permissions, ICD-10,
--   medicines and medicine prices) are never deleted.
--
-- Passwords: Demo@12345 for every account, using the exact PBKDF2 hash that
-- migration 003 / 049 already ships.
--
-- All operational dates are CURRENT_DATE / now()-relative: any day you run it,
-- there is a live queue "today". Times of day are fixed relative to CURRENT_DATE.
-- =============================================================================

BEGIN;

SET LOCAL client_encoding = 'UTF8';
SET LOCAL lock_timeout = '30s';
-- The app's hospital clock is Asia/Ho_Chi_Minh (HospitalClock). Align CURRENT_DATE/now()
-- with it so "today" means the same day in the API and in this seed.
SET LOCAL TIME ZONE 'Asia/Ho_Chi_Minh';

-- ---------------------------------------------------------------------------
-- 0. Demo hospital (003 already creates it; tolerate a schema-only database).
-- ---------------------------------------------------------------------------
INSERT INTO "hospitals" ("hospital_code", "name", "address", "is_active")
SELECT 'HOS-DEMO-01', 'Bệnh viện MedFlow (giả lập)',
       'Số 1 Đường Demo, Hà Nội (địa chỉ giả lập)', TRUE
WHERE NOT EXISTS (SELECT 1 FROM "hospitals" WHERE "hospital_code" = 'HOS-DEMO-01');

UPDATE "hospitals"
SET "name" = 'Bệnh viện MedFlow (giả lập)',
    "address" = 'Số 1 Đường Demo, Hà Nội (địa chỉ giả lập)',
    "is_active" = TRUE
WHERE "hospital_code" = 'HOS-DEMO-01';

-- ---------------------------------------------------------------------------
-- 1. Cleanup scope snapshots (temporary, dropped at COMMIT)
-- ---------------------------------------------------------------------------
DROP TABLE IF EXISTS _h, _rooms, _staff_ids, _doctor_ids, _service_ids,
    _appointments, _visits, _patients, _points, _ekyc;
CREATE TEMP TABLE _h ON COMMIT DROP AS
    SELECT "id" FROM "hospitals" WHERE "hospital_code" = 'HOS-DEMO-01';
CREATE TEMP TABLE _rooms ON COMMIT DROP AS
    SELECT "id" FROM "hospital_rooms" WHERE "hospital_id" IN (SELECT "id" FROM _h);
CREATE TEMP TABLE _staff_ids ON COMMIT DROP AS
    SELECT "id" FROM "staff" WHERE "hospital_id" IN (SELECT "id" FROM _h);
CREATE TEMP TABLE _doctor_ids ON COMMIT DROP AS
    SELECT "id" FROM "doctors" WHERE "hospital_id" IN (SELECT "id" FROM _h);
CREATE TEMP TABLE _service_ids ON COMMIT DROP AS
    SELECT "id" FROM "services" WHERE "hospital_id" IN (SELECT "id" FROM _h);
CREATE TEMP TABLE _points ON COMMIT DROP AS
    SELECT "id" FROM "queue_service_points" WHERE "hospital_id" IN (SELECT "id" FROM _h);
CREATE TEMP TABLE _appointments ON COMMIT DROP AS
    SELECT a."id"
    FROM "appointments" a
    WHERE a."slot_id" IN (
              SELECT s."id" FROM "examination_slots" s
              WHERE s."room_id" IN (SELECT "id" FROM _rooms)
                 OR s."service_id" IN (SELECT "id" FROM _service_ids)
                 OR s."doctor_id" IN (SELECT "id" FROM _doctor_ids))
       OR a."booked_by_user_id" IN (
              SELECT "user_id" FROM "staff" WHERE "id" IN (SELECT "id" FROM _staff_ids))
       OR a."patient_id" IN (
              SELECT "id" FROM "patients" WHERE "patient_code" LIKE 'PAT-D%');
CREATE TEMP TABLE _visits ON COMMIT DROP AS
    SELECT v."id"
    FROM "visits" v
    WHERE v."examination_room_id" IN (SELECT "id" FROM _rooms)
       OR v."assigned_doctor_id" IN (SELECT "id" FROM _doctor_ids)
       OR v."completed_by_doctor_id" IN (SELECT "id" FROM _doctor_ids)
       OR v."checked_in_by_staff_id" IN (SELECT "id" FROM _staff_ids)
       OR v."appointment_id" IN (SELECT "id" FROM _appointments);
CREATE TEMP TABLE _patients ON COMMIT DROP AS
    SELECT p."id"
    FROM "patients" p
    WHERE p."patient_code" LIKE 'PAT-D%'
       OR p."id" IN (SELECT "patient_id" FROM "appointments" WHERE "id" IN (SELECT "id" FROM _appointments))
       OR p."id" IN (SELECT "patient_id" FROM "visits" WHERE "id" IN (SELECT "id" FROM _visits))
       OR p."user_id" IN (SELECT "id" FROM "users" WHERE "email" IN ('patient01@medflow.test', 'patient02@medflow.test'))
       OR p."user_id" IN (SELECT "user_id" FROM "staff" WHERE "id" IN (SELECT "id" FROM _staff_ids));
CREATE TEMP TABLE _ekyc ON COMMIT DROP AS
    SELECT "id" FROM "ekyc_verification_sessions"
    WHERE "patient_id" IN (SELECT "id" FROM _patients);

-- ---------------------------------------------------------------------------
-- 2. Cleanup in FK order (children first)
-- ---------------------------------------------------------------------------
-- Break circular / self references first.
UPDATE "diagnostic_orders" SET "queue_entry_id" = NULL
WHERE "visit_id" IN (SELECT "id" FROM _visits);
UPDATE "queue_entries" SET "diagnostic_order_id" = NULL, "prescription_id" = NULL
WHERE "visit_id" IN (SELECT "id" FROM _visits)
   OR "appointment_id" IN (SELECT "id" FROM _appointments)
   OR "service_point_id" IN (SELECT "id" FROM _points);
UPDATE "prescriptions" SET "replaces_prescription_id" = NULL
WHERE "visit_id" IN (SELECT "id" FROM _visits);
UPDATE "visits" SET "follow_up_of_visit_id" = NULL
WHERE "id" IN (SELECT "id" FROM _visits);
UPDATE "appointments" SET "root_appointment_id" = NULL, "rescheduled_from_appointment_id" = NULL
WHERE "id" IN (SELECT "id" FROM _appointments);

DELETE FROM "payment_gateway_events"
WHERE "payment_id" IN (SELECT "id" FROM "payments" WHERE "visit_id" IN (SELECT "id" FROM _visits));
DELETE FROM "payment_exceptions"
WHERE "visit_id" IN (SELECT "id" FROM _visits)
   OR "hospital_id" IN (SELECT "id" FROM _h);
DELETE FROM "payment_enrollment_intents"
WHERE "visit_id" IN (SELECT "id" FROM _visits)
   OR "patient_id" IN (SELECT "id" FROM _patients);
DELETE FROM "payment_allocations" WHERE "visit_id" IN (SELECT "id" FROM _visits);
DELETE FROM "payments" WHERE "visit_id" IN (SELECT "id" FROM _visits);
DELETE FROM "visit_charges" WHERE "visit_id" IN (SELECT "id" FROM _visits);

DELETE FROM "medicine_stock_reservations"
WHERE "hospital_id" IN (SELECT "id" FROM _h)
   OR "prescription_id" IN (SELECT "id" FROM "prescriptions" WHERE "visit_id" IN (SELECT "id" FROM _visits));
DELETE FROM "stock_transactions"
WHERE "dispense_item_id" IN (
          SELECT di."id" FROM "dispense_items" di
          WHERE di."dispense_id" IN (
              SELECT md."id" FROM "medication_dispenses" md
              WHERE md."prescription_id" IN (
                  SELECT "id" FROM "prescriptions" WHERE "visit_id" IN (SELECT "id" FROM _visits))))
   OR "performed_by_staff_id" IN (SELECT "id" FROM _staff_ids)
   OR "medicine_batch_id" IN (SELECT "id" FROM "medicine_batches" WHERE "batch_number" LIKE 'LOT-D-%');
DELETE FROM "dispense_items"
WHERE "dispense_id" IN (
    SELECT md."id" FROM "medication_dispenses" md
    WHERE md."prescription_id" IN (
        SELECT "id" FROM "prescriptions" WHERE "visit_id" IN (SELECT "id" FROM _visits)));
DELETE FROM "medication_dispenses"
WHERE "prescription_id" IN (SELECT "id" FROM "prescriptions" WHERE "visit_id" IN (SELECT "id" FROM _visits));
DELETE FROM "prescription_items"
WHERE "prescription_id" IN (SELECT "id" FROM "prescriptions" WHERE "visit_id" IN (SELECT "id" FROM _visits));
DELETE FROM "prescriptions" WHERE "visit_id" IN (SELECT "id" FROM _visits);

DELETE FROM "visit_return_schedules"
WHERE "hospital_id" IN (SELECT "id" FROM _h)
   OR "visit_id" IN (SELECT "id" FROM _visits);
DELETE FROM "diagnostic_result_versions"
WHERE "diagnostic_result_id" IN (
    SELECT dr."id" FROM "diagnostic_results" dr
    WHERE dr."diagnostic_order_id" IN (SELECT "id" FROM "diagnostic_orders" WHERE "visit_id" IN (SELECT "id" FROM _visits)));
DELETE FROM "diagnostic_results"
WHERE "diagnostic_order_id" IN (SELECT "id" FROM "diagnostic_orders" WHERE "visit_id" IN (SELECT "id" FROM _visits));
DELETE FROM "diagnostic_order_declines"
WHERE "visit_id" IN (SELECT "id" FROM _visits)
   OR "hospital_id" IN (SELECT "id" FROM _h);
DELETE FROM "diagnostic_order_routing_history"
WHERE "visit_id" IN (SELECT "id" FROM _visits)
   OR "hospital_id" IN (SELECT "id" FROM _h);
DELETE FROM "diagnostic_orders" WHERE "visit_id" IN (SELECT "id" FROM _visits);

DELETE FROM "clinical_addenda" WHERE "visit_id" IN (SELECT "id" FROM _visits);
DELETE FROM "medical_record_revisions"
WHERE "medical_record_id" IN (SELECT "id" FROM "medical_records" WHERE "visit_id" IN (SELECT "id" FROM _visits));
DELETE FROM "medical_records" WHERE "visit_id" IN (SELECT "id" FROM _visits);
DELETE FROM "visit_diagnoses" WHERE "visit_id" IN (SELECT "id" FROM _visits);

DELETE FROM "clinical_session_recovery_requests"
WHERE "hospital_id" IN (SELECT "id" FROM _h)
   OR "visit_id" IN (SELECT "id" FROM _visits);
DELETE FROM "queue_fairness_states" WHERE "service_point_id" IN (SELECT "id" FROM _points);
DELETE FROM "queue_entries"
WHERE "visit_id" IN (SELECT "id" FROM _visits)
   OR "appointment_id" IN (SELECT "id" FROM _appointments)
   OR "service_point_id" IN (SELECT "id" FROM _points);

DELETE FROM "scan_codes" WHERE "hospital_id" IN (SELECT "id" FROM _h);
DELETE FROM "notifications"
WHERE "visit_id" IN (SELECT "id" FROM _visits)
   OR "appointment_id" IN (SELECT "id" FROM _appointments)
   OR "patient_id" IN (SELECT "id" FROM _patients);
DELETE FROM "patient_identity_claims"
WHERE "hospital_id" IN (SELECT "id" FROM _h)
   OR "current_patient_id" IN (SELECT "id" FROM _patients)
   OR "target_patient_id" IN (SELECT "id" FROM _patients);
DELETE FROM "ekyc_proxy_call_logs" WHERE "session_id" IN (SELECT "id" FROM _ekyc);
DELETE FROM "ekyc_verification_sessions" WHERE "id" IN (SELECT "id" FROM _ekyc);
DELETE FROM "patient_family_links"
WHERE "owner_patient_id" IN (SELECT "id" FROM _patients)
   OR "member_patient_id" IN (SELECT "id" FROM _patients);

DELETE FROM "visits" WHERE "id" IN (SELECT "id" FROM _visits);
DELETE FROM "appointments" WHERE "id" IN (SELECT "id" FROM _appointments);
DELETE FROM "examination_slots"
WHERE "room_id" IN (SELECT "id" FROM _rooms)
   OR "doctor_id" IN (SELECT "id" FROM _doctor_ids)
   OR "service_id" IN (SELECT "id" FROM _service_ids);

DELETE FROM "diagnostic_staff_assignments" WHERE "hospital_id" IN (SELECT "id" FROM _h);
DELETE FROM "doctor_service_authorizations" WHERE "doctor_id" IN (SELECT "id" FROM _doctor_ids);
DELETE FROM "doctor_service_prices"
WHERE "doctor_id" IN (SELECT "id" FROM _doctor_ids)
   OR "service_id" IN (SELECT "id" FROM _service_ids);
DELETE FROM "doctor_capacity_settings" WHERE "hospital_id" IN (SELECT "id" FROM _h);
DELETE FROM "diagnostic_service_dependencies"
WHERE "hospital_id" IN (SELECT "id" FROM _h)
   OR "service_id" IN (SELECT "id" FROM _service_ids);
DELETE FROM "examination_price_ranges" WHERE "service_id" IN (SELECT "id" FROM _service_ids);
DELETE FROM "service_prices" WHERE "service_id" IN (SELECT "id" FROM _service_ids);
DELETE FROM "hospital_policies" WHERE "queue_service_point_id" IN (SELECT "id" FROM _points);
DELETE FROM "queue_service_points" WHERE "id" IN (SELECT "id" FROM _points);

DELETE FROM "patients" WHERE "id" IN (SELECT "id" FROM _patients);
DELETE FROM "services" WHERE "id" IN (SELECT "id" FROM _service_ids);
DELETE FROM "hospital_rooms" WHERE "id" IN (SELECT "id" FROM _rooms);
DELETE FROM "doctors" WHERE "id" IN (SELECT "id" FROM _doctor_ids);
DELETE FROM "staff" WHERE "id" IN (SELECT "id" FROM _staff_ids);
DELETE FROM "departments" WHERE "hospital_id" IN (SELECT "id" FROM _h);

DELETE FROM "medicine_batches" WHERE "batch_number" LIKE 'LOT-D-%';
DELETE FROM "audit_logs" WHERE "hospital_id" IN (SELECT "id" FROM _h);

-- ---------------------------------------------------------------------------
-- 3. Accounts (upsert by email; legacy 003/049 users are reused, not deleted)
-- ---------------------------------------------------------------------------
DROP TABLE IF EXISTS _accounts;
CREATE TEMP TABLE _accounts ("email" text PRIMARY KEY, "role_code" text NOT NULL) ON COMMIT DROP;
INSERT INTO _accounts ("email", "role_code") VALUES
  ('patient01@medflow.test', 'PATIENT'),
  ('patient02@medflow.test', 'PATIENT'),
  ('doctor01@medflow.test', 'DOCTOR'),
  ('doctor02@medflow.test', 'DOCTOR'),
  ('doctor03@medflow.test', 'DOCTOR'),
  ('doctor04@medflow.test', 'DOCTOR'),
  ('doctor05@medflow.test', 'DOCTOR'),
  ('doctor06@medflow.test', 'DOCTOR'),
  ('doctor07@medflow.test', 'DOCTOR'),
  ('doctor08@medflow.test', 'DOCTOR'),
  ('doctor09@medflow.test', 'DOCTOR'),
  ('doctor10@medflow.test', 'DOCTOR'),
  ('doctor11@medflow.test', 'DOCTOR'),
  ('doctor12@medflow.test', 'DOCTOR'),
  ('doctor13@medflow.test', 'DOCTOR'),
  ('doctor14@medflow.test', 'DOCTOR'),
  ('doctor15@medflow.test', 'DOCTOR'),
  ('doctor16@medflow.test', 'DOCTOR'),
  ('doctor17@medflow.test', 'DOCTOR'),
  ('doctor18@medflow.test', 'DOCTOR'),
  ('doctor19@medflow.test', 'DOCTOR'),
  ('doctor20@medflow.test', 'DOCTOR'),
  ('diagnostic_staff01@medflow.test', 'DIAGNOSTIC_STAFF'),
  ('diagnostic_staff02@medflow.test', 'DIAGNOSTIC_STAFF'),
  ('diagnostic_staff03@medflow.test', 'DIAGNOSTIC_STAFF'),
  ('diagnostic_staff04@medflow.test', 'DIAGNOSTIC_STAFF'),
  ('reception01@medflow.test', 'RECEPTION'),
  ('reception02@medflow.test', 'RECEPTION'),
  ('pharmacy_staff01@medflow.test', 'PHARMACY_STAFF'),
  ('pharmacy_staff02@medflow.test', 'PHARMACY_STAFF'),
  ('hospital_admin01@medflow.test', 'HOSPITAL_ADMIN');

INSERT INTO "users" ("email", "password_hash", "auth_provider", "status",
                     "email_verified_at", "failed_login_attempts", "locked_until")
SELECT a."email",
       'AQAAAAIAAYagAAAAEBo+09S/ZoecEwLG1Q1yVDz5Gi4qVjfVdQsnM3f0nlTyc6477S1V/Ibmq2sJCJ3w3g==',
       'LOCAL', 'ACTIVE', now(), 0, NULL
FROM _accounts a
ON CONFLICT ("email") DO UPDATE
SET "password_hash" = EXCLUDED."password_hash",
    "auth_provider" = 'LOCAL',
    "status" = 'ACTIVE',
    "email_verified_at" = COALESCE("users"."email_verified_at", EXCLUDED."email_verified_at"),
    "failed_login_attempts" = 0,
    "locked_until" = NULL;

INSERT INTO "user_roles" ("user_id", "role_id")
SELECT u."id", r."id"
FROM _accounts a
JOIN "users" u ON u."email" = a."email"
JOIN "roles" r ON r."code" = a."role_code"
ON CONFLICT ("user_id", "role_id") DO NOTHING;

-- ---------------------------------------------------------------------------
-- 4. Departments / specialties
-- ---------------------------------------------------------------------------
DROP TABLE IF EXISTS _depts;
CREATE TEMP TABLE _depts ("code" text PRIMARY KEY, "name" text NOT NULL) ON COMMIT DROP;
INSERT INTO _depts ("code", "name") VALUES
  ('OPD',  'Khoa Khám bệnh'),
  ('CARD', 'Tim mạch'),
  ('GI',   'Tiêu hóa'),
  ('RESP', 'Hô hấp'),
  ('MSK',  'Cơ xương khớp'),
  ('GEN',  'Nội tổng quát'),
  ('DIA',  'Khoa Cận lâm sàng'),
  ('PHA',  'Khoa Dược'),
  ('ADM',  'Phòng Hành chính');

INSERT INTO "departments" ("hospital_id", "department_code", "name", "is_active")
SELECT h."id", d."code", d."name", TRUE
FROM _depts d CROSS JOIN _h h;

INSERT INTO "specialties" ("specialty_code", "name", "is_active")
SELECT v."code", v."name", TRUE
FROM (VALUES ('RESP', 'Hô hấp'), ('MSK', 'Cơ xương khớp')) v("code", "name")
WHERE NOT EXISTS (SELECT 1 FROM "specialties" s WHERE s."specialty_code" = v."code");

-- ---------------------------------------------------------------------------
-- 5. Doctor map (20 doctors: dept / exam service / room)
-- ---------------------------------------------------------------------------
DROP TABLE IF EXISTS _docmap;
CREATE TEMP TABLE _docmap (
    "doctor_code" text PRIMARY KEY,
    "staff_code" text NOT NULL,
    "email" text NOT NULL,
    "name" text NOT NULL,
    "dept_code" text NOT NULL,
    "specialty_code" text NOT NULL,
    "room_code" text NOT NULL,
    "service_code" text NOT NULL,
    "title" text NOT NULL,
    "years" smallint NOT NULL
) ON COMMIT DROP;
INSERT INTO _docmap VALUES
  ('DOC-D001','STF-D001','doctor01@medflow.test','BS Nguyễn Minh Đức – Tim mạch','CARD','CARD','A201','EX-CARD-01','BS.CKI',18),
  ('DOC-D002','STF-D002','doctor02@medflow.test','BS Trần Thu Hà – Tim mạch','CARD','CARD','A202','EX-CARD-02','ThS.BS',14),
  ('DOC-D003','STF-D003','doctor03@medflow.test','BS Lê Quang Huy – Tim mạch','CARD','CARD','A203','EX-CARD-01','BS.CKI',11),
  ('DOC-D004','STF-D004','doctor04@medflow.test','BS Phạm Ngọc Mai – Tim mạch','CARD','CARD','A204','EX-CARD-02','BS.CKI',9),
  ('DOC-D005','STF-D005','doctor05@medflow.test','BS Lê Hoàng Nam – Tiêu hóa','GI','GI','A101','EX-GI-01','ThS.BS',15),
  ('DOC-D006','STF-D006','doctor06@medflow.test','BS Vũ Thị Lan – Tiêu hóa','GI','GI','A102','EX-GI-02','BS.CKI',10),
  ('DOC-D007','STF-D007','doctor07@medflow.test','BS Đỗ Văn Khoa – Tiêu hóa','GI','GI','A103','EX-GI-01','BS.CKI',12),
  ('DOC-D008','STF-D008','doctor08@medflow.test','BS Hoàng Thu Trang – Tiêu hóa','GI','GI','A104','EX-GI-02','ThS.BS',8),
  ('DOC-D009','STF-D009','doctor09@medflow.test','BS Bùi Xuân Phong – Hô hấp','RESP','RESP','A301','EX-RESP-01','BS.CKI',13),
  ('DOC-D010','STF-D010','doctor10@medflow.test','BS Ngô Thị Hạnh – Hô hấp','RESP','RESP','A302','EX-RESP-02','BS.CKI',9),
  ('DOC-D011','STF-D011','doctor11@medflow.test','BS Dương Văn Tài – Hô hấp','RESP','RESP','A303','EX-RESP-01','ThS.BS',7),
  ('DOC-D012','STF-D012','doctor12@medflow.test','BS Lý Thu Cúc – Hô hấp','RESP','RESP','A304','EX-RESP-02','BS.CKI',6),
  ('DOC-D013','STF-D013','doctor13@medflow.test','BS Trịnh Văn Sơn – Cơ xương khớp','MSK','MSK','A401','EX-MSK-01','BS.CKI',16),
  ('DOC-D014','STF-D014','doctor14@medflow.test','BS Đặng Thị Hoa – Cơ xương khớp','MSK','MSK','A402','EX-MSK-02','BS.CKI',10),
  ('DOC-D015','STF-D015','doctor15@medflow.test','BS Cao Minh Quân – Cơ xương khớp','MSK','MSK','A403','EX-MSK-01','ThS.BS',8),
  ('DOC-D016','STF-D016','doctor16@medflow.test','BS Phan Thị Yến – Cơ xương khớp','MSK','MSK','A404','EX-MSK-02','BS.CKI',7),
  ('DOC-D017','STF-D017','doctor17@medflow.test','BS Phạm Quốc Bảo – Nội tổng quát','GEN','GEN','A501','EX-GEN-01','BS.CKI',14),
  ('DOC-D018','STF-D018','doctor18@medflow.test','BS Nguyễn Thị Bích – Nội tổng quát','GEN','GEN','A502','EX-GEN-02','BS.CKI',11),
  ('DOC-D019','STF-D019','doctor19@medflow.test','BS Tô Văn Lâm – Nội tổng quát','GEN','GEN','A503','EX-GEN-01','ThS.BS',9),
  ('DOC-D020','STF-D020','doctor20@medflow.test','BS Mai Thị Nga – Nội tổng quát','GEN','GEN','A504','EX-GEN-02','BS.CKI',6);

-- ---------------------------------------------------------------------------
-- 6. Rooms (20 examination + 4 CLS + 2 pharmacy counters)
-- ---------------------------------------------------------------------------
INSERT INTO "hospital_rooms" ("hospital_id", "department_id", "room_code", "name", "room_type", "location", "capacity", "status")
SELECT h."id", d."id", m."room_code",
       'Phòng khám ' || m."dept_code" || ' ' || m."room_code",
       'EXAMINATION',
       CASE WHEN m."dept_code" IN ('CARD','GI') THEN 'Tầng 1, Khu Demo' ELSE 'Tầng 2, Khu Demo' END,
       2, 'ACTIVE'
FROM _docmap m
JOIN "departments" d ON d."hospital_id" IN (SELECT "id" FROM _h) AND d."department_code" = m."dept_code"
CROSS JOIN _h h;

INSERT INTO "hospital_rooms" ("hospital_id", "department_id", "room_code", "name", "room_type", "location", "capacity", "status")
SELECT h."id", d."id", v."room_code", v."name", v."room_type", 'Tầng 2, Khu Demo', 1, 'ACTIVE'
FROM (VALUES
        ('CLS205', 'Phòng Cận lâm sàng CLS205', 'DIAGNOSTIC'),
        ('CLS206', 'Phòng Cận lâm sàng CLS206', 'DIAGNOSTIC'),
        ('CLS207', 'Phòng Cận lâm sàng CLS207', 'DIAGNOSTIC'),
        ('CLS208', 'Phòng Cận lâm sàng CLS208', 'DIAGNOSTIC'),
        ('P01', 'Quầy Cấp phát thuốc P01', 'PHARMACY'),
        ('P02', 'Quầy Cấp phát thuốc P02', 'PHARMACY')
     ) v("room_code", "name", "room_type")
JOIN "departments" d ON d."hospital_id" IN (SELECT "id" FROM _h)
                    AND d."department_code" = CASE WHEN v."room_type" = 'DIAGNOSTIC' THEN 'DIA' ELSE 'PHA' END
CROSS JOIN _h h;

-- ---------------------------------------------------------------------------
-- 7. Services + prices + price frames
-- ---------------------------------------------------------------------------
DROP TABLE IF EXISTS _svc;
CREATE TEMP TABLE _svc (
    "code" text PRIMARY KEY,
    "name" text NOT NULL,
    "type" text NOT NULL,
    "dept_code" text NOT NULL,
    "specialty_code" text NOT NULL,
    "price" numeric NOT NULL,
    "diag_group" text,
    "online" boolean NOT NULL,
    "verify" boolean NOT NULL,
    "room_code" text
) ON COMMIT DROP;
INSERT INTO _svc VALUES
  ('EX-CARD-01','Khám Tim mạch lần đầu','EXAMINATION','CARD','CARD',220000,NULL,TRUE,FALSE,NULL),
  ('EX-CARD-02','Khám Tim mạch tái khám','EXAMINATION','CARD','CARD',180000,NULL,TRUE,FALSE,NULL),
  ('EX-GI-01','Khám Tiêu hóa lần đầu','EXAMINATION','GI','GI',200000,NULL,TRUE,FALSE,NULL),
  ('EX-GI-02','Khám Tiêu hóa tái khám','EXAMINATION','GI','GI',170000,NULL,TRUE,FALSE,NULL),
  ('EX-RESP-01','Khám Hô hấp lần đầu','EXAMINATION','RESP','RESP',210000,NULL,TRUE,FALSE,NULL),
  ('EX-RESP-02','Khám Hô hấp tái khám','EXAMINATION','RESP','RESP',175000,NULL,TRUE,FALSE,NULL),
  ('EX-MSK-01','Khám Cơ xương khớp lần đầu','EXAMINATION','MSK','MSK',200000,NULL,TRUE,FALSE,NULL),
  ('EX-MSK-02','Khám Cơ xương khớp tái khám','EXAMINATION','MSK','MSK',165000,NULL,TRUE,FALSE,NULL),
  ('EX-GEN-01','Khám Nội tổng quát lần đầu','EXAMINATION','GEN','GEN',180000,NULL,TRUE,FALSE,NULL),
  ('EX-GEN-02','Khám Nội tổng quát tái khám','EXAMINATION','GEN','GEN',160000,NULL,TRUE,FALSE,NULL),
  ('DIA-CBC','Công thức máu','DIAGNOSTIC','DIA','LAB',90000,'BLOOD_TEST',FALSE,TRUE,'CLS205'),
  ('DIA-GLU','Định lượng glucose','DIAGNOSTIC','DIA','LAB',70000,'BLOOD_TEST',FALSE,TRUE,'CLS205'),
  ('DIA-US','Siêu âm bụng','DIAGNOSTIC','DIA','IMG',180000,'IMAGING',FALSE,TRUE,'CLS206'),
  ('DIA-ECG','Điện tâm đồ','DIAGNOSTIC','DIA','GEN',120000,'FUNCTIONAL',FALSE,TRUE,'CLS207'),
  ('DIA-XRAY','X-quang ngực','DIAGNOSTIC','DIA','IMG',160000,'IMAGING',FALSE,TRUE,'CLS208'),
  ('DIA-HP','Test H. pylori','DIAGNOSTIC','DIA','LAB',250000,'BLOOD_TEST',FALSE,TRUE,'CLS205');

INSERT INTO "services" ("hospital_id", "department_id", "specialty_id", "service_code", "name",
                        "service_type", "description", "allows_online_booking",
                        "requires_result_verification", "is_active", "diagnostic_group")
SELECT h."id", d."id", sp."id", s."code", s."name", s."type",
       s."name" || ' (dữ liệu demo)', s."online", s."verify", TRUE, s."diag_group"
FROM _svc s
JOIN "departments" d ON d."hospital_id" IN (SELECT "id" FROM _h) AND d."department_code" = s."dept_code"
JOIN "specialties" sp ON sp."specialty_code" = s."specialty_code"
CROSS JOIN _h h;

INSERT INTO "service_prices" ("service_id", "price_amount", "effective_from", "effective_to")
SELECT sv."id", s."price", CURRENT_DATE - INTERVAL '2 years', NULL
FROM _svc s
JOIN "services" sv ON sv."hospital_id" IN (SELECT "id" FROM _h) AND sv."service_code" = s."code";

INSERT INTO "examination_price_ranges" ("service_id", "min_price", "max_price", "effective_from", "reason")
SELECT sv."id", ROUND(s."price" * 0.8, 0), ROUND(s."price" * 1.2, 0),
       CURRENT_DATE - INTERVAL '2 years', 'Khung giá demo (seed_demo_v1)'
FROM _svc s
JOIN "services" sv ON sv."hospital_id" IN (SELECT "id" FROM _h) AND sv."service_code" = s."code"
WHERE s."type" = 'EXAMINATION';

-- ---------------------------------------------------------------------------
-- 8. Staff (20 doctors + 4 KTV + 2 reception + 2 pharmacy + 1 admin)
-- ---------------------------------------------------------------------------
DROP TABLE IF EXISTS _staffmap;
CREATE TEMP TABLE _staffmap (
    "staff_code" text PRIMARY KEY,
    "email" text NOT NULL,
    "name" text NOT NULL,
    "dept_code" text NOT NULL,
    "room_code" text
) ON COMMIT DROP;
INSERT INTO _staffmap VALUES
  ('STF-D021','diagnostic_staff01@medflow.test','KTV Hoàng Anh','DIA','CLS205'),
  ('STF-D022','diagnostic_staff02@medflow.test','KTV Võ Nam','DIA','CLS206'),
  ('STF-D023','diagnostic_staff03@medflow.test','KTV Minh Tâm','DIA','CLS207'),
  ('STF-D024','diagnostic_staff04@medflow.test','KTV Thu Hà','DIA','CLS208'),
  ('STF-D025','reception01@medflow.test','Lễ tân Lê Lan – Quầy 1','OPD',NULL),
  ('STF-D026','reception02@medflow.test','Lễ tân Phạm Linh – Quầy 2','OPD',NULL),
  ('STF-D027','pharmacy_staff01@medflow.test','DS Nguyễn An – P01','PHA','P01'),
  ('STF-D028','pharmacy_staff02@medflow.test','DS Đặng Thảo – P02','PHA','P02'),
  ('STF-D029','hospital_admin01@medflow.test','QLBV Phan Bình','ADM',NULL);

INSERT INTO "staff" ("user_id", "hospital_id", "department_id", "staff_code", "full_name", "status")
SELECT u."id", h."id", d."id", m."staff_code", m."name", 'ACTIVE'
FROM _docmap m
JOIN "users" u ON u."email" = m."email"
JOIN "departments" d ON d."hospital_id" IN (SELECT "id" FROM _h) AND d."department_code" = m."dept_code"
CROSS JOIN _h h;

INSERT INTO "staff" ("user_id", "hospital_id", "department_id", "staff_code", "full_name", "status")
SELECT u."id", h."id", d."id", m."staff_code", m."name", 'ACTIVE'
FROM _staffmap m
JOIN "users" u ON u."email" = m."email"
JOIN "departments" d ON d."hospital_id" IN (SELECT "id" FROM _h) AND d."department_code" = m."dept_code"
CROSS JOIN _h h;

INSERT INTO "doctors" ("staff_id", "hospital_id", "doctor_code", "specialty_id",
                       "professional_title", "is_active", "profile_image_url",
                       "years_of_experience", "license_number", "professional_bio", "qualifications_summary")
SELECT s."id", h."id", m."doctor_code", sp."id", m."title", TRUE, NULL, m."years",
       'DEMO-' || m."doctor_code",
       'Bác sĩ khám ngoại trú khoa ' || m."dept_code" || ' (dữ liệu demo).',
       m."title"
FROM _docmap m
JOIN "staff" s ON s."hospital_id" IN (SELECT "id" FROM _h) AND s."staff_code" = m."staff_code"
JOIN "specialties" sp ON sp."specialty_code" = m."specialty_code"
CROSS JOIN _h h;

INSERT INTO "doctor_service_authorizations" ("doctor_id", "service_id", "is_active")
SELECT d."id", sv."id", TRUE
FROM _docmap m
JOIN "doctors" d ON d."hospital_id" IN (SELECT "id" FROM _h) AND d."doctor_code" = m."doctor_code"
JOIN "services" sv ON sv."hospital_id" IN (SELECT "id" FROM _h)
                  AND (sv."service_code" = m."service_code" OR sv."service_type" = 'DIAGNOSTIC');

-- Capacity settings for the overload scenarios (plan 3.6):
--   BS Dương Văn Tài (DOC-D011): daily 4 / shift 3 -> 3 morning loads = shift full.
--   BS Phan Thị Yến (DOC-D016): daily 3 / shift 5 -> 3 loads = daily limit reached.
--   BS Nguyễn Thị Bích (DOC-D018): daily 12 / shift 8 -> 1/12 reference case.
INSERT INTO "doctor_capacity_settings" ("hospital_id", "doctor_id", "daily_limit", "shift_limit",
                                       "version", "effective_from", "effective_to")
SELECT h."id", d."id", v."daily", v."shift", 1, CURRENT_DATE - 30, NULL
FROM (VALUES ('DOC-D011', 4, 3),
             ('DOC-D016', 3, 5),
             ('DOC-D018', 12, 8)
     ) v("doctor_code", "daily", "shift")
JOIN "doctors" d ON d."hospital_id" IN (SELECT "id" FROM _h) AND d."doctor_code" = v."doctor_code"
CROSS JOIN _h h;

-- ---------------------------------------------------------------------------
-- 9. Queue service points (A### exam, C### CLS, R## reception, P### pharmacy)
-- ---------------------------------------------------------------------------
INSERT INTO "queue_service_points" ("hospital_id", "room_id", "doctor_id", "service_id", "point_type", "name", "is_active")
SELECT h."id", r."id", d."id", sv."id", 'DOCTOR', m."room_code" || ' – ' || m."name", TRUE
FROM _docmap m
JOIN "doctors" d ON d."hospital_id" IN (SELECT "id" FROM _h) AND d."doctor_code" = m."doctor_code"
JOIN "services" sv ON sv."hospital_id" IN (SELECT "id" FROM _h) AND sv."service_code" = m."service_code"
JOIN "hospital_rooms" r ON r."hospital_id" IN (SELECT "id" FROM _h) AND r."room_code" = m."room_code"
CROSS JOIN _h h;

INSERT INTO "queue_service_points" ("hospital_id", "room_id", "service_id", "point_type", "name", "is_active")
SELECT h."id", r."id", sv."id", 'DIAGNOSTIC', s."room_code" || ' – ' || s."name", TRUE
FROM _svc s
JOIN "services" sv ON sv."hospital_id" IN (SELECT "id" FROM _h) AND sv."service_code" = s."code"
JOIN "hospital_rooms" r ON r."hospital_id" IN (SELECT "id" FROM _h) AND r."room_code" = s."room_code"
CROSS JOIN _h h
WHERE s."type" = 'DIAGNOSTIC';

INSERT INTO "queue_service_points" ("hospital_id", "room_id", "point_type", "name", "is_active")
SELECT h."id", NULL, 'RECEPTION', v."name", TRUE
FROM (VALUES ('Quầy tiếp đón R01'), ('Quầy tiếp đón R02')) v("name")
CROSS JOIN _h h;

INSERT INTO "queue_service_points" ("hospital_id", "room_id", "point_type", "name", "is_active")
SELECT h."id", r."id", 'PHARMACY', 'Quầy thuốc ' || r."room_code", TRUE
FROM "hospital_rooms" r
JOIN _h h ON r."hospital_id" = h."id"
WHERE r."room_code" IN ('P01', 'P02');

INSERT INTO "diagnostic_staff_assignments" ("staff_id", "service_point_id", "hospital_id",
                                            "effective_from", "effective_to", "is_active", "reason", "created_at")
SELECT st."id", sp."id", h."id", CURRENT_DATE - 30, NULL, TRUE, 'Seed demo v1', now()
FROM _staffmap m
JOIN "users" u ON u."email" = m."email"
JOIN "staff" st ON st."user_id" = u."id" AND st."hospital_id" IN (SELECT "id" FROM _h)
JOIN "hospital_rooms" r ON r."hospital_id" IN (SELECT "id" FROM _h) AND r."room_code" = m."room_code"
JOIN "queue_service_points" sp ON sp."room_id" = r."id" AND sp."point_type" = 'DIAGNOSTIC'
CROSS JOIN _h h
WHERE m."dept_code" = 'DIA';

-- ---------------------------------------------------------------------------
-- 10. Patients D01..D30
-- ---------------------------------------------------------------------------
DROP TABLE IF EXISTS _pat;
CREATE TEMP TABLE _pat (
    "no" int PRIMARY KEY,
    "full_name" text NOT NULL,
    "dob" date NOT NULL,
    "gender" text NOT NULL,
    "phone" text NOT NULL,
    "blood" text,
    "user_email" text
) ON COMMIT DROP;
INSERT INTO _pat VALUES
  ( 1,'Nguyễn Văn An','1980-02-02','MALE','0901000001','A+','patient01@medflow.test'),
  ( 2,'Trần Thị Bình','1981-03-03','FEMALE','0901000002','B+','patient02@medflow.test'),
  ( 3,'Lê Minh Chi','1982-04-04','FEMALE','0901000003',NULL,NULL),
  ( 4,'Phạm Quốc Dũng','1983-05-05','MALE','0901000004','O-',NULL),
  ( 5,'Đỗ Thị Hạnh','1984-06-06','FEMALE','0901000005',NULL,NULL),
  ( 6,'Vũ Hoàng Long','1985-07-07','MALE','0901000006','A+',NULL),
  ( 7,'Ngô Thị Mai','1986-08-08','FEMALE','0901000007',NULL,NULL),
  ( 8,'Bùi Thanh Nam','1987-09-09','MALE','0901000008','AB+',NULL),
  ( 9,'Hoàng Ngọc Phương','1988-10-10','FEMALE','0901000009',NULL,NULL),
  (10,'Đặng Gia Quân','1989-11-11','MALE','0901000010',NULL,NULL),
  (11,'Trịnh Thu Hương','1990-01-12','FEMALE','0901000011',NULL,NULL),
  (12,'Lý Văn Tùng','1950-02-14','MALE','0901000012','O+',NULL),
  (13,'Mai Gia Hân','2022-06-01','FEMALE','0901000013',NULL,NULL),
  (14,'Phan Quốc Khánh','1992-07-15','MALE','0901000014',NULL,NULL),
  (15,'Nguyễn Thị Thu','1993-03-16','FEMALE','0901000015',NULL,NULL),
  (16,'Trần Văn Hải','1994-04-17','MALE','0901000016',NULL,NULL),
  (17,'Lê Thị Ngọc','1995-05-18','FEMALE','0901000017',NULL,NULL),
  (18,'Phạm Văn Khoa','1996-06-19','MALE','0901000018',NULL,NULL),
  (19,'Hoàng Thị Lan','1997-07-20','FEMALE','0901000019',NULL,NULL),
  (20,'Đỗ Văn Minh','1998-08-21','MALE','0901000020',NULL,NULL),
  (21,'Vũ Thị Hồng','1999-09-22','FEMALE','0901000021',NULL,NULL),
  (22,'Bùi Văn Sơn','2000-10-23','MALE','0901000022',NULL,NULL),
  (23,'Ngô Thị Kim','1991-11-24','FEMALE','0901000023',NULL,NULL),
  (24,'Lý Hoàng Nam','1990-12-25','MALE','0901000024',NULL,NULL),
  (25,'Trần Thị Hoa','1970-01-05','FEMALE','0901000025',NULL,NULL),
  (26,'Nguyễn Văn Bình','1965-02-06','MALE','0901000026','A+',NULL),
  (27,'Lê Thị Cúc','1975-03-07','FEMALE','0901000027',NULL,NULL),
  (28,'Phạm Văn Đức','1982-04-08','MALE','0901000028',NULL,NULL),
  (29,'Hoàng Thị Yến','1988-05-09','FEMALE','0901000029',NULL,NULL),
  (30,'Đặng Văn Lâm','1979-06-10','MALE','0901000030',NULL,NULL),
  (31,'Vũ Minh Khang','1991-07-11','MALE','0901000031',NULL,NULL),
  (32,'Trần Bảo Ngọc','1996-02-19','FEMALE','0901000032',NULL,NULL);

INSERT INTO "patients" ("user_id", "patient_code", "full_name", "date_of_birth", "gender",
                        "phone", "email", "identification_hash", "status", "address",
                        "blood_type", "identity_status")
SELECT (SELECT u."id" FROM "users" u WHERE u."email" = p."user_email"),
       'PAT-D' || LPAD(p."no"::text, 2, '0'),
       p."full_name", p."dob", p."gender", p."phone",
       p."user_email",
       md5('PAT-D' || LPAD(p."no"::text, 2, '0')),
       'ACTIVE',
       'Địa chỉ demo số ' || p."no" || ', Hà Nội',
       p."blood", 'UNVERIFIED'
FROM _pat p;

-- ---------------------------------------------------------------------------
-- 11. Appointments + slots (D01..D24); D25..D27 are yesterday walk-ins,
--     D28..D30 are walk-in patients without any appointment.
-- ---------------------------------------------------------------------------
DROP TABLE IF EXISTS _cases;
CREATE TEMP TABLE _cases (
    "no" int PRIMARY KEY,
    "doctor_code" text NOT NULL,
    "service_code" text NOT NULL,
    "room_code" text NOT NULL,
    "starts_at" timestamp NOT NULL,
    "slot_status" text NOT NULL,
    "appt_status" text NOT NULL,
    "channel" text NOT NULL,
    "note" text,
    "reason" text NOT NULL,
    "visit_status" text,
    "checked_in_at" timestamp,
    "completed_at" timestamp
) ON COMMIT DROP;
INSERT INTO _cases VALUES
  -- A. six live cases
  ( 1,'DOC-D001','EX-CARD-01','A201',CURRENT_DATE + TIME '08:00','OPEN','BOOKED','ONLINE',NULL,'Đau ngực khi gắng sức',NULL,NULL,NULL),
  ( 2,'DOC-D001','EX-CARD-01','A201',CURRENT_DATE + TIME '08:30','OPEN','CHECKED_IN','ONLINE',NULL,'Theo dõi huyết áp','WAITING',now() - INTERVAL '35 minutes',NULL),
  ( 3,'DOC-D002','EX-CARD-02','A202',CURRENT_DATE + TIME '08:30','OPEN','CHECKED_IN','COUNTER',NULL,'Đánh trống ngực','IN_CONSULTATION',now() - INTERVAL '40 minutes',NULL),
  ( 4,'DOC-D005','EX-GI-01','A101',CURRENT_DATE + TIME '08:00','OPEN','CHECKED_IN','COUNTER',NULL,'Đau thượng vị','AWAITING_RESULTS',now() - INTERVAL '120 minutes',NULL),
  ( 5,'DOC-D006','EX-GI-02','A102',CURRENT_DATE + TIME '08:00','OPEN','CHECKED_IN','COUNTER',NULL,'Đầy bụng, ợ nóng','COMPLETED',now() - INTERVAL '150 minutes',now() - INTERVAL '60 minutes'),
  ( 6,'DOC-D009','EX-RESP-01','A301',CURRENT_DATE + TIME '07:00','CLOSED','NO_SHOW','ONLINE','Không đến trong khung giờ tiếp đón','Ho kéo dài',NULL,NULL,NULL),
  -- B. eight checked-in, waiting for exam
  -- Group B also builds the 3/3 capacity loads for BS Tài (A303) and BS Yến (A404)
  ( 7,'DOC-D011','EX-RESP-01','A303',CURRENT_DATE + TIME '09:00','OPEN','CHECKED_IN','COUNTER',NULL,'Tái khám hô hấp','WAITING',now() - INTERVAL '22 minutes',NULL),
  ( 8,'DOC-D011','EX-RESP-01','A303',CURRENT_DATE + TIME '09:30','OPEN','CHECKED_IN','ONLINE',NULL,'Ho kéo dài','WAITING',now() - INTERVAL '18 minutes',NULL),
  ( 9,'DOC-D016','EX-MSK-02','A404',CURRENT_DATE + TIME '09:30','OPEN','CHECKED_IN','COUNTER',NULL,'Đau khớp gối','WAITING',now() - INTERVAL '12 minutes',NULL),
  (10,'DOC-D016','EX-MSK-02','A404',CURRENT_DATE + TIME '10:00','OPEN','CHECKED_IN','ONLINE',NULL,'Đau vai mạn tính','WAITING',now() - INTERVAL '20 minutes',NULL),
  (11,'DOC-D006','EX-GI-02','A102',CURRENT_DATE + TIME '09:00','OPEN','CHECKED_IN','COUNTER',NULL,'Ợ chua tái phát','WAITING',now() - INTERVAL '10 minutes',NULL),
  (12,'DOC-D011','EX-RESP-01','A303',CURRENT_DATE + TIME '10:00','OPEN','CHECKED_IN','COUNTER',NULL,'Khó thở khi gắng sức','IN_CONSULTATION',now() - INTERVAL '15 minutes',NULL),
  (13,'DOC-D018','EX-GEN-02','A502',CURRENT_DATE + TIME '09:00','OPEN','CHECKED_IN','ONLINE',NULL,'Mệt mỏi, chán ăn','WAITING',now() - INTERVAL '14 minutes',NULL),
  (14,'DOC-D016','EX-MSK-02','A404',CURRENT_DATE + TIME '09:00','OPEN','CHECKED_IN','COUNTER',NULL,'Đau lưng dưới','WAITING',now() - INTERVAL '8 minutes',NULL),
  -- C. six later appointments today (3 unpaid counter, 3 confirmed online)
  (15,'DOC-D012','EX-RESP-02','A304',CURRENT_DATE + TIME '14:00','OPEN','BOOKED','COUNTER',NULL,'Khám hô hấp định kỳ',NULL,NULL,NULL),
  (16,'DOC-D012','EX-RESP-02','A304',CURRENT_DATE + TIME '14:30','OPEN','BOOKED','COUNTER',NULL,'Tái khám viêm phổi',NULL,NULL,NULL),
  (17,'DOC-D015','EX-MSK-01','A403',CURRENT_DATE + TIME '15:00','OPEN','BOOKED','ONLINE',NULL,'Đau khớp gối',NULL,NULL,NULL),
  (18,'DOC-D014','EX-MSK-02','A402',CURRENT_DATE + TIME '15:30','OPEN','CONFIRMED','ONLINE',NULL,'Đau vai mạn tính',NULL,NULL,NULL),
  (19,'DOC-D017','EX-GEN-01','A501',CURRENT_DATE + TIME '16:00','OPEN','CONFIRMED','ONLINE',NULL,'Khám sức khỏe tổng quát',NULL,NULL,NULL),
  (20,'DOC-D019','EX-GEN-01','A503',CURRENT_DATE + TIME '16:30','OPEN','CONFIRMED','ONLINE',NULL,'Mệt mỏi kéo dài',NULL,NULL,NULL),
  -- D. tomorrow / +2 days (booked, reschedule + cancel playground)
  (21,'DOC-D003','EX-CARD-01','A203',CURRENT_DATE + 1 + TIME '09:00','OPEN','BOOKED','ONLINE',NULL,'Khám tim mạch lần đầu',NULL,NULL,NULL),
  (22,'DOC-D007','EX-GI-01','A103',CURRENT_DATE + 1 + TIME '10:00','OPEN','BOOKED','COUNTER',NULL,'Đau dạ dày',NULL,NULL,NULL),
  (23,'DOC-D014','EX-MSK-02','A402',CURRENT_DATE + 2 + TIME '09:00','OPEN','BOOKED','ONLINE',NULL,'Tái khám cột sống',NULL,NULL,NULL),
  (24,'DOC-D018','EX-GEN-02','A502',CURRENT_DATE + 2 + TIME '10:00','OPEN','CANCELLED','ONLINE','Bệnh nhân bận, huỷ lịch (demo)','Khám tổng quát định kỳ',NULL,NULL,NULL);

INSERT INTO "examination_slots" ("service_id", "doctor_id", "room_id", "starts_at", "ends_at", "capacity", "status")
SELECT sv."id", d."id", r."id", c."starts_at", c."starts_at" + INTERVAL '30 minutes', 3, c."slot_status"
FROM _cases c
JOIN "doctors" d ON d."hospital_id" IN (SELECT "id" FROM _h) AND d."doctor_code" = c."doctor_code"
JOIN "services" sv ON sv."hospital_id" IN (SELECT "id" FROM _h) AND sv."service_code" = c."service_code"
JOIN "hospital_rooms" r ON r."hospital_id" IN (SELECT "id" FROM _h) AND r."room_code" = c."room_code";

INSERT INTO "appointments" ("appointment_code", "patient_id", "slot_id", "booking_channel",
                            "idempotency_key", "reception_note", "status", "booked_by_user_id",
                            "booked_at", "reason_for_visit", "quoted_price_amount",
                            "quoted_price_source", "quoted_price_mode", "quoted_price_version", "quoted_price_at")
SELECT 'APT-D' || LPAD(c."no"::text, 2, '0'), pa."id", sl."id", c."channel",
       'seed-demo-apt-' || c."no", c."note", c."appt_status",
       COALESCE((SELECT u."id" FROM "users" u WHERE u."email" = p."user_email"),
                (SELECT u."id" FROM "users" u WHERE u."email" = 'reception01@medflow.test')),
       now() - INTERVAL '1 day', c."reason", s."price",
       'SERVICE_DEFAULT', 'SERVICE', 'DEMO-PRICE-V1', now() - INTERVAL '1 day'
FROM _cases c
JOIN _pat p ON p."no" = c."no"
JOIN _svc s ON s."code" = c."service_code"
JOIN "patients" pa ON pa."patient_code" = 'PAT-D' || LPAD(c."no"::text, 2, '0')
JOIN "doctors" d ON d."hospital_id" IN (SELECT "id" FROM _h) AND d."doctor_code" = c."doctor_code"
JOIN "services" sv ON sv."hospital_id" IN (SELECT "id" FROM _h) AND sv."service_code" = c."service_code"
JOIN "examination_slots" sl ON sl."doctor_id" = d."id" AND sl."service_id" = sv."id" AND sl."starts_at" = c."starts_at";

-- ---------------------------------------------------------------------------
-- 11b. Two same-day check-in cases (PAT-D31, PAT-D32) — appointment only:
--      no visit and no queue entry, so the reception desk can exercise UC24
--      check-in + examination-fee collection immediately after seeding.
--      Starts are now()+15 / now()+30 minutes. If that would cross midnight
--      the start is clamped to 23:50 on the same day, because
--      CheckinScheduleRule rejects a slot from another day before it ever
--      looks at the early window (and a next-day slot could never be checked in).
--      PAT-D31 is a counter booking, still UNPAID (no payment row).
--      PAT-D32 was paid online, represented exactly like group C above:
--      appointment status CONFIRMED. payments.visit_id is NOT NULL in this
--      schema, so a payments row cannot exist before check-in creates the visit.
-- ---------------------------------------------------------------------------
DROP TABLE IF EXISTS _checkin_cases;
CREATE TEMP TABLE _checkin_cases (
    "no" int PRIMARY KEY,
    "appointment_code" text NOT NULL,
    "doctor_code" text NOT NULL,
    "service_code" text NOT NULL,
    "room_code" text NOT NULL,
    "starts_at" timestamp NOT NULL,
    "status" text NOT NULL,
    "idempotency_key" text NOT NULL,
    "reason" text NOT NULL
) ON COMMIT DROP;
INSERT INTO _checkin_cases ("no", "appointment_code", "doctor_code", "service_code",
                            "room_code", "starts_at", "status", "idempotency_key", "reason")
SELECT v."no", v."appointment_code", v."doctor_code", v."service_code", v."room_code",
       CASE
           WHEN CURRENT_DATE + LOCALTIME + (v."offset_minutes" * INTERVAL '1 minute')
                >= CURRENT_DATE + INTERVAL '1 day'
               THEN CURRENT_DATE + TIME '23:50'
           ELSE CURRENT_DATE + LOCALTIME + (v."offset_minutes" * INTERVAL '1 minute')
       END,
       v."status", v."idempotency_key", v."reason"
FROM (VALUES
        (31, 'APT-D31', 'DOC-D001', 'EX-CARD-01', 'A201', 15, 'BOOKED',
         'seed-demo-apt-31', 'Tái khám tim mạch - chưa thanh toán (demo check-in)'),
        (32, 'APT-D32', 'DOC-D002', 'EX-CARD-02', 'A202', 30, 'CONFIRMED',
         'seed-demo-apt-32', 'Tái khám tim mạch - đã thanh toán online (demo check-in)')
     ) v("no", "appointment_code", "doctor_code", "service_code", "room_code",
         "offset_minutes", "status", "idempotency_key", "reason");

INSERT INTO "examination_slots" ("service_id", "doctor_id", "room_id", "starts_at", "ends_at", "capacity", "status")
SELECT sv."id", d."id", r."id", c."starts_at", c."starts_at" + INTERVAL '30 minutes', 3, 'OPEN'
FROM _checkin_cases c
JOIN "doctors" d ON d."hospital_id" IN (SELECT "id" FROM _h) AND d."doctor_code" = c."doctor_code"
JOIN "services" sv ON sv."hospital_id" IN (SELECT "id" FROM _h) AND sv."service_code" = c."service_code"
JOIN "hospital_rooms" r ON r."hospital_id" IN (SELECT "id" FROM _h) AND r."room_code" = c."room_code";

INSERT INTO "appointments" ("appointment_code", "patient_id", "slot_id", "booking_channel",
                            "idempotency_key", "reception_note", "status", "booked_by_user_id",
                            "booked_at", "reason_for_visit", "quoted_price_amount",
                            "quoted_price_source", "quoted_price_mode", "quoted_price_version", "quoted_price_at")
SELECT c."appointment_code", pa."id", sl."id", 'COUNTER',
       c."idempotency_key", NULL, c."status",
       (SELECT u."id" FROM "users" u WHERE u."email" = 'reception01@medflow.test'),
       now() - INTERVAL '2 hours', c."reason", s."price",
       'SERVICE_DEFAULT', 'SERVICE', 'DEMO-PRICE-V1', now() - INTERVAL '2 hours'
FROM _checkin_cases c
JOIN "patients" pa ON pa."patient_code" = 'PAT-D' || c."no"
JOIN _svc s ON s."code" = c."service_code"
JOIN "doctors" d ON d."hospital_id" IN (SELECT "id" FROM _h) AND d."doctor_code" = c."doctor_code"
JOIN "services" sv ON sv."hospital_id" IN (SELECT "id" FROM _h) AND sv."service_code" = c."service_code"
JOIN "examination_slots" sl ON sl."doctor_id" = d."id" AND sl."service_id" = sv."id" AND sl."starts_at" = c."starts_at";

-- ---------------------------------------------------------------------------
-- 12. Visits (D02..D05 + D07..D14 today, D25..D27 completed yesterday)
-- ---------------------------------------------------------------------------
INSERT INTO "visits" ("visit_code", "patient_id", "appointment_id", "assigned_doctor_id",
                      "examination_room_id", "checked_in_by_staff_id", "reason_for_visit",
                      "status", "checked_in_at", "completed_at", "completed_by_doctor_id",
                      "last_present_date", "presence_state", "administrative_status")
SELECT 'VIS-D' || LPAD(c."no"::text, 2, '0'), pa."id", a."id", d."id", r."id",
       rec."id", c."reason", c."visit_status", c."checked_in_at", c."completed_at",
       CASE WHEN c."completed_at" IS NOT NULL THEN d."id" END,
       CURRENT_DATE, 'PRESENT', 'PENDING'
FROM _cases c
JOIN "patients" pa ON pa."patient_code" = 'PAT-D' || LPAD(c."no"::text, 2, '0')
JOIN "doctors" d ON d."hospital_id" IN (SELECT "id" FROM _h) AND d."doctor_code" = c."doctor_code"
JOIN "hospital_rooms" r ON r."hospital_id" IN (SELECT "id" FROM _h) AND r."room_code" = c."room_code"
JOIN "appointments" a ON a."appointment_code" = 'APT-D' || LPAD(c."no"::text, 2, '0')
JOIN "staff" rec ON rec."hospital_id" IN (SELECT "id" FROM _h) AND rec."staff_code" = 'STF-D025'
WHERE c."visit_status" IS NOT NULL;

INSERT INTO "visits" ("visit_code", "patient_id", "appointment_id", "assigned_doctor_id",
                      "examination_room_id", "checked_in_by_staff_id", "reason_for_visit",
                      "status", "checked_in_at", "completed_at", "completed_by_doctor_id",
                      "last_present_date", "presence_state", "administrative_status")
SELECT 'VIS-D' || LPAD(v."no"::text, 2, '0'), pa."id", NULL, d."id", r."id",
       rec."id", v."reason", 'COMPLETED',
       CURRENT_DATE - 1 + v."at_time", CURRENT_DATE - 1 + v."end_time", d."id",
       CURRENT_DATE - 1, 'PRESENT', 'PENDING'
FROM (VALUES
        (25, 'DOC-D001', 'A201', 'Tái khám tim mạch', TIME '08:10', TIME '10:30'),
        (26, 'DOC-D005', 'A101', 'Đau dạ dày', TIME '08:30', TIME '10:40'),
        (27, 'DOC-D013', 'A401', 'Đau lưng mạn tính', TIME '09:00', TIME '11:00')
     ) v("no", "doctor_code", "room_code", "reason", "at_time", "end_time")
JOIN "patients" pa ON pa."patient_code" = 'PAT-D' || LPAD(v."no"::text, 2, '0')
JOIN "doctors" d ON d."hospital_id" IN (SELECT "id" FROM _h) AND d."doctor_code" = v."doctor_code"
JOIN "hospital_rooms" r ON r."hospital_id" IN (SELECT "id" FROM _h) AND r."room_code" = v."room_code"
JOIN "staff" rec ON rec."hospital_id" IN (SELECT "id" FROM _h) AND rec."staff_code" = 'STF-D025';

-- ---------------------------------------------------------------------------
-- 13. Diagnostic orders
-- ---------------------------------------------------------------------------
INSERT INTO "diagnostic_orders" ("order_code", "visit_id", "ordering_doctor_id", "service_id",
                                 "instruction", "required_for_conclusion", "priority", "status",
                                 "selection_status", "assigned_service_point_id", "sequence_no",
                                 "ordered_at")
SELECT 'DIA-D03-01', v."id", v."assigned_doctor_id", sv."id",
       'Thực hiện theo quy trình an toàn của cơ sở (demo).', TRUE, 'NORMAL', 'ORDERED', 'ACCEPTED',
       sp."id", 1, now() - INTERVAL '30 minutes'
FROM "visits" v JOIN "patients" p ON p."id" = v."patient_id"
JOIN "services" sv ON sv."hospital_id" IN (SELECT "id" FROM _h) AND sv."service_code" = 'DIA-CBC'
JOIN "queue_service_points" sp ON sp."hospital_id" IN (SELECT "id" FROM _h)
                             AND sp."point_type" = 'DIAGNOSTIC' AND sp."service_id" = sv."id"
WHERE p."patient_code" = 'PAT-D03';

INSERT INTO "diagnostic_orders" ("order_code", "visit_id", "ordering_doctor_id", "service_id",
                                 "instruction", "required_for_conclusion", "priority", "status",
                                 "selection_status", "assigned_service_point_id", "sequence_no",
                                 "ordered_at")
SELECT 'DIA-D03-02', v."id", v."assigned_doctor_id", sv."id",
       'Thực hiện theo quy trình an toàn của cơ sở (demo).', TRUE, 'NORMAL', 'ORDERED', 'ACCEPTED',
       sp."id", 2, now() - INTERVAL '29 minutes'
FROM "visits" v JOIN "patients" p ON p."id" = v."patient_id"
JOIN "services" sv ON sv."hospital_id" IN (SELECT "id" FROM _h) AND sv."service_code" = 'DIA-US'
JOIN "queue_service_points" sp ON sp."hospital_id" IN (SELECT "id" FROM _h)
                             AND sp."point_type" = 'DIAGNOSTIC' AND sp."service_id" = sv."id"
WHERE p."patient_code" = 'PAT-D03';

INSERT INTO "diagnostic_orders" ("order_code", "visit_id", "ordering_doctor_id", "service_id",
                                 "instruction", "required_for_conclusion", "priority", "status",
                                 "selection_status", "assigned_service_point_id", "sequence_no",
                                 "confirmed_by_staff_id", "confirmed_at", "ordered_at")
SELECT 'DIA-D04-01', v."id", v."assigned_doctor_id", sv."id",
       'Thực hiện theo quy trình an toàn của cơ sở (demo).', TRUE, 'NORMAL', 'COMPLETED', 'ACCEPTED',
       sp."id", 1, ktv."id", now() - INTERVAL '100 minutes', now() - INTERVAL '115 minutes'
FROM "visits" v JOIN "patients" p ON p."id" = v."patient_id"
JOIN "services" sv ON sv."hospital_id" IN (SELECT "id" FROM _h) AND sv."service_code" = 'DIA-CBC'
JOIN "queue_service_points" sp ON sp."hospital_id" IN (SELECT "id" FROM _h)
                             AND sp."point_type" = 'DIAGNOSTIC' AND sp."service_id" = sv."id"
JOIN "staff" ktv ON ktv."hospital_id" IN (SELECT "id" FROM _h) AND ktv."staff_code" = 'STF-D021'
WHERE p."patient_code" = 'PAT-D04';

-- ---------------------------------------------------------------------------
-- 14. Charges: examination (all visits), diagnostic (orders), medicine (D05)
-- ---------------------------------------------------------------------------
INSERT INTO "visit_charges" ("visit_id", "service_id", "unit_price", "payment_requirement",
                             "charge_type", "status", "created_at", "price_source", "price_version", "price_confirmed_at")
SELECT v."id", sv."id", sp."price_amount", 'REQUIRED', 'EXAMINATION', 'ACTIVE',
       v."checked_in_at", 'SERVICE_DEFAULT', 'DEMO-PRICE-V1', v."checked_in_at"
FROM "visits" v
JOIN "doctors" d ON d."id" = v."assigned_doctor_id"
JOIN _docmap m ON m."doctor_code" = d."doctor_code"
JOIN "services" sv ON sv."hospital_id" IN (SELECT "id" FROM _h) AND sv."service_code" = m."service_code"
JOIN "service_prices" sp ON sp."service_id" = sv."id" AND sp."effective_to" IS NULL;

INSERT INTO "visit_charges" ("visit_id", "service_id", "diagnostic_order_id", "unit_price",
                             "payment_requirement", "charge_type", "status", "created_at")
SELECT o."visit_id", o."service_id", o."id", sp."price_amount", 'REQUIRED', 'DIAGNOSTIC', 'ACTIVE', o."ordered_at"
FROM "diagnostic_orders" o
JOIN "service_prices" sp ON sp."service_id" = o."service_id" AND sp."effective_to" IS NULL
WHERE o."order_code" LIKE 'DIA-D%';

INSERT INTO "prescriptions" ("prescription_code", "visit_id", "prescribing_doctor_id",
                             "fulfillment_choice", "status", "issued_at", "created_at", "replaces_prescription_id")
SELECT 'RX-D05', v."id", v."assigned_doctor_id", 'HOSPITAL', 'SIGNED',
       now() - INTERVAL '50 minutes', now() - INTERVAL '55 minutes', NULL
FROM "visits" v JOIN "patients" p ON p."id" = v."patient_id"
WHERE p."patient_code" = 'PAT-D05';

INSERT INTO "prescriptions" ("prescription_code", "visit_id", "prescribing_doctor_id",
                             "fulfillment_choice", "status", "issued_at", "created_at", "replaces_prescription_id")
SELECT 'RX-D' || RIGHT(p."patient_code", 2), v."id", v."assigned_doctor_id", 'HOSPITAL', 'DISPENSED',
       CURRENT_DATE - 1 + TIME '10:00', CURRENT_DATE - 1 + TIME '09:55', NULL
FROM "visits" v JOIN "patients" p ON p."id" = v."patient_id"
WHERE p."patient_code" IN ('PAT-D25', 'PAT-D26', 'PAT-D27');

INSERT INTO "prescription_items" ("prescription_id", "medicine_id", "prescribed_quantity",
                                  "single_dose_quantity", "single_dose_unit", "dose_schedule_text",
                                  "frequency", "duration_days", "administration_route", "instructions")
SELECT pr."id", med."id", v."qty", 1, v."unit",
       '1 đơn vị mỗi ngày (mô phỏng; không phải hướng dẫn điều trị).',
       '1 lần/ngày', v."days", 'ORAL', 'Chỉ dành cho demo, KHÔNG sử dụng làm y lệnh thật.'
FROM (VALUES ('RX-D05', 'MED-001', 14::numeric, 'Viên', 14),
             ('RX-D05', 'MED-006', 30::numeric, 'Viên', 30),
             ('RX-D25', 'MED-001', 14::numeric, 'Viên', 14),
             ('RX-D26', 'MED-003', 14::numeric, 'Viên', 14),
             ('RX-D27', 'MED-009', 30::numeric, 'Viên', 30)
     ) v("rx_code", "med_code", "qty", "unit", "days")
JOIN "prescriptions" pr ON pr."prescription_code" = v."rx_code"
JOIN "medicines" med ON med."hospital_id" IN (SELECT "id" FROM _h) AND med."medicine_code" = v."med_code";

-- Medicine charges for the D05 prescription (chưa thanh toán).
INSERT INTO "visit_charges" ("visit_id", "prescription_id", "prescription_item_id", "medicine_id",
                             "quantity", "medicine_unit_price", "unit_price", "payment_requirement",
                             "charge_type", "status", "created_at")
SELECT pr."visit_id", pr."id", pi."id", pi."medicine_id", pi."prescribed_quantity", mp."price_amount",
       pi."prescribed_quantity" * mp."price_amount", 'REQUIRED', 'MEDICINE', 'ACTIVE',
       now() - INTERVAL '50 minutes'
FROM "prescriptions" pr
JOIN "prescription_items" pi ON pi."prescription_id" = pr."id"
JOIN "medicine_prices" mp ON mp."medicine_id" = pi."medicine_id"
                         AND mp."hospital_id" IN (SELECT "id" FROM _h)
                         AND mp."effective_to" IS NULL
WHERE pr."prescription_code" = 'RX-D05';

-- ---------------------------------------------------------------------------
-- 15. Queue entries (today + yesterday history)
-- ---------------------------------------------------------------------------
DROP TABLE IF EXISTS _queues;
CREATE TEMP TABLE _queues (
    "no" int NOT NULL,
    "kind" text NOT NULL,
    "doctor_code" text,
    "service_code" text,
    "room_code" text,
    "num" int NOT NULL,
    "queue_type" text NOT NULL,
    "status" text NOT NULL,
    "priority" text NOT NULL,
    "queue_date" date NOT NULL,
    "scheduled_at" timestamp,
    "arrived_at" timestamp NOT NULL,
    "called_at" timestamp,
    "started_at" timestamp,
    "completed_at" timestamp,
    "order_code" text
) ON COMMIT DROP;
INSERT INTO _queues VALUES
  ( 2,'EXAM','DOC-D001',NULL,NULL,1,'EXAMINATION','WAITING','NORMAL',CURRENT_DATE,NULL,now() - INTERVAL '34 minutes',NULL,NULL,NULL,NULL),
  ( 7,'EXAM','DOC-D011',NULL,NULL,1,'EXAMINATION','WAITING','NORMAL',CURRENT_DATE,NULL,now() - INTERVAL '20 minutes',NULL,NULL,NULL,NULL),
  ( 3,'EXAM','DOC-D002',NULL,NULL,1,'EXAMINATION','IN_CONSULTATION','NORMAL',CURRENT_DATE,NULL,now() - INTERVAL '39 minutes',now() - INTERVAL '28 minutes',now() - INTERVAL '20 minutes',NULL,NULL),
  ( 8,'EXAM','DOC-D011',NULL,NULL,2,'EXAMINATION','WAITING','NORMAL',CURRENT_DATE,NULL,now() - INTERVAL '16 minutes',NULL,NULL,NULL,NULL),
  ( 9,'EXAM','DOC-D016',NULL,NULL,2,'EXAMINATION','WAITING','NORMAL',CURRENT_DATE,NULL,now() - INTERVAL '11 minutes',NULL,NULL,NULL,NULL),
  ( 4,'EXAM','DOC-D005',NULL,NULL,1,'EXAMINATION','COMPLETED','NORMAL',CURRENT_DATE,NULL,now() - INTERVAL '119 minutes',now() - INTERVAL '118 minutes',now() - INTERVAL '115 minutes',now() - INTERVAL '100 minutes',NULL),
  (10,'EXAM','DOC-D016',NULL,NULL,3,'EXAMINATION','WAITING','NORMAL',CURRENT_DATE,NULL,now() - INTERVAL '17 minutes',NULL,NULL,NULL,NULL),
  ( 5,'EXAM','DOC-D006',NULL,NULL,1,'EXAMINATION','COMPLETED','NORMAL',CURRENT_DATE,NULL,now() - INTERVAL '149 minutes',now() - INTERVAL '145 minutes',now() - INTERVAL '140 minutes',now() - INTERVAL '110 minutes',NULL),
  (11,'EXAM','DOC-D006',NULL,NULL,2,'EXAMINATION','WAITING','NORMAL',CURRENT_DATE,NULL,now() - INTERVAL '9 minutes',NULL,NULL,NULL,NULL),
  (12,'EXAM','DOC-D011',NULL,NULL,3,'EXAMINATION','IN_CONSULTATION','ELDERLY',CURRENT_DATE,NULL,now() - INTERVAL '15 minutes',now() - INTERVAL '9 minutes',now() - INTERVAL '6 minutes',NULL,NULL),
  (13,'EXAM','DOC-D018',NULL,NULL,1,'EXAMINATION','WAITING','CHILD_UNDER_6',CURRENT_DATE,NULL,now() - INTERVAL '14 minutes',NULL,NULL,NULL,NULL),
  (14,'EXAM','DOC-D016',NULL,NULL,1,'EXAMINATION','WAITING','NORMAL',CURRENT_DATE,NULL,now() - INTERVAL '8 minutes',NULL,NULL,NULL,NULL),
  ( 4,'DIAG',NULL,'DIA-CBC','CLS205',1,'DIAGNOSTIC','COMPLETED','NORMAL',CURRENT_DATE,NULL,now() - INTERVAL '95 minutes',now() - INTERVAL '90 minutes',now() - INTERVAL '88 minutes',now() - INTERVAL '30 minutes','DIA-D04-01'),
  (25,'EXAM','DOC-D001',NULL,NULL,1,'EXAMINATION','COMPLETED','NORMAL',CURRENT_DATE - 1,CURRENT_DATE - 1 + TIME '08:10',CURRENT_DATE - 1 + TIME '08:05',CURRENT_DATE - 1 + TIME '08:15',CURRENT_DATE - 1 + TIME '08:20',CURRENT_DATE - 1 + TIME '10:30',NULL),
  (26,'EXAM','DOC-D005',NULL,NULL,1,'EXAMINATION','COMPLETED','NORMAL',CURRENT_DATE - 1,CURRENT_DATE - 1 + TIME '08:30',CURRENT_DATE - 1 + TIME '08:25',CURRENT_DATE - 1 + TIME '08:35',CURRENT_DATE - 1 + TIME '08:40',CURRENT_DATE - 1 + TIME '10:40',NULL),
  (27,'EXAM','DOC-D013',NULL,NULL,1,'EXAMINATION','COMPLETED','NORMAL',CURRENT_DATE - 1,CURRENT_DATE - 1 + TIME '09:00',CURRENT_DATE - 1 + TIME '08:55',CURRENT_DATE - 1 + TIME '09:05',CURRENT_DATE - 1 + TIME '09:10',CURRENT_DATE - 1 + TIME '11:00',NULL);

INSERT INTO "queue_entries" ("visit_id", "appointment_id", "service_point_id", "current_service_point_id",
                             "queue_date", "queue_number", "queue_type", "status", "scheduled_at",
                             "presence_status", "arrived_at", "arrival_class", "manual_priority",
                             "state_version", "ready_at", "called_at", "started_at", "completed_at",
                             "diagnostic_order_id")
SELECT v."id", v."appointment_id", sp."id", sp."id", q."queue_date", q."num", q."queue_type", q."status",
       COALESCE(q."scheduled_at", q."arrived_at"), 'PRESENT', q."arrived_at", 'ON_TIME_OR_GRACE', q."priority",
       CASE WHEN q."completed_at" IS NOT NULL OR q."started_at" IS NOT NULL THEN 2 ELSE 1 END,
       q."arrived_at", q."called_at", q."started_at", q."completed_at", o."id"
FROM _queues q
JOIN "patients" p ON p."patient_code" = 'PAT-D' || LPAD(q."no"::text, 2, '0')
JOIN "visits" v ON v."patient_id" = p."id"
JOIN "queue_service_points" sp ON sp."hospital_id" IN (SELECT "id" FROM _h)
     AND ((q."kind" = 'EXAM'
           AND sp."point_type" = 'DOCTOR'
           AND sp."doctor_id" = (SELECT "id" FROM "doctors" WHERE "hospital_id" IN (SELECT "id" FROM _h) AND "doctor_code" = q."doctor_code"))
       OR (q."kind" = 'DIAG'
           AND sp."point_type" = 'DIAGNOSTIC'
           AND sp."service_id" = (SELECT "id" FROM "services" WHERE "hospital_id" IN (SELECT "id" FROM _h) AND "service_code" = q."service_code")
           AND sp."room_id" = (SELECT "id" FROM "hospital_rooms" WHERE "hospital_id" IN (SELECT "id" FROM _h) AND "room_code" = q."room_code")))
LEFT JOIN "diagnostic_orders" o ON o."order_code" = q."order_code";

UPDATE "diagnostic_orders" o
SET "queue_entry_id" = q."id"
FROM "queue_entries" q
WHERE q."diagnostic_order_id" = o."id";

-- ---------------------------------------------------------------------------
-- 16. Diagnostic result PENDING_VERIFY for D04
-- ---------------------------------------------------------------------------
INSERT INTO "diagnostic_results" ("diagnostic_order_id", "status", "finalized_at", "finalized_by_staff_id")
SELECT o."id", 'PENDING_VERIFY', NULL, NULL
FROM "diagnostic_orders" o
WHERE o."order_code" = 'DIA-D04-01';

INSERT INTO "diagnostic_result_versions" ("diagnostic_result_id", "version_no", "result_text", "conclusion",
                                          "report_file_url", "entered_by_staff_id", "entered_at",
                                          "is_finalized", "verified_by_staff_id", "verified_at", "correction_reason")
SELECT r."id", 1,
       'Kết quả trong khoảng theo dõi (giả lập, không dùng chẩn đoán).',
       'Đã hoàn tất đo/khảo sát (dữ liệu demo).',
       NULL, ktv."id", now() - INTERVAL '20 minutes', FALSE, NULL, NULL, NULL
FROM "diagnostic_results" r
JOIN "diagnostic_orders" o ON o."id" = r."diagnostic_order_id"
JOIN "staff" ktv ON ktv."hospital_id" IN (SELECT "id" FROM _h) AND ktv."staff_code" = 'STF-D021'
WHERE o."order_code" = 'DIA-D04-01';

-- ---------------------------------------------------------------------------
-- 17. Payments + allocations for settled charges
--    Paid: D02 exam, D03 exam, D04 exam + CBC, D05 exam, D07..D14 exam,
--          D25..D27 exam.
-- ---------------------------------------------------------------------------
DROP TABLE IF EXISTS _paid_source;
CREATE TEMP TABLE _paid_source ON COMMIT DROP AS
SELECT p."patient_code", v."id" AS "visit_id", c."id" AS "charge_id", c."charge_type",
       c."unit_price", c."created_at" AS "charge_created_at",
       COALESCE(o."order_code", '') AS "order_suffix"
FROM "visits" v
JOIN "patients" p ON p."id" = v."patient_id"
JOIN "visit_charges" c ON c."visit_id" = v."id"
LEFT JOIN "diagnostic_orders" o ON o."id" = c."diagnostic_order_id"
WHERE (c."charge_type" = 'EXAMINATION'
       AND p."patient_code" IN ('PAT-D02','PAT-D03','PAT-D04','PAT-D05',
                                'PAT-D07','PAT-D08','PAT-D09','PAT-D10',
                                'PAT-D11','PAT-D12','PAT-D13','PAT-D14',
                                'PAT-D25','PAT-D26','PAT-D27'))
   OR (c."charge_type" = 'DIAGNOSTIC' AND p."patient_code" = 'PAT-D04');

INSERT INTO "payments" ("payment_code", "visit_id", "amount", "external_reference", "status",
                        "paid_at", "created_at", "visit_charge_id", "payment_scope",
                        "payment_method", "collected_by_staff_id", "idempotency_key")
SELECT 'PAY-' || s."patient_code" || '-' || CASE s."charge_type" WHEN 'EXAMINATION' THEN 'EXAM' ELSE 'DIA' END
           || CASE WHEN s."order_suffix" = '' THEN '' ELSE '-' || s."order_suffix" END,
       s."visit_id", s."unit_price",
       'DEMO-' || s."patient_code" || '-' || s."charge_type",
       'PAID', s."charge_created_at" + INTERVAL '5 minutes', s."charge_created_at",
       s."charge_id", 'CHARGE',
       CASE WHEN s."patient_code" = 'PAT-D02' THEN 'CASH' ELSE 'VIETQR' END,
       CASE WHEN s."patient_code" = 'PAT-D02'
            THEN (SELECT st."id" FROM "staff" st JOIN "users" u ON u."id" = st."user_id"
                  WHERE u."email" = 'reception01@medflow.test'
                    AND st."hospital_id" IN (SELECT "id" FROM _h)) END,
       'seed-demo-pay-' || s."patient_code" || '-' || s."charge_type" || s."order_suffix"
FROM _paid_source s;

INSERT INTO "payment_allocations" ("payment_id", "visit_charge_id", "visit_id",
                                   "allocated_amount", "status", "created_at")
SELECT p."id", p."visit_charge_id", p."visit_id", p."amount", 'PAID', p."created_at"
FROM "payments" p
WHERE p."idempotency_key" LIKE 'seed-demo-pay-%'
  AND p."visit_charge_id" IS NOT NULL;

-- ---------------------------------------------------------------------------
-- 18. Medical records + diagnoses (D05 conclusion, D25..D27 yesterday history)
-- ---------------------------------------------------------------------------
INSERT INTO "medical_records" ("visit_id", "created_by_doctor_id", "status", "finalized_at")
SELECT v."id", v."assigned_doctor_id", 'FINALIZED', v."completed_at"
FROM "visits" v
JOIN "patients" p ON p."id" = v."patient_id"
WHERE p."patient_code" IN ('PAT-D05','PAT-D25','PAT-D26','PAT-D27');

INSERT INTO "medical_record_revisions" ("medical_record_id", "revision_no", "presenting_complaint",
                                        "symptom_history", "relevant_history_allergies", "vital_signs",
                                        "clinical_findings", "clinical_conclusion", "edited_by_doctor_id",
                                        "recorded_at", "is_confirmed", "amendment_reason")
SELECT mr."id", 1, v."complaint",
       'Triệu chứng mức độ nhẹ, theo dõi ngoại trú (demo).',
       'Chưa ghi nhận dị ứng (chỉ là dữ liệu demo, không phải xác nhận y tế).',
       v."vitals"::jsonb,
       'Khám lâm sàng ổn định (nội dung mô phỏng).',
       v."conclusion", mr."created_by_doctor_id", mr."finalized_at" - INTERVAL '5 minutes', TRUE, NULL
FROM (VALUES
        ('PAT-D05','Đau thượng vị, ợ nóng','Đau dạ dày - kết quả minh họa.','{"bp_systolic_mmhg":118,"bp_diastolic_mmhg":75,"pulse_bpm":76,"temperature_c":36.6,"spo2_percent":98,"height_cm":160,"weight_kg":55}'),
        ('PAT-D25','Tái khám tim mạch','Tăng huyết áp vô căn (nguyên phát) - kết quả minh họa.','{"bp_systolic_mmhg":138,"bp_diastolic_mmhg":86,"pulse_bpm":78,"temperature_c":36.5,"spo2_percent":98,"height_cm":165,"weight_kg":62}'),
        ('PAT-D26','Đau dạ dày','Bệnh trào ngược dạ dày - thực quản không có viêm thực quản - kết quả minh họa.','{"bp_systolic_mmhg":122,"bp_diastolic_mmhg":78,"pulse_bpm":74,"temperature_c":36.7,"spo2_percent":99,"height_cm":170,"weight_kg":68}'),
        ('PAT-D27','Đau lưng mạn tính','Đau vùng thắt lưng - kết quả minh họa.','{"bp_systolic_mmhg":126,"bp_diastolic_mmhg":80,"pulse_bpm":72,"temperature_c":36.4,"spo2_percent":98,"height_cm":172,"weight_kg":70}')
     ) v("patient_code","complaint","conclusion","vitals")
JOIN "patients" p ON p."patient_code" = v."patient_code"
JOIN "visits" vis ON vis."patient_id" = p."id"
JOIN "medical_records" mr ON mr."visit_id" = vis."id";

INSERT INTO "visit_diagnoses" ("visit_id", "icd10_code_id", "is_primary", "code_snapshot", "name_snapshot",
                               "catalog_version", "clinical_diagnosis", "status", "confirmed_at",
                               "recorded_by_doctor_id", "recorded_at")
SELECT v."id", icd."id", TRUE, icd."code", icd."name_vi", icd."catalog_version",
       d."clinical_text", 'CONFIRMED', v."completed_at", v."assigned_doctor_id",
       v."completed_at" - INTERVAL '5 minutes'
FROM (VALUES
        ('PAT-D05','K29.5','Viêm dạ dày mạn tính (demo)'),
        ('PAT-D25','I10','Tăng huyết áp vô căn (nguyên phát) (demo)'),
        ('PAT-D26','K21.9','Bệnh trào ngược dạ dày - thực quản (demo)'),
        ('PAT-D27','M54.5','Đau vùng thắt lưng (demo)')
     ) d("patient_code","icd_code","clinical_text")
JOIN "patients" p ON p."patient_code" = d."patient_code"
JOIN "visits" v ON v."patient_id" = p."id"
JOIN "icd10_codes" icd ON icd."code" = d."icd_code";

-- ---------------------------------------------------------------------------
-- 19. One stock batch at counter P01: MED-001, 100 units, expires +12 months
-- ---------------------------------------------------------------------------
INSERT INTO "medicine_batches" ("medicine_id", "batch_number", "received_at", "expiry_date",
                                "quantity_on_hand", "is_blocked")
SELECT m."id", 'LOT-D-P01-001', now(), (CURRENT_DATE + INTERVAL '12 months')::date, 100, FALSE
FROM "medicines" m
WHERE m."hospital_id" IN (SELECT "id" FROM _h) AND m."medicine_code" = 'MED-001';

COMMIT;

-- Post-run sanity (optional):
-- SELECT count(*) FILTER (WHERE doctor_code LIKE 'DOC-D%') FROM doctors;   -- 20
-- SELECT count(*) FILTER (WHERE patient_code LIKE 'PAT-D%') FROM patients; -- 32
-- SELECT count(*) FILTER (WHERE appointment_code LIKE 'APT-D%') FROM appointments; -- 26
--
-- Demo accounts: every account uses password Demo@12345. Reception desk
-- (check-in + examination fee): reception01@medflow.test / reception02@medflow.test.
--
-- Today's live check-in cases (appointment only — no visit, no queue entry;
-- the reception desk checks them in live):
--   PAT-D31 | BS Nguyễn Minh Đức (DOC-D001) | phòng A201 | now()+15 phút | UNPAID (chưa có payment)
--   PAT-D32 | BS Trần Thu Hà     (DOC-D002) | phòng A202 | now()+30 phút | CONFIRMED (đã thanh toán online)
-- Both clamp to 23:50 on the same day when now()+offset would cross midnight.

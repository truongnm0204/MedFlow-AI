-- ============================================================================
-- Live patch: scenario G (queue-hold RETURN_CONSULTATION) for medflow_demo_2212.
-- IDEMPOTENT — safe to run twice. Only INSERT/UPDATE rows owned by this patch:
--   users patient.2212.g/h1/h2@demo2212.medflow.vn, patients PAT-2006/2007/2008,
--   visits VIS-202612-G*, queue entries at service point 103 (DOC-006, room 15),
--   one evening examination_slot for doctor 6 room 15 on 22/12.
-- Never touches scenario A–F rows, other rooms' queues, or other patients.
--
-- Demo-now anchor: max(called_at) today is 19:40+; the patch computes
-- NOW_LOCAL = max(19:40, DB wall clock advanced) and sets hold_expires_at per
-- the PM update: build-time + 40 minutes (diem xuat phat dung san), NOT +15.
-- Applied via: docker exec -i medflow-postgres psql -U postgres -d medflow_demo_2212 -f -
-- ============================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- 0) Evening slot for DOC-006 (doctor 6, service 2, room 15) 17:00-21:00 on
--    22/12 so he is no longer "Ngoai ca truc" at demo-now (~19:40+).
--    Idempotent: skipped when a doctor-6 slot already starts at 17:00.
-- ---------------------------------------------------------------------------
INSERT INTO examination_slots (id, service_id, doctor_id, room_id, starts_at, ends_at, capacity, status)
SELECT 60201, 2, 6, 15,
       '2026-12-22 17:00:00', '2026-12-22 21:00:00', 3, 'OPEN'
WHERE NOT EXISTS (
    SELECT 1 FROM examination_slots
    WHERE doctor_id = 6 AND starts_at = '2026-12-22 17:00:00')
  AND NOT EXISTS (
    SELECT 1 FROM examination_slots
    WHERE room_id = 15 AND starts_at = '2026-12-22 17:00:00' AND doctor_id IS DISTINCT FROM 6 AND status <> 'CLOSED');

-- Fallback: if id 60201 was somehow taken by another row, insert with next free id.
INSERT INTO examination_slots (id, service_id, doctor_id, room_id, starts_at, ends_at, capacity, status)
SELECT (SELECT max(id) + 1 FROM examination_slots), 2, 6, 15,
       '2026-12-22 17:00:00', '2026-12-22 21:00:00', 3, 'OPEN'
WHERE NOT EXISTS (
    SELECT 1 FROM examination_slots
    WHERE doctor_id = 6 AND starts_at = '2026-12-22 17:00:00')
  AND EXISTS (SELECT 1 FROM examination_slots WHERE id = 60201 AND doctor_id IS DISTINCT FROM 6);

-- ---------------------------------------------------------------------------
-- 1) Users + patients: G (PAT-2006), H1 (PAT-2007), H2 (PAT-2008).
--    Password hash copied verbatim from patient.2212.a (Demo@12345, PBKDF2).
-- ---------------------------------------------------------------------------
INSERT INTO users (id, email, password_hash, auth_provider, status, email_verified_at, failed_login_attempts, locked_until)
SELECT x.id, x.email,
       'AQAAAAIAAYagAAAAEBo+09S/ZoecEwLG1Q1yVDz5Gi4qVjfVdQsnM3f0nlTyc6477S1V/Ibmq2sJCJ3w3g==',
       'LOCAL', 'ACTIVE', '2026-12-19 08:00:00', 0, NULL
FROM (VALUES
    (3142, 'patient.2212.g@demo2212.medflow.vn'),
    (3143, 'patient.2212.h1@demo2212.medflow.vn'),
    (3144, 'patient.2212.h2@demo2212.medflow.vn')
) AS x(id, email)
WHERE NOT EXISTS (SELECT 1 FROM users u WHERE u.email = x.email);

INSERT INTO user_roles (user_id, role_id)
SELECT x.id, 1
FROM (VALUES (3142), (3143), (3144)) AS x(id)
WHERE EXISTS (SELECT 1 FROM users u WHERE u.id = x.id)
  AND NOT EXISTS (SELECT 1 FROM user_roles ur WHERE ur.user_id = x.id AND ur.role_id = 1);

INSERT INTO patients (id, user_id, patient_code, full_name, date_of_birth, gender, phone, email,
                      identification_hash, identification_last4, status, address, blood_type,
                      identification_hash_hmac, hash_version, emergency_contact_name,
                      emergency_contact_relationship, emergency_contact_phone,
                      identity_status, unverified_reason, identity_note)
SELECT x.id, x.uid, x.code, x.name, x.dob::date, x.gender, x.phone, x.email,
       x.idhash, x.last4, 'ACTIVE',
       'So 12 ngo 5 pho Le Duan, Phuong Ben Nghe, Quan 1, TP. Ho Chi Minh',
       x.blood, NULL, NULL, 'Nguoi than demo', 'Con', '0812345678',
       'VERIFIED', NULL, NULL
FROM (VALUES
    (2142, 3142, 'PAT-2006', 'Doan Van Giang (G)',  '1988-03-14', 'MALE',   '0909111001',
     'patient.2212.g@demo2212.medflow.vn',
     '9f3a2c1d0e4b5a69788f1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e6f7a8b9c0d1e2f', '6201', 'O+'),
    (2143, 3143, 'PAT-2007', 'Bui Thi Ha (H1)',     '1995-06-21', 'FEMALE', '0909111002',
     'patient.2212.h1@demo2212.medflow.vn',
     '1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b1c2d3e4f5a6b7c8d9e0f1a2b', '6202', 'A+'),
    (2144, 3144, 'PAT-2008', 'Ngo Van Hung (H2)',   '1990-11-02', 'MALE',   '0909111003',
     'patient.2212.h2@demo2212.medflow.vn',
     '2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b1c2d3e4f5a6b7c8d9e0f1a2b3c', '6203', 'B+')
) AS x(id, uid, code, name, dob, gender, phone, email, idhash, last4, blood)
WHERE NOT EXISTS (SELECT 1 FROM patients p WHERE p.patient_code = x.code);

-- Keep identification hashes unique across reruns: they are constants above, so a
-- second run hits the patient_code guard and inserts nothing. Verified.

-- ---------------------------------------------------------------------------
-- 2) G's completed morning consultation chain TODAY at DOC-006/room 15:
--    visit (COMPLETED chain, currently RETURN_CONSULTATION), exam queue COMPLETED,
--    one required diagnostic_order COMPLETED with a FINALIZED diagnostic_result
--    (+version), diagnosis + finalized record, exam+diagnostic charges PAID.
--    The finalized required result is what lets RESULT_CONCLUSION proceed and
--    keeps PendingRequiredResults=false in the ordering engine.
-- ---------------------------------------------------------------------------

-- visit G (morning consult, 08:00-08:30). Idempotent on visit_code.
INSERT INTO visits (id, visit_code, patient_id, appointment_id, assigned_doctor_id,
                    examination_room_id, checked_in_by_staff_id, reason_for_visit, status,
                    checked_in_at, completed_at, completed_by_doctor_id, ready_for_return_at,
                    last_present_date, presence_state, last_resumed_at,
                    presence_session_no, administrative_status,
                    visit_purpose, confirmed_price_amount, confirmed_price_source,
                    confirmed_price_version, confirmed_price_doctor_id, confirmed_price_at)
SELECT 3089, 'VIS-202612-G001', 2142, NULL, 6, 15, 138,
       'Dau thuong vi, o hoi keo dai — kham sang, lam xet nghiem roi quay lai doc ket qua',
       'RETURN_CONSULTATION',
       '2026-12-22 08:00:00', NULL, NULL,
       '2026-12-22 19:30:00',
       '2026-12-22', 'PRESENT', '2026-12-22 19:30:00',
       2, 'PENDING',
       'FIRST_VISIT', 200000, 'SERVICE_DEFAULT', '2026-01-01', 6, '2026-12-22 08:00:00'
WHERE EXISTS (SELECT 1 FROM patients WHERE patient_code = 'PAT-2006')
  AND NOT EXISTS (SELECT 1 FROM visits WHERE visit_code = 'VIS-202612-G001');

-- G morning exam queue (COMPLETED) at point 103.
INSERT INTO queue_entries (id, visit_id, appointment_id, service_point_id, current_service_point_id,
                           queue_date, queue_number, queue_type, status, scheduled_at,
                           presence_status, arrived_at, arrival_class, manual_priority, state_version,
                           ready_at, called_at, started_at, completed_at, blocked_reason,
                           backfilled_at, backfill_reason, idempotency_key, coordination_purpose,
                           diagnostic_order_id, prescription_id, source, presence_confirmed_at,
                           original_called_at, hold_expires_at)
SELECT 10156, 3089, NULL, 103, 103,
       '2026-12-22', 1, 'EXAMINATION', 'COMPLETED', NULL,
       'PRESENT', '2026-12-22 08:00:00', 'WALK_IN', NULL, 1,
       '2026-12-22 08:00:00', '2026-12-22 08:05:00', '2026-12-22 08:07:00', '2026-12-22 08:30:00', NULL,
       NULL, NULL, NULL, NULL,
       NULL, NULL, 'MANUAL', '2026-12-22 08:00:00',
       NULL, NULL
WHERE EXISTS (SELECT 1 FROM visits WHERE visit_code = 'VIS-202612-G001')
  AND NOT EXISTS (SELECT 1 FROM queue_entries WHERE id = 10156);

-- G diagnostic order (Cong thuc mau, service 11) COMPLETED + FINALIZED result + version.
INSERT INTO diagnostic_orders (id, order_code, visit_id, ordering_doctor_id, service_id,
                               queue_entry_id, instruction, required_for_conclusion, priority,
                               status, confirmed_by_staff_id, confirmed_at, ordered_at,
                               selection_status, assigned_service_point_id, sequence_no)
SELECT 7051, 'DIA-2212-G001', 3089, 6, 11,
       NULL, 'Thuc hien theo chi dinh lam sang.', true, 'NORMAL',
       'COMPLETED', 151, '2026-12-22 08:32:00', '2026-12-22 08:32:00',
       'ACCEPTED', 201, 1
WHERE EXISTS (SELECT 1 FROM visits WHERE visit_code = 'VIS-202612-G001')
  AND NOT EXISTS (SELECT 1 FROM diagnostic_orders WHERE order_code = 'DIA-2212-G001');

INSERT INTO diagnostic_results (id, diagnostic_order_id, status, finalized_at, finalized_by_staff_id)
SELECT 8014, 7051, 'FINALIZED', '2026-12-22 09:10:00', 151
WHERE EXISTS (SELECT 1 FROM diagnostic_orders WHERE order_code = 'DIA-2212-G001')
  AND NOT EXISTS (SELECT 1 FROM diagnostic_results WHERE diagnostic_order_id = 7051);

INSERT INTO diagnostic_result_versions (id, diagnostic_result_id, version_no, result_text, conclusion,
                                        report_file_url, entered_by_staff_id, entered_at,
                                        is_finalized, verified_by_staff_id, verified_at, correction_reason)
SELECT 9017, 8014, 1,
       'Ket qua trong gioi han tham chieu, khong phat hien bat thuong cap tinh.',
       'Binh thuong', NULL, 152, '2026-12-22 09:05:00',
       true, 151, '2026-12-22 09:10:00', NULL
WHERE EXISTS (SELECT 1 FROM diagnostic_results WHERE id = 8014)
  AND NOT EXISTS (SELECT 1 FROM diagnostic_result_versions WHERE id = 9017);

-- G diagnosis (provisional, awaiting conclusion) + finalized draft record.
INSERT INTO visit_diagnoses (id, visit_id, icd10_code_id, is_primary, code_snapshot, name_snapshot,
                             catalog_version, clinical_diagnosis, status, confirmed_at,
                             recorded_by_doctor_id, recorded_at)
SELECT 14075, 3089, (SELECT id FROM icd10_codes WHERE code = 'K29.7' LIMIT 1), true,
       'K29.7', 'Viem da day, khong dac hieu', 'ICD10-VN-2021',
       'Nghi viem da day, da co ket qua xet nghiem — cho bac si ket luan.',
       'PROVISIONAL', NULL, 6, '2026-12-22 08:30:00'
WHERE EXISTS (SELECT 1 FROM visits WHERE visit_code = 'VIS-202612-G001')
  AND NOT EXISTS (SELECT 1 FROM visit_diagnoses WHERE id = 14075);

-- CRITICAL (1-visit return structure, matches A/E): the record must be DRAFT, NOT
-- finalized. It is only FINALIZED when the doctor clicks "Hoan tat luot kham" at the
-- end of the return session. A FINALIZED record makes ConsultationWorkspaceService
-- treat the case as closed (canEditClinical=false; record-diagnosis / complete-visit
-- blocked) — exactly the defect this patch's second iteration fixes.
INSERT INTO medical_records (id, visit_id, created_by_doctor_id, status, finalized_at)
SELECT 15074, 3089, 6, 'DRAFT', NULL
WHERE EXISTS (SELECT 1 FROM visits WHERE visit_code = 'VIS-202612-G001')
  AND NOT EXISTS (SELECT 1 FROM medical_records WHERE id = 15074);

-- If an earlier (buggy) run already inserted the record as FINALIZED and the return
-- session has not completed yet, repair it in place to DRAFT. Rows owned by this patch.
UPDATE medical_records
SET status = 'DRAFT', finalized_at = NULL
WHERE id = 15074 AND visit_id = 3089
  AND finalized_at IS NOT NULL
  AND EXISTS (SELECT 1 FROM visits v WHERE v.id = 3089 AND v.status <> 'COMPLETED');

INSERT INTO medical_record_revisions (id, medical_record_id, revision_no, presenting_complaint,
                                      symptom_history, relevant_history_allergies, vital_signs,
                                      clinical_findings, clinical_conclusion, edited_by_doctor_id,
                                      recorded_at, is_confirmed, amendment_reason,
                                      clinical_progression_note, clinical_interpretation,
                                      treatment_plan, discharge_instructions,
                                      follow_up_instructions, follow_up_date, warning_signs)
SELECT 16083, 15074, 1,
       'Dau thuong vi, o hoi keo dai',
       'Khoi phat vai ngay truoc, khong sot cao, an uong giam nhe.',
       'Khong ghi nhan di ung thuoc.',
       '{"bp_systolic_mmhg": 118, "bp_diastolic_mmhg": 76, "pulse_bpm": 74, "temperature_c": 36.5, "spo2_percent": 98, "height_cm": 163, "weight_kg": 58}',
       'Tinh tao, niem mac hong, tim phoi khong bat thuong cap.',
       NULL,  -- no clinical_conclusion yet: step 4 produces it during the live return session
       6, '2026-12-22 08:30:00', false, NULL,  -- is_confirmed=false: matches E mid-return structure
       'Dien tien on dinh trong ngay.', 'Cho doc ket qua can lam sang.',
       'Dieu tri noi khoa, theo doi trieu chung.', 'Tai kham theo hen, dung thuoc dung lieu.',
       'Tai kham sau 7-14 ngay neu con trieu chung.', NULL, 'Sot cao, dau tang, kho tho.'
WHERE EXISTS (SELECT 1 FROM medical_records WHERE id = 15074)
  AND NOT EXISTS (SELECT 1 FROM medical_record_revisions WHERE id = 16083);

-- Repair revision 1 confirmation state on re-run (same owner-guard as above).
UPDATE medical_record_revisions
SET is_confirmed = false, clinical_conclusion = NULL
WHERE medical_record_id = 15074 AND revision_no = 1
  AND is_confirmed = true
  AND EXISTS (SELECT 1 FROM visits v WHERE v.id = 3089 AND v.status <> 'COMPLETED');

-- G charges: exam + diagnostic, both PAID this morning.
INSERT INTO visit_charges (id, visit_id, service_id, diagnostic_order_id, unit_price,
                           payment_requirement, charge_type, status, created_at, cancelled_at,
                           prescription_id, prescription_item_id, medicine_id, quantity,
                           medicine_unit_price, price_source, price_version, price_doctor_id,
                           price_confirmed_at)
SELECT x.cid, 3089, x.svc, x.ord, x.price, 'REQUIRED', x.ctype, 'ACTIVE',
       '2026-12-22 08:00:00', NULL, NULL, NULL, NULL, NULL, NULL,
       'SERVICE_DEFAULT', '2026-01-01', 6, '2026-12-22 08:00:00'
FROM (VALUES
    (7159, 1::int, NULL::bigint, 200000::int, 'EXAMINATION'::text),
    (7160, 11,     7051,         80000,        'DIAGNOSTIC')
) AS x(cid, svc, ord, price, ctype)
WHERE EXISTS (SELECT 1 FROM visits WHERE visit_code = 'VIS-202612-G001')
  AND NOT EXISTS (SELECT 1 FROM visit_charges WHERE id = x.cid);

INSERT INTO payments (id, payment_code, visit_id, amount, external_reference, status, paid_at,
                      created_at, visit_charge_id, payment_scope, payment_method,
                      collected_by_staff_id, idempotency_key)
SELECT 7091, 'PAY-2212-G001', 3089, 280000, NULL, 'PAID', '2026-12-22 08:35:00',
       '2026-12-22 08:35:00', NULL, 'ALLOCATED', 'CASH', 138, 'seed-2212-pay-g001'
WHERE EXISTS (SELECT 1 FROM visits WHERE visit_code = 'VIS-202612-G001')
  AND NOT EXISTS (SELECT 1 FROM payments WHERE payment_code = 'PAY-2212-G001');

INSERT INTO payment_allocations (id, payment_id, visit_charge_id, visit_id, allocated_amount,
                                 status, created_at)
SELECT x.aid, 7091, x.cid, 3089, x.amount, 'PAID', '2026-12-22 08:35:00'
FROM (VALUES (20159, 7159, 200000), (20160, 7160, 80000)) AS x(aid, cid, amount)
WHERE EXISTS (SELECT 1 FROM payments WHERE payment_code = 'PAY-2212-G001')
  AND NOT EXISTS (SELECT 1 FROM payment_allocations WHERE id = x.aid);

-- ---------------------------------------------------------------------------
-- 3) H1 / H2: walk-in exam patients, PRESENT, exam fee PAID, no appointment
--    today (arrival_class WALK_IN — no appointment-time protection).
-- ---------------------------------------------------------------------------
INSERT INTO visits (id, visit_code, patient_id, appointment_id, assigned_doctor_id,
                    examination_room_id, checked_in_by_staff_id, reason_for_visit, status,
                    checked_in_at, completed_at, completed_by_doctor_id, ready_for_return_at,
                    last_present_date, presence_state, last_resumed_at,
                    presence_session_no, administrative_status,
                    visit_purpose, confirmed_price_amount, confirmed_price_source,
                    confirmed_price_version, confirmed_price_doctor_id, confirmed_price_at)
SELECT x.vid, x.vcode, x.pid, NULL, 6, 15, 138,
       x.reason, 'WAITING',
       x.cin, NULL, NULL, NULL,
       '2026-12-22', 'PRESENT', x.cin,
       1, 'PENDING',
       'FIRST_VISIT', 200000, 'SERVICE_DEFAULT', '2026-01-01', 6, x.cin
FROM (VALUES
    (3090, 'VIS-202612-H101', 2143, 'Met moi, dau dau nhe — kham suc khoe dinh ky',
     '2026-12-22 19:20:00'::timestamp),
    (3091, 'VIS-202612-H201', 2144, 'Ho, ngua hong — kham benh truc tiep',
     '2026-12-22 19:25:00'::timestamp)
) AS x(vid, vcode, pid, reason, cin)
WHERE EXISTS (SELECT 1 FROM patients WHERE id = x.pid)
  AND NOT EXISTS (SELECT 1 FROM visits WHERE visit_code = x.vcode);

INSERT INTO queue_entries (id, visit_id, appointment_id, service_point_id, current_service_point_id,
                           queue_date, queue_number, queue_type, status, scheduled_at,
                           presence_status, arrived_at, arrival_class, manual_priority, state_version,
                           ready_at, called_at, started_at, completed_at, blocked_reason,
                           backfilled_at, backfill_reason, idempotency_key, coordination_purpose,
                           diagnostic_order_id, prescription_id, source, presence_confirmed_at,
                           original_called_at, hold_expires_at)
SELECT x.qid, x.vid, NULL, 103, 103,
       '2026-12-22', x.qnum, 'EXAMINATION', 'WAITING', NULL,
       'PRESENT', x.arr, 'WALK_IN', NULL, 1,
       x.arr, NULL, NULL, NULL, NULL,
       NULL, NULL, NULL, NULL,
       NULL, NULL, 'MANUAL', x.arr,
       NULL, NULL
FROM (VALUES
    (10158, 3090, 3, '2026-12-22 19:20:00'::timestamp),
    (10159, 3091, 4, '2026-12-22 19:25:00'::timestamp)
) AS x(qid, vid, qnum, arr)
WHERE EXISTS (SELECT 1 FROM visits WHERE id = x.vid)
  AND NOT EXISTS (SELECT 1 FROM queue_entries WHERE id = x.qid);

INSERT INTO visit_charges (id, visit_id, service_id, diagnostic_order_id, unit_price,
                           payment_requirement, charge_type, status, created_at, cancelled_at,
                           prescription_id, prescription_item_id, medicine_id, quantity,
                           medicine_unit_price, price_source, price_version, price_doctor_id,
                           price_confirmed_at)
SELECT x.cid, x.vid, 1, NULL, 200000, 'REQUIRED', 'EXAMINATION', 'ACTIVE',
       x.arr, NULL, NULL, NULL, NULL, NULL, NULL,
       'SERVICE_DEFAULT', '2026-01-01', 6, x.arr
FROM (VALUES
    (7161, 3090, '2026-12-22 19:20:00'::timestamp),
    (7162, 3091, '2026-12-22 19:25:00'::timestamp)
) AS x(cid, vid, arr)
WHERE EXISTS (SELECT 1 FROM visits WHERE id = x.vid)
  AND NOT EXISTS (SELECT 1 FROM visit_charges WHERE id = x.cid);

INSERT INTO payments (id, payment_code, visit_id, amount, external_reference, status, paid_at,
                      created_at, visit_charge_id, payment_scope, payment_method,
                      collected_by_staff_id, idempotency_key)
SELECT x.pid2, x.pcode, x.vid, 200000, NULL, 'PAID', x.arr, x.arr, NULL,
       'ALLOCATED', 'CASH', 138, x.ikey
FROM (VALUES
    (7092, 'PAY-2212-H101', 3090, '2026-12-22 19:20:00'::timestamp, 'seed-2212-pay-h101'),
    (7093, 'PAY-2212-H201', 3091, '2026-12-22 19:25:00'::timestamp, 'seed-2212-pay-h201')
) AS x(pid2, pcode, vid, arr, ikey)
WHERE EXISTS (SELECT 1 FROM visits WHERE id = x.vid)
  AND NOT EXISTS (SELECT 1 FROM payments WHERE payment_code = x.pcode);

INSERT INTO payment_allocations (id, payment_id, visit_charge_id, visit_id, allocated_amount,
                                 status, created_at)
SELECT x.aid, x.payid, x.cid, x.vid, 200000, 'PAID', x.arr
FROM (VALUES
    (20161, 7092, 7161, 3090, '2026-12-22 19:20:00'::timestamp),
    (20162, 7093, 7162, 3091, '2026-12-22 19:25:00'::timestamp)
) AS x(aid, payid, cid, vid, arr)
WHERE EXISTS (SELECT 1 FROM payments WHERE id = x.payid)
  AND NOT EXISTS (SELECT 1 FROM payment_allocations WHERE id = x.aid);

-- ---------------------------------------------------------------------------
-- 4) G's HELD RETURN_CONSULTATION queue entry at point 103.
--    queue_number 2 < H1/H2 (3/4); status WAITING + presence NOT_ARRIVED with
--    presence_confirmed_at NULL mirrors exactly what ReturnAutoEnrollmentService
--    mints for a return ticket. original_called_at anchors the original turn;
--    hold_expires_at = NOW_LOCAL + 40 minutes (PM update: build-time + 40,
--    diem xuat phat dung san). NOW_LOCAL is derived from the freshest demo
--    evidence: greatest(max(called_at) today, DB clock wall time).
--    On re-run the expiry is re-anchored forward (rows are owned by this patch).
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE _g_clock ON COMMIT DROP AS
SELECT greatest(
         coalesce((SELECT max(called_at) FROM queue_entries WHERE queue_date = '2026-12-22'),
                  '2026-12-22 19:40:00'::timestamp),
         now()::timestamp + interval '7 hours' - interval '7 hours'  -- host clock == VN wall clock reference
       ) AS now_local;

-- The DB server clock runs in the container's TZ; the authoritative demo clock is
-- the API dev clock (2026-12-22T14:50 PUT + real-time advance). max(called_at)
-- (19:40) is the best persistent floor; the +40 margin keeps the hold alive well
-- past demo-now even if wall time drifted. We therefore anchor strictly on the
-- maximum of the two, with a hard floor of 19:40.

INSERT INTO queue_entries (id, visit_id, appointment_id, service_point_id, current_service_point_id,
                           queue_date, queue_number, queue_type, status, scheduled_at,
                           presence_status, arrived_at, arrival_class, manual_priority, state_version,
                           ready_at, called_at, started_at, completed_at, blocked_reason,
                           backfilled_at, backfill_reason, idempotency_key, coordination_purpose,
                           diagnostic_order_id, prescription_id, source, presence_confirmed_at,
                           original_called_at, hold_expires_at)
SELECT 10157, 3089, NULL, 103, 103,
       '2026-12-22', 2, 'RETURN_CONSULTATION', 'WAITING', NULL,
       'NOT_ARRIVED', '2026-12-22 19:30:00', 'WALK_IN', NULL, 1,
       '2026-12-22 19:30:00', '2026-12-22 19:38:00', NULL, NULL, NULL,
       NULL, NULL, 'seed-2212-g-return', 'RESULT_CONCLUSION',
       NULL, NULL, 'AUTO_RETURN', NULL,
       '2026-12-22 19:38:00',
       (SELECT now_local FROM _g_clock) + interval '40 minutes'
WHERE EXISTS (SELECT 1 FROM visits WHERE visit_code = 'VIS-202612-G001')
  AND NOT EXISTS (SELECT 1 FROM queue_entries WHERE id = 10157);

-- Re-run: re-anchor the hold window forward so the scenario never goes stale.
-- GUARD: only while the entry is still in its pre-staged hold state (WAITING). Once
-- the doctor has called/started the return session (CALLED/IN_PROGRESS) the hold is
-- already consumed (hold_expires_at cleared by CallNext) and resetting presence/status
-- here would corrupt the live session — so those states are deliberately untouched.
UPDATE queue_entries
SET hold_expires_at = (SELECT now_local FROM _g_clock) + interval '40 minutes'
WHERE id = 10157
  AND status = 'WAITING'
  AND presence_status IN ('NOT_ARRIVED', 'LEFT');

-- Fairness rotation state row for point 103 (mirrors add_queue's fairness insert).
INSERT INTO queue_fairness_states (service_point_id, queue_date, consecutive_priority_started,
                                   last_started_queue_entry_id, policy_version)
SELECT 103, '2026-12-22', 0, NULL, 1
WHERE NOT EXISTS (SELECT 1 FROM queue_fairness_states
                  WHERE service_point_id = 103 AND queue_date = '2026-12-22');

COMMIT;

-- ---------------------------------------------------------------------------
-- Verification output (outside the transaction): rows + ordering proof inputs.
-- ---------------------------------------------------------------------------
\echo '=== scenario G rows ==='
SELECT q.id, q.queue_number, q.queue_type, q.status, q.presence_status,
       q.arrival_class, q.ready_at, q.original_called_at, q.hold_expires_at,
       q.coordination_purpose, q.source, v.visit_code, v.status AS visit_status
FROM queue_entries q JOIN visits v ON v.id = q.visit_id
WHERE q.id IN (10156, 10157, 10158, 10159)
ORDER BY q.queue_number;

\echo '=== hold expiry vs demo floor ==='
SELECT (SELECT max(called_at) FROM queue_entries WHERE queue_date='2026-12-22') AS demo_floor_called_at,
       (SELECT hold_expires_at FROM queue_entries WHERE id = 10157) AS g_hold_expires_at;

\echo '=== evening slot doctor 6 ==='
SELECT id, doctor_id, room_id, starts_at, ends_at, capacity, status
FROM examination_slots
WHERE doctor_id = 6 AND starts_at::date = '2026-12-22' ORDER BY starts_at;

\echo '=== room 15 active CALLED/IN_PROGRESS today (must be 0) ==='
SELECT count(*) AS active_in_room15
FROM queue_entries
WHERE queue_date = '2026-12-22' AND status IN ('CALLED','IN_PROGRESS')
  AND current_service_point_id IN (SELECT id FROM queue_service_points WHERE room_id = 15);

\echo '=== ordering replication (statusRank, tier, primaryTime for point 103 WAITING/READY) ==='
SELECT q.id, q.queue_number, q.queue_type, q.status, q.presence_status, q.arrival_class,
       q.ready_at, q.arrived_at, p.patient_code, p.full_name
FROM queue_entries q
JOIN visits v ON v.id = q.visit_id
JOIN patients p ON p.id = v.patient_id
WHERE q.queue_date = '2026-12-22' AND q.service_point_id = 103
  AND q.status IN ('WAITING','READY')
ORDER BY q.queue_number;

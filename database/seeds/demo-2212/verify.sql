-- Verification queries for the medflow_demo_2212 seed (demo 22/12/2026 ~15:00).
-- Apply: docker cp database/seeds/demo-2212/verify.sql medflow-postgres:/tmp/v2212.sql
--        docker exec medflow-postgres psql -U postgres -d medflow_demo_2212 -f /tmp/v2212.sql

-- 1. Queue density per room/point on the demo day, every status present.
SELECT q.service_point_id, sp.point_type, sp.name, q.queue_type, q.status, count(*) AS n
  FROM queue_entries q
  JOIN queue_service_points sp ON sp.id = q.service_point_id
 WHERE q.queue_date = '2026-12-22'
 GROUP BY 1,2,3,4,5
 ORDER BY 1,5;

-- 2. The five scenario patients must be exactly at their starting points.
SELECT p.patient_code, p.full_name, p.date_of_birth,
       date_part('year', age(date '2026-12-22', p.date_of_birth))::int AS age_at_demo,
       (SELECT count(*) FROM visits v WHERE v.patient_id = p.id
         AND v.checked_in_at::date = '2026-12-22') AS visits_today,
       (SELECT string_agg(a.status || ' ' || s.starts_at::time::text, '; ' ORDER BY s.starts_at)
          FROM appointments a JOIN examination_slots s ON s.id = a.slot_id
         WHERE a.patient_id = p.id AND s.starts_at::date = '2026-12-22') AS appointments_today
  FROM patients p
 WHERE p.patient_code IN ('PAT-2001','PAT-2002','PAT-2003','PAT-2004','PAT-2005')
 ORDER BY p.patient_code;
-- Expected: A/B/C/D/E visits_today = 0; A BOOKED 15:00, B BOOKED 14:30,
-- C NO_SHOW 13:30, D no appointment today, E no appointment today.
-- D age_at_demo >= 75.

-- 3. E's diagnostic orders exist, ordered 21/12, still pending.
SELECT o.order_code, o.service_id, s.service_code, o.status, o.ordered_at::date AS ordered_on
  FROM diagnostic_orders o
  JOIN services s ON s.id = o.service_id
  JOIN visits v ON v.id = o.visit_id
  JOIN patients p ON p.id = v.patient_id
 WHERE p.patient_code = 'PAT-2005'
 ORDER BY o.sequence_no;
-- Expected: two rows ORDERED (DIA-CBC2 + DIA-US-AB) ordered_on 2026-12-21.

-- 4. D's first visit exists with real ICD-10 diagnoses and a dispensed prescription.
SELECT v.visit_code, v.checked_in_at::date, d.code_snapshot, d.is_primary, rx.prescription_code, rx.status
  FROM visits v
  JOIN patients p ON p.id = v.patient_id
  LEFT JOIN visit_diagnoses d ON d.visit_id = v.id
  LEFT JOIN prescriptions rx ON rx.visit_id = v.id
 WHERE p.patient_code = 'PAT-2004'
 ORDER BY v.id, d.id;
-- Expected: one visit 2026-11-30, I10 primary + M54.5 secondary, RX DISPENSED.

-- 5. Every seeded diagnosis code exists in icd10_codes.
SELECT d.code_snapshot, count(*) AS uses,
       bool_and(EXISTS (SELECT 1 FROM icd10_codes c WHERE c.id = d.icd10_code_id)) AS catalog_link_ok
  FROM visit_diagnoses d
  JOIN visits v ON v.id = d.visit_id
  JOIN patients p ON p.id = v.patient_id
 WHERE p.patient_code LIKE 'PAT-2%'
 GROUP BY 1 ORDER BY 1;

-- 6. GI DOC-004 overload: afternoon slots at/near capacity.
SELECT s.starts_at::time AS slot_start, s.capacity,
       count(a.id) FILTER (WHERE a.status <> 'CANCELLED') AS booked
  FROM examination_slots s
  LEFT JOIN appointments a ON a.slot_id = s.id
 WHERE s.doctor_id = 4 AND s.starts_at::date = '2026-12-22' AND s.starts_at::time >= '13:00'
 GROUP BY 1,2 ORDER BY 1;
-- Expected: booked = 3/3 for 14:00-16:30 slots (đầy capacity).

-- 7. B scenario support: exactly 3 early arrivals waiting ahead of B's 14:30 slot.
SELECT q.queue_number, q.arrived_at::time, q.scheduled_at::time, q.arrival_class, q.status
  FROM queue_entries q
 WHERE q.service_point_id = 101 AND q.queue_date = '2026-12-22'
   AND q.arrival_class = 'EARLY' AND q.status = 'WAITING'
 ORDER BY q.arrived_at;
-- Expected: >= 3 rows, scheduled 15:30/16:00, arrived ~14:25-14:33.

-- 8. Idempotency: seed-owned rows, all re-created on every run.
SELECT 'patients' AS what, count(*) AS n FROM patients WHERE patient_code LIKE 'PAT-2%'
UNION ALL SELECT 'visits today', count(*) FROM visits v JOIN patients p ON p.id = v.patient_id
          WHERE p.patient_code LIKE 'PAT-2%'
UNION ALL SELECT 'queue 22/12', count(*) FROM queue_entries WHERE queue_date = '2026-12-22'
UNION ALL SELECT 'orders', count(*) FROM diagnostic_orders WHERE order_code LIKE 'DIA-2212-%'
UNION ALL SELECT 'rx', count(*) FROM prescriptions WHERE prescription_code LIKE 'RX-2212-%'
UNION ALL SELECT 'payments', count(*) FROM payments WHERE payment_code LIKE 'PAY-2212-%';

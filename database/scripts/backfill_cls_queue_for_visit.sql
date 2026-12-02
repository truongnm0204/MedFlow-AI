-- Backfill one-shot: cấp lượt DIAGNOSTIC cho mọi chỉ định CLS đã thanh toán/miễn của MỘT lượt khám
-- khi phiên khám đã đóng nhưng post-commit enrollment bị kẹt (P0 item 244, ca VIS-D02).
--
-- Dùng: psql -h localhost -p 5433 -U postgres -d medflow_db \
--         -v visit_code="'VIS-D02'" -f database/scripts/backfill_cls_queue_for_visit.sql
--
-- Đặc tính:
--   * Chỉ tạo entry cho order ACCEPTED, chưa hủy, có assigned_service_point_id.
--   * Chỉ tạo khi order CHƯA có entry DIAGNOSTIC active (WAITING/READY/CALLED/IN_PROGRESS/IN_CONSULTATION/SERVING).
--   * Điều kiện tiền: có charge ACTIVE khớp diagnostic_order_id và (đã có allocation PAID, hoặc giá 0/NULL = miễn).
--   * STT = max(queue_number hiện có tại điểm+ngày) + thứ tự, idempotency_key = auto-cls:{orderId}:{ngày}.
--   * Idempotent: chạy lại không tạo trùng (điều kiện NOT EXISTS + key unique).
--   * In bảng kết quả; không xoá gì. Rollback: UPDATE queue_entries SET status='CANCELLED', cancelled_at=now()
--     WHERE idempotency_key LIKE 'auto-cls:%' and id in (... in ra ở cuối); hoặc DELETE các entry vừa tạo.

BEGIN;

WITH v AS (
    SELECT id AS visit_id, visit_code
    FROM visits
    WHERE visit_code = :visit_code
),
target_orders AS (
    SELECT o.id AS order_id,
           o.visit_id,
           o.assigned_service_point_id AS sp_id,
           COALESCE(o.sequence_no, o.id) AS seq
    FROM diagnostic_orders o
    JOIN v ON v.visit_id = o.visit_id
    WHERE o.assigned_service_point_id IS NOT NULL
      AND COALESCE(upper(btrim(o.selection_status)), 'ACCEPTED') = 'ACCEPTED'
      AND COALESCE(upper(btrim(o.status)), 'ORDERED') NOT IN ('CANCELLED', 'SKIPPED_AFTER_PAID')
      AND NOT EXISTS (
          SELECT 1 FROM queue_entries q
          WHERE q.diagnostic_order_id = o.id
            AND upper(btrim(COALESCE(q.queue_type, ''))) = 'DIAGNOSTIC'
            AND upper(btrim(COALESCE(q.status, ''))) IN
                ('WAITING','READY','CALLED','IN_PROGRESS','IN_CONSULTATION','SERVING'))
      AND EXISTS (
          SELECT 1 FROM visit_charges c
          WHERE c.diagnostic_order_id = o.id
            AND upper(btrim(COALESCE(c.charge_type, ''))) = 'DIAGNOSTIC'
            AND upper(btrim(COALESCE(c.status, ''))) = 'ACTIVE'
            AND (
                c.unit_price IS NULL OR c.unit_price = 0
                OR EXISTS (
                    SELECT 1 FROM payment_allocations pa
                    WHERE pa.visit_charge_id = c.id
                      AND upper(btrim(COALESCE(pa.status, ''))) = 'PAID'
                )
            ))
),
today AS (
    SELECT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date AS d
),
alloc AS (
    SELECT t.order_id,
           t.visit_id,
           t.sp_id,
           t.seq,
           (SELECT d FROM today) AS q_date,
           COALESCE((
               SELECT max(q.queue_number)
               FROM queue_entries q
               WHERE q.service_point_id = t.sp_id
                 AND q.queue_date = (SELECT d FROM today)
           ), 0)
           + row_number() OVER (PARTITION BY t.sp_id ORDER BY t.seq, t.order_id) AS next_no
    FROM target_orders t
),
ins AS (
    INSERT INTO queue_entries (
        visit_id, appointment_id, service_point_id, current_service_point_id,
        queue_date, queue_number, queue_type, status, presence_status,
        arrived_at, ready_at, arrival_class, manual_priority, state_version,
        idempotency_key, diagnostic_order_id)
    SELECT a.visit_id, NULL, a.sp_id, a.sp_id,
           a.q_date, a.next_no, 'DIAGNOSTIC', 'WAITING', 'PRESENT',
           (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'),
           (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'),
           'WALK_IN', 'NORMAL', 1,
           'auto-cls:' || a.order_id::text || ':' || to_char(a.q_date, 'YYYY-MM-DD'),
           a.order_id
    FROM alloc a
    RETURNING id, diagnostic_order_id
)
UPDATE diagnostic_orders o
SET queue_entry_id = i.id
FROM ins i
WHERE o.id = i.diagnostic_order_id;

-- Kết quả: các entry vừa tạo/đang có cho visit này
SELECT q.id AS queue_entry_id,
       q.diagnostic_order_id,
       q.service_point_id,
       q.queue_date,
       q.queue_number,
       q.status,
       q.idempotency_key
FROM queue_entries q
JOIN visits v ON v.id = q.visit_id
WHERE v.visit_code = :visit_code
  AND upper(btrim(COALESCE(q.queue_type, ''))) = 'DIAGNOSTIC'
ORDER BY q.service_point_id, q.queue_number;

COMMIT;

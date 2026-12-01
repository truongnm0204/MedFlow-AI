-- Migration 047: giá hiệu lực cho 10 thuốc mẫu (MED-001..MED-010) — demo cấp phát thuốc chạy ngay.
--
-- Vấn đề: seed 003 tạo medicines/medicine_batches/prescriptions nhưng KHÔNG có medicine_prices,
-- nên luồng kê đơn không sinh khoản thuốc và E2E DEMO-06 phải tự chèn giá 15.000đ trước khi chạy.
--
-- Phạm vi: chỉ thêm dòng giá cho thuốc mẫu của cơ sở 1; hospital_id lấy trực tiếp từ
-- medicines.hospital_id (không hard-code cơ sở), effective_to NULL = còn hiệu lực,
-- effective_from cố định trước mọi mốc demo (DemoClock mặc định 2026-12-01).
--
-- Idempotent: chỉ chèn khi thuốc chưa có dòng giá đang hiệu lực; chạy lại không tạo trùng.
-- ROLLBACK:
--   DELETE FROM "medicine_prices" WHERE "decision_number" = 'DEMO-SEED-047';

BEGIN;

SET LOCAL lock_timeout = '10s';

INSERT INTO "medicine_prices" (
    "hospital_id",
    "medicine_id",
    "price_amount",
    "effective_from",
    "effective_to",
    "decision_number",
    "applied_by",
    "note",
    "created_at",
    "created_by_user_id"
)
SELECT
    m."hospital_id",
    m."id",
    15000.00,
    TIMESTAMP '2026-01-01 00:00:00',
    NULL,
    'DEMO-SEED-047',
    'MedFlow demo seed',
    'Giá demo 15.000đ/thuốc mẫu (migration 047)',
    now(),
    NULL
FROM "medicines" m
WHERE m."medicine_code" IN (
        'MED-001', 'MED-002', 'MED-003', 'MED-004', 'MED-005',
        'MED-006', 'MED-007', 'MED-008', 'MED-009', 'MED-010')
  AND NOT EXISTS (
        SELECT 1
        FROM "medicine_prices" p
        WHERE p."medicine_id" = m."id"
          AND p."hospital_id" = m."hospital_id"
          AND p."effective_to" IS NULL);

COMMIT;

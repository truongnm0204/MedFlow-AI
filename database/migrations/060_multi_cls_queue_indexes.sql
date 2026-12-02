-- Migration 060: cấp STT riêng cho từng chỉ định cận lâm sàng (P2 mục C).
--
-- Index cũ `ux_queue_entries_one_active_post_exam_per_visit` (UNIQUE visit_id) chặn mọi
-- tổ hợp DIAGNOSTIC / RETURN_CONSULTATION / PHARMACY đang hoạt động trên cùng một lượt khám,
-- nên bệnh nhân chỉ có thể có đúng 1 phiếu CLS chờ và không thể lấy số quay lại/nhà thuốc khi
-- còn CLS đang chờ. Từ nay:
--   * mỗi chỉ định CLS có tối đa 1 queue entry DIAGNOSTIC đang hoạt động (visit_id, diagnostic_order_id);
--   * RETURN_CONSULTATION vẫn tối đa 1 phiếu/lượt khám;
--   * PHARMACY vẫn tối đa 1 phiếu/lượt khám;
--   * ba loại hàng đợi độc lập nhau.
--
-- Idempotent: safe to re-run. Rollback at the bottom.

BEGIN;

SET LOCAL lock_timeout = '10s';

DROP INDEX IF EXISTS "ux_queue_entries_one_active_post_exam_per_visit";

CREATE UNIQUE INDEX IF NOT EXISTS "ux_queue_entries_one_active_diagnostic_per_order"
  ON "queue_entries" ("visit_id", "diagnostic_order_id")
  WHERE "visit_id" IS NOT NULL
    AND "diagnostic_order_id" IS NOT NULL
    AND upper(btrim(coalesce("queue_type", ''))) = 'DIAGNOSTIC'
    AND upper(btrim(coalesce("status", ''))) IN ('WAITING', 'READY', 'CALLED', 'IN_PROGRESS', 'IN_CONSULTATION', 'SERVING');

CREATE UNIQUE INDEX IF NOT EXISTS "ux_queue_entries_one_active_return_per_visit"
  ON "queue_entries" ("visit_id")
  WHERE "visit_id" IS NOT NULL
    AND upper(btrim(coalesce("queue_type", ''))) = 'RETURN_CONSULTATION'
    AND upper(btrim(coalesce("status", ''))) IN ('WAITING', 'READY', 'CALLED', 'IN_PROGRESS', 'IN_CONSULTATION', 'SERVING');

CREATE UNIQUE INDEX IF NOT EXISTS "ux_queue_entries_one_active_pharmacy_per_visit"
  ON "queue_entries" ("visit_id")
  WHERE "visit_id" IS NOT NULL
    AND upper(btrim(coalesce("queue_type", ''))) = 'PHARMACY'
    AND upper(btrim(coalesce("status", ''))) IN ('WAITING', 'READY', 'CALLED', 'IN_PROGRESS', 'IN_CONSULTATION', 'SERVING');

COMMIT;

-- Rollback:
-- BEGIN;
-- DROP INDEX IF EXISTS "ux_queue_entries_one_active_diagnostic_per_order";
-- DROP INDEX IF EXISTS "ux_queue_entries_one_active_return_per_visit";
-- DROP INDEX IF EXISTS "ux_queue_entries_one_active_pharmacy_per_visit";
-- CREATE UNIQUE INDEX IF NOT EXISTS "ux_queue_entries_one_active_post_exam_per_visit"
--   ON "queue_entries" ("visit_id")
--   WHERE "visit_id" IS NOT NULL
--     AND upper(btrim(coalesce("queue_type", ''))) IN ('DIAGNOSTIC', 'RETURN_CONSULTATION', 'PHARMACY')
--     AND upper(btrim(coalesce("status", ''))) IN ('WAITING', 'READY', 'CALLED', 'IN_PROGRESS', 'IN_CONSULTATION', 'SERVING');
-- COMMIT;

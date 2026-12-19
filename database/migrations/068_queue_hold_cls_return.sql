-- Migration 068: giữ chỗ cho hàng đợi cận lâm sàng (CLS) và hàng quay lại bác sĩ.
--
-- Bối cảnh: hàng khám đã giữ chỗ theo giờ hẹn (ân hạn grace_minutes + safe backfill).
-- Hàng CLS và hàng quay lại bác sĩ không có giờ hẹn nên trước đây chỉ có bỏ lượt /
-- khôi phục lượt. Hai cột mới phục vụ cơ chế giữ chỗ:
--
--   * original_called_at  — lần đầu lượt được gọi (mốc "tới lượt" thực tế), dùng để
--                           neo vị trí gốc khi bệnh nhân quay lại trong ân hạn.
--   * hold_expires_at     — mốc hết ân hạn giữ chỗ. Trong ân hạn bệnh nhân vắng nhưng
--                           không mất vị trí gốc; quá ân hạn lượt chuyển bỏ lượt như cũ.
--
-- Cả hai nullable, KHÔNG đổi nghĩa bất kỳ cột hiện có nào. Theo convention của schema
-- (mọi cột thời gian khác của queue_entries: ready_at, called_at, ...) dùng
-- "timestamp without time zone" lưu giờ wall-clock bệnh viện (xem migration 029 mục 2).
--
-- Idempotent: safe to re-run. Rollback at the bottom.

BEGIN;

SET LOCAL lock_timeout = '10s';

ALTER TABLE "queue_entries"
    ADD COLUMN IF NOT EXISTS "original_called_at" timestamp without time zone;

ALTER TABLE "queue_entries"
    ADD COLUMN IF NOT EXISTS "hold_expires_at" timestamp without time zone;

-- Index nhỏ phục vụ sweep hết hạn giữ chỗ: chỉ các lượt đang trong cửa sổ ân hạn
-- (hold_expires_at IS NOT NULL) của các hàng còn hoạt động.
CREATE INDEX IF NOT EXISTS "ix_queue_entries_active_hold_expiry"
    ON "queue_entries" ("queue_type", "status", "hold_expires_at")
    WHERE "hold_expires_at" IS NOT NULL;

COMMIT;

-- Rollback:
-- BEGIN;
-- DROP INDEX IF EXISTS "ix_queue_entries_active_hold_expiry";
-- ALTER TABLE "queue_entries" DROP COLUMN IF EXISTS "hold_expires_at";
-- ALTER TABLE "queue_entries" DROP COLUMN IF EXISTS "original_called_at";
-- COMMIT;

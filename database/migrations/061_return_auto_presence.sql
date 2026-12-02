-- Migration 061: tự tạo lượt quay lại bác sĩ sau khi chốt kết quả CLS cuối (P2 mục A).
--
-- `queue_entries.source` phân biệt nguồn tạo lượt: MANUAL (lễ tân/bác sĩ), AUTO_RETURN
-- (tự động sau khi đủ kết quả bắt buộc), AUTO_CLS, AUTO_PHARMACY. Lượt AUTO_RETURN được
-- tạo với `presence_confirmed_at = NULL` và CHỈ được gọi khi bệnh nhân đã xác nhận có mặt
-- tại phòng (QR/điều dưỡng).
--
-- Idempotent: safe to re-run. Rollback at the bottom.

BEGIN;

SET LOCAL lock_timeout = '10s';

ALTER TABLE "queue_entries"
    ADD COLUMN IF NOT EXISTS "source" character varying(16) NOT NULL DEFAULT 'MANUAL';

UPDATE "queue_entries"
SET "source" = 'MANUAL'
WHERE "source" IS NULL OR btrim("source") = '';

ALTER TABLE "queue_entries"
    ADD COLUMN IF NOT EXISTS "presence_confirmed_at" timestamp without time zone;

CREATE INDEX IF NOT EXISTS "ix_queue_entries_type_status_presence_confirmed"
    ON "queue_entries" ("queue_type", "status", "presence_confirmed_at");

COMMIT;

-- Rollback:
-- BEGIN;
-- DROP INDEX IF EXISTS "ix_queue_entries_type_status_presence_confirmed";
-- ALTER TABLE "queue_entries" DROP COLUMN IF EXISTS "presence_confirmed_at";
-- ALTER TABLE "queue_entries" DROP COLUMN IF EXISTS "source";
-- COMMIT;

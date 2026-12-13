-- Migration 066: Huỷ phiếu hẹn trả kết quả CLS (#1007).
--
-- Bổ sung metadata huỷ cho visit_return_schedules:
--   * cancelled_at        — thời điểm huỷ (giờ bệnh viện, timestamp without time zone).
--   * cancelled_by_user_id — nhân viên thực hiện huỷ; NULL khi hệ thống tự đóng phiếu
--     (ví dụ visit đã COMPLETED thì phiếu SCHEDULED/RESCHEDULED không còn ý nghĩa).
--   * cancellation_reason — lý do huỷ (bắt buộc khi nhân viên huỷ thủ công).
--
-- Quy ước đóng phiếu khi visit kết thúc: phiếu SCHEDULED/RESCHEDULED -> CANCELLED,
-- reason hệ thống; phiếu ARRIVED giữ nguyên (đã quay lại là sự kiện đã xảy ra).
--
-- Idempotent: ADD COLUMN IF NOT EXISTS, guarded constraint.
-- ROLLBACK:
--   ALTER TABLE "visit_return_schedules" DROP CONSTRAINT IF EXISTS "chk_visit_return_schedules_cancel_metadata";
--   ALTER TABLE "visit_return_schedules" DROP COLUMN IF EXISTS "cancellation_reason";
--   ALTER TABLE "visit_return_schedules" DROP COLUMN IF EXISTS "cancelled_by_user_id";
--   ALTER TABLE "visit_return_schedules" DROP COLUMN IF EXISTS "cancelled_at";

BEGIN;

SET LOCAL lock_timeout = '10s';

ALTER TABLE "visit_return_schedules"
  ADD COLUMN IF NOT EXISTS "cancelled_at" timestamp without time zone NULL,
  ADD COLUMN IF NOT EXISTS "cancelled_by_user_id" bigint NULL REFERENCES "users" ("id") ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS "cancellation_reason" varchar(500) NULL;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                   WHERE conname = 'chk_visit_return_schedules_cancel_metadata'
                     AND conrelid = '"visit_return_schedules"'::regclass) THEN
    ALTER TABLE "visit_return_schedules"
      ADD CONSTRAINT "chk_visit_return_schedules_cancel_metadata"
      CHECK (
        ("status" = 'CANCELLED' AND "cancelled_at" IS NOT NULL
          AND btrim(coalesce("cancellation_reason", '')) <> '')
        OR ("status" <> 'CANCELLED' AND "cancelled_at" IS NULL
          AND "cancelled_by_user_id" IS NULL AND "cancellation_reason" IS NULL)
      );
  END IF;
END $$;

COMMIT;

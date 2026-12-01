-- Migration 050: extend outpatient clinical priority values for Luật Khám bệnh, chữa bệnh 2023.
--
-- Điều 3 Luật 15/2023/QH15 (hiệu lực 01/01/2024) bổ sung các nhóm ưu tiên:
--   trẻ em dưới 06 tuổi (CHILD_UNDER_6), người khuyết tật nặng (DISABLED_SEVERE),
--   người khuyết tật đặc biệt nặng (DISABLED_VERY_SEVERE), người có công với cách mạng (MERITORIOUS).
--
-- queue_entries.manual_priority was varchar(10) and the old CHECK allowed only
-- NORMAL/ELDERLY/PREGNANT. The new values require both a wider column
-- (DISABLED_VERY_SEVERE = 20 chars) and an extended CHECK.
--
-- Idempotent: re-applying drops and recreates the constraint and re-applies the same column width.
-- ROLLBACK: normalize new values back to 'NORMAL', re-add the 3-value CHECK, then shrink the column.

BEGIN;

SET LOCAL lock_timeout = '10s';

ALTER TABLE "queue_entries"
  ALTER COLUMN "manual_priority" TYPE varchar(32);

ALTER TABLE "queue_entries" DROP CONSTRAINT IF EXISTS "ck_queue_entries_manual_priority";

ALTER TABLE "queue_entries"
  ADD CONSTRAINT "ck_queue_entries_manual_priority"
  CHECK ("manual_priority" IS NULL OR "manual_priority" IN (
    'NORMAL',
    'ELDERLY',
    'PREGNANT',
    'CHILD_UNDER_6',
    'DISABLED_SEVERE',
    'DISABLED_VERY_SEVERE',
    'MERITORIOUS'
  ));

COMMIT;

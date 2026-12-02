-- B3 / #98 — examination price frame + doctor-specific prices seed.
-- Runs after the schema/data seed (003 / demo) and after migration 053.
-- Idempotent: only inserts when no active frame/doctor price exists.
--
-- Values: frame = 70%..150% of the active service default (10,000 VND rounding),
-- doctor price by academic title: BS 1.00x, ThS 1.10x, TS 1.20x, PGS 1.30x,
-- clamped into the frame. Reason text cites the 2026 price resolution (no demo wording).

BEGIN;

INSERT INTO "examination_price_ranges"
  ("service_id", "min_price", "max_price", "effective_from", "effective_to", "reason", "created_at")
SELECT
  s."id",
  GREATEST(10000, ROUND(p."price_amount" * 0.70 / 10000) * 10000),
  GREATEST(
    ROUND(p."price_amount" * 0.70 / 10000) * 10000 + 10000,
    ROUND(p."price_amount" * 1.50 / 10000) * 10000),
  '2026-01-01 00:00:00',
  NULL,
  'Khung giá dịch vụ khám theo Nghị quyết biểu phí năm 2026',
  '2026-01-01 00:00:00'
FROM "services" s
JOIN LATERAL (
  SELECT sp."price_amount"
  FROM "service_prices" sp
  WHERE sp."service_id" = s."id"
    AND sp."price_amount" IS NOT NULL
    AND sp."price_amount" > 0
    AND (sp."effective_from" IS NULL OR sp."effective_from" <= now() AT TIME ZONE 'Asia/Ho_Chi_Minh')
    AND (sp."effective_to" IS NULL OR sp."effective_to" > now() AT TIME ZONE 'Asia/Ho_Chi_Minh')
  ORDER BY sp."effective_from" DESC NULLS LAST, sp."id" DESC
  LIMIT 1
) p ON TRUE
WHERE s."service_type" = 'EXAMINATION'
  AND s."is_active" IS DISTINCT FROM FALSE
  AND NOT EXISTS (
    SELECT 1 FROM "examination_price_ranges" r
    WHERE r."service_id" = s."id" AND r."effective_to" IS NULL);

INSERT INTO "doctor_service_prices"
  ("doctor_id", "service_id", "price_amount", "effective_from", "effective_to", "reason", "created_at")
SELECT
  d."id",
  s."id",
  GREATEST(
    r."min_price",
    LEAST(
      r."max_price",
      ROUND(
        p."price_amount" *
        CASE
          WHEN d."professional_title" ILIKE '%PGS%' THEN 1.30
          WHEN d."professional_title" ILIKE '%ThS%' THEN 1.10
          WHEN d."professional_title" ILIKE '%TS%' THEN 1.20
          ELSE 1.00
        END / 10000) * 10000)),
  '2026-01-01 00:00:00',
  NULL,
  CASE
    WHEN d."professional_title" ILIKE '%PGS%' THEN 'Giá khám bác sĩ theo học hàm Phó giáo sư - tiến sĩ'
    WHEN d."professional_title" ILIKE '%ThS%' THEN 'Giá khám bác sĩ theo học hàm Thạc sĩ'
    WHEN d."professional_title" ILIKE '%TS%' THEN 'Giá khám bác sĩ theo học hàm Tiến sĩ'
    ELSE 'Giá khám bác sĩ theo học hàm Bác sĩ'
  END,
  '2026-01-01 00:00:00'
FROM "doctors" d
JOIN "staff" st ON st."id" = d."staff_id"
JOIN "doctor_service_authorizations" a
  ON a."doctor_id" = d."id" AND a."is_active" = TRUE
JOIN "services" s
  ON s."id" = a."service_id"
 AND s."service_type" = 'EXAMINATION'
 AND s."is_active" IS DISTINCT FROM FALSE
JOIN "examination_price_ranges" r
  ON r."service_id" = s."id"
 AND r."effective_from" <= '2026-01-01 00:00:00'
 AND (r."effective_to" IS NULL OR r."effective_to" > '2026-01-01 00:00:00')
JOIN LATERAL (
  SELECT sp."price_amount"
  FROM "service_prices" sp
  WHERE sp."service_id" = s."id"
    AND sp."price_amount" IS NOT NULL
    AND sp."price_amount" > 0
    AND (sp."effective_from" IS NULL OR sp."effective_from" <= '2026-01-01 00:00:00')
    AND (sp."effective_to" IS NULL OR sp."effective_to" > '2026-01-01 00:00:00')
  ORDER BY sp."effective_from" DESC NULLS LAST, sp."id" DESC
  LIMIT 1
) p ON TRUE
WHERE d."is_active" = TRUE
  AND st."status" = 'ACTIVE'
  AND NOT EXISTS (
    SELECT 1 FROM "doctor_service_prices" dsp
    WHERE dsp."doctor_id" = d."id"
      AND dsp."service_id" = s."id"
      AND dsp."effective_to" IS NULL);

COMMIT;

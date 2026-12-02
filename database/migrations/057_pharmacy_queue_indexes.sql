-- Migration 057: index-only support for the pharmacy dispense workbench queue (#175).
--
-- No table/column/enum changes. These indexes back the SQL-side filters/aggregates of
-- GET /api/v1/pharmacy/dispense-queue and GET /api/v1/pharmacy/dispense-context.
-- Idempotent: safe to re-run. Rollback: DROP INDEX IF EXISTS as listed at the bottom.

BEGIN;

SET LOCAL lock_timeout = '10s';

-- Queue scope + ordering (status tab, issue date).
CREATE INDEX IF NOT EXISTS "ix_prescriptions_status_issued_id"
    ON "prescriptions" ("status", "issued_at" DESC, "id" DESC);

-- Medicine-charge aggregate per prescription.
CREATE INDEX IF NOT EXISTS "ix_visit_charges_prescription_type_status"
    ON "visit_charges" ("prescription_id", "charge_type", "status");

-- Latest dispense status/dispensed_at per prescription.
CREATE INDEX IF NOT EXISTS "ix_medication_dispenses_prescription_status_time"
    ON "medication_dispenses" ("prescription_id", "status", "dispensed_at" DESC);

-- Pharmacy ticket lookup by prescription/visit.
CREATE INDEX IF NOT EXISTS "ix_queue_entries_prescription_type_status"
    ON "queue_entries" ("prescription_id", "queue_type", "status");

-- Active hold lookup per prescription.
CREATE INDEX IF NOT EXISTS "ix_medicine_stock_reservations_prescription_status"
    ON "medicine_stock_reservations" ("prescription_id", "status");

-- Direct charge-scoped payments (legacy fallback in the summary).
CREATE INDEX IF NOT EXISTS "ix_payments_visit_charge_id"
    ON "payments" ("visit_charge_id");

COMMIT;

-- Rollback (manual):
-- DROP INDEX IF EXISTS "ix_prescriptions_status_issued_id";
-- DROP INDEX IF EXISTS "ix_visit_charges_prescription_type_status";
-- DROP INDEX IF EXISTS "ix_medication_dispenses_prescription_status_time";
-- DROP INDEX IF EXISTS "ix_queue_entries_prescription_type_status";
-- DROP INDEX IF EXISTS "ix_medicine_stock_reservations_prescription_status";
-- DROP INDEX IF EXISTS "ix_payments_visit_charge_id";

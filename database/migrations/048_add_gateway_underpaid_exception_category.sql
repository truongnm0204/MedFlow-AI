-- Migration 048: allow GATEWAY_UNDERPAID in the payment_exceptions category constraint.
--
-- Underpaid gateway transfers (received amount < expected amount of the target charge(s)) now open
-- a durable OPEN exception for Hospital Admin, same flow as GATEWAY_OVERPAID (Business Baseline
-- VII.6, BF-04 #27). The exception amount is the shortfall (expected - received).
--
-- Idempotent: the old constraint is dropped if present and re-created with the full category list.
-- ROLLBACK: drop "chk_payment_exceptions_category" and re-add it without 'GATEWAY_UNDERPAID'.

BEGIN;

SET LOCAL lock_timeout = '10s';

ALTER TABLE "payment_exceptions" DROP CONSTRAINT IF EXISTS "chk_payment_exceptions_category";

ALTER TABLE "payment_exceptions"
  ADD CONSTRAINT "chk_payment_exceptions_category"
  CHECK ("category" IN (
    'GATEWAY_LATE_DUPLICATE',
    'GATEWAY_OVERPAID',
    'GATEWAY_UNDERPAID',
    'GATEWAY_CANCELLED_SERVICE',
    'CANCELLED_PAID_CHARGE',
    'MANUAL_DEBT_TRANSFER'));

COMMIT;

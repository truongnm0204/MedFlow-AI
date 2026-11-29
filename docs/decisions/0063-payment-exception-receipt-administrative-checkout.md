# 0063 — Payment exception, payment receipt, administrative check-out

- Ngày: 2026-11-29
- Trạng thái: accepted (implemented — Issues #872 / #875 / #876, G4)
- Lane: high-risk (DB migration, payment provider, permission grants)
- Liên quan: BF-04 §6/§8, BR-BF04-10, BR-BF04-14, CL-5/CL-7/CL-8/CL-9; owner D5 (6a) và D9 (10a);
  `0059-global-lock-hierarchy...`, `0060-grouped-payment-allocations...`

## Context

Gap analysis on `develop` found three missing financial/administrative capabilities:

1. Gateway reconcile anomalies (`payment_gateway_events` with `DUPLICATE_RECONCILE`,
   `CANCELLED_REFUND_PENDING`, overpaid) only wrote audits + `HasReconciliationItems`; cancelling a
   paid charge just flipped `visit_charges.status` to `PAID_NOT_PERFORMED` /
   `CANCELLED_REFUND_PENDING` with no work queue for Hospital Admin. Owner decision 6a: Hospital Admin
   handles financial exceptions; refund evidence must be stored; the original transaction is never deleted.
2. No receipt API existed (BF-04 CL-8 / UC Print Payment Receipt).
3. There was no administrative lifecycle. Owner decision 10a: block administrative check-out while debt
   remains, except debt moved to the payment-exception process; clinical Finalize must never be blocked.

## Decision

1. **`payment_exceptions` (migration 040)** — `OPEN -> RESOLVED` only, no delete path.
   `amount` is the value at risk; `refund_amount <= amount`; resolve requires
   `resolution_method` + `refund_receipt_code` + `resolution_note` so reason/amount/method/document are
   all durable. `payment_id` / `payment_gateway_event_id` are references only; source rows are immutable.
   Unique partial indexes allow at most one `OPEN` exception per gateway event and per charge.
2. **Automatic opening** — `PaymentExceptionWriter` is called from:
   - `SePayWebhookService` reconcile outcomes (late duplicate, overpaid, cancelled-service transfer);
   - `DiagnosticOrderLifecycleHelper` and `DiagnosticOrderSelectionService` when an already-paid charge
     is cancelled/skipped (`PAID_NOT_PERFORMED`, `CANCELLED_REFUND_PENDING`);
   - `QueueStatusService` when a paid examination charge is cancelled.
   Unmatched transfers without a resolvable payment stay audit-only: there is no hospital/visit to
   attribute, so they cannot enter a hospital-scoped work queue.
3. **Payment exception API** — `/api/v1/admin/payment-exceptions` list/detail/create-from-charge/resolve,
   with operation-level role gates (owner #876 follow-up):
   - `POST` on the collection moves an ACTIVE UNPAID charge into `MANUAL_DEBT_TRANSFER`; this is the
     #872 -> #876 hand-off. Allowed for `RECEPTION` (hospital-scoped, gated by `VISIT_ADMIN_CHECKOUT`)
     and `HOSPITAL_ADMIN` (gated by `PAYMENT_EXCEPTION_RESOLVE`). SYSTEM_ADMIN bypasses role/permission checks.
   - list/detail/resolve remain `HOSPITAL_ADMIN` + `PAYMENT_EXCEPTION_RESOLVE` (+ SYSTEM_ADMIN).
     `PAYMENT_EXCEPTION_RESOLVE` is granted in every environment (owner pre-approval); reception
     cannot list, view, or resolve.
4. **Receipt (no new table)** — `PaymentReceiptDto` is projected on demand from a PAID payment plus its
   PAID allocations (`/api/v1/visits/{idOrCode}/payments/{paymentIdOrCode}/receipt`, `/receipt/print`).
   Receipt number is the payment code (fallback `PT-{id}`), so reprints are stable. View/print emit
   `PAYMENT_RECEIPT_VIEWED` / `PAYMENT_RECEIPT_PRINTED` audits.
5. **Administrative check-out (migration 041)** — `visits.administrative_status` (`PENDING` /
   `CHECKED_OUT`), `administrative_checked_out_at`, `administrative_checked_out_by_user_id`,
   `administrative_note`. Check-out requires clinical completion, locks the visit row, computes debt as
   ACTIVE payable UNPAID lines minus OPEN exceptions bound to those charges, and blocks when net debt > 0
   or pricing is undetermined. Permission `VISIT_ADMIN_CHECKOUT` granted in every environment to
   RECEPTION / HOSPITAL_ADMIN / SYSTEM_ADMIN. Clinical Finalize is untouched by this module.

## Consequences

- Financial anomalies are now actionable rows, not just audit flags; resolving never rewrites money rows.
- Reference FKs on `payment_exceptions` are `ON DELETE SET NULL` so the exception/audit evidence survives
  an out-of-band purge of the referenced aggregate. No application path deletes payments, allocations,
  visits, or gateway events.
- Administrative check-out becomes the gate for "financial close", while clinical Finalize stays independent.
- Debt moved to an exception disappears from check-out debt only while the exception is OPEN; resolving it
  with a refund/no-refund decision re-exposes any remaining unpaid balance.
- Receipts are always consistent with the ledger because nothing is snapshotted; historical reprint is
  guaranteed as long as the payment row exists (which is immutable by design).

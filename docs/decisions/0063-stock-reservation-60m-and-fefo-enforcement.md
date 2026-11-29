# 0063 — Giữ thuốc 60 phút + ép FEFO (G3 #868)

- Date: 2026-11-29
- Status: Accepted (owner decision 8a, 2026-11-29)
- Scope: `medflow-ai-backend` pharmacy prepare/dispense; migration `039_stock_reservation_and_fefo_override.sql`

## Context

`PrepareMedicinesService` only checked raw `medicine_batches.quantity_on_hand`, so two prescriptions could
prepare the same batch concurrently and oversell. FEFO existed as a recommendation (`FefoBatchSelectionService`)
but was not enforced at prepare time, and there was no hold model between prepare and dispense.

## Decisions

1. **New table `medicine_stock_reservations`** — one ACTIVE row per
   `(prescription_item_id, medicine_batch_id)` (partial unique index), linked to
   prescription / prescription item / medicine / batch / hospital. Audit columns included.
2. **"Xác nhận giữ" = prepare hoàn tất** (successful `PreparePrescriptionAsync`). `reserved_at = now(UTC)`,
   `expires_at = reserved_at + 60 phút`. Re-prepare refreshes the 60-minute window for retained allocations
   and releases allocations no longer selected (`RELEASED`).
3. **Available stock** = `quantity_on_hand - Σ ACTIVE reservations` where
   `is_paid_hold OR expires_at > now`, excluding the current prescription. Batch rows are locked
   `FOR UPDATE` (ADR-0059 level 14) during prepare, which serializes concurrent prepares and prevents oversell.
4. **Expiry** — `StockReservationExpiryProcessor` (default every 5 minutes) sweeps ACTIVE rows past
   `expires_at`. Unpaid → `EXPIRED` (released). Paid (pharmacy clearance `IsUnlocked`) →
   `is_paid_hold = true`, stays ACTIVE: **không tự động giải phóng thuốc đã thanh toán** (owner 8a).
   Late-arriving payments after release are out of scope and belong to payment exception flow #872.
   Availability queries filter expired ACTIVE rows immediately, independent of the sweep.
5. **Dispense consumes**: `ConfirmDispenseAsync` sets ACTIVE → `CONSUMED` in the same transaction that
   decrements `quantity_on_hand` and writes `stock_transactions`.
6. **FEFO hard rule**: Prepare/confirm accept only the earliest non-expired, non-blocked batch with enough
   available stock. A later-expiry batch requires permission `PHARMACY_FEFO_OVERRIDE` **and** a reason
   (5–500 chars), audited (`PRESCRIPTION_PREPARED.change_data.fefoOverrides`). Expired/blocked batches stay
   forbidden. Migration grants the permission to `PHARMACY_STAFF` in every environment.
7. **Expiry-date boundary**: a batch whose `expiry_date` equals today is still usable (aligned with
   `FefoBatchSelectionService`); only strictly earlier dates are expired.

## Consequences

- Two concurrent prepares cannot exceed available stock; the loser gets `409 Conflict`.
- Paid patients keep their hold indefinitely until handover (or #872 resolution).
- FE must send `overrideReason` per item when staff deliberately deviates from FEFO; contexts expose
  `canOverrideFefo` and `reservationHoldMinutes`.

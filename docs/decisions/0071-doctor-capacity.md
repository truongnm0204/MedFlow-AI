# ADR 0071 — Doctor daily/shift capacity gate

- Status: accepted (B2, branch feat/dotb-b2) — **Partially superseded by ADR 0079 (NO_SHOW counting rule)**
- Date: 2026-12-02

## Context
Hospital admins need a per-doctor cap on patients per day and per shift (morning/afternoon), enforced consistently across booking, reschedule, walk-in intake and doctor assignment/reassignment, without duplicating patients counted by early-backfill, late-recovery or return-consultation queue moves.

## Decision
- Store effective-dated settings in `doctor_capacity_settings` (`hospital_id`, `doctor_id`, `daily_limit`, `shift_limit`, `version`, `effective_from`, `effective_to`), closing the current row and appending a new version on change. Null limit = unlimited.
- Single gate `DoctorCapacityGuard` called by all five flows, checking both day and shift; slot capacity remains the existing mechanism.
- Count appointments by effective doctor (`visit.assigned_doctor_id ?? slot.doctor_id`) and walk-in visits (`appointment_id IS NULL`) only. Queue entries are never counted.
- `CANCELLED` is excluded. (Superseded sentence removed: "`NO_SHOW` stays counted for the elapsed day/shift" — see ADR 0079, which excludes `NO_SHOW` from capacity counting as well.)
- HTTP 409 with `DOCTOR_DAILY_CAPACITY_REACHED` / `DOCTOR_SHIFT_CAPACITY_REACHED`.
- Admin API under `/api/v1/admin/doctor-capacities`, Hospital Admin only, hospital-scoped, every change audited.

## Consequences
- Config changes are immediate (effective at change time) and auditable.
- Capacity accounting is conservative when a checked-in appointment is moved to another doctor: the appointment follows `visit.assigned_doctor_id`; the original slot-doctor no longer counts it.
- Early Backfill / Late Recovery / Return Consultation cannot inflate counts because they mutate `queue_entries`, not `visits`/`appointments`.

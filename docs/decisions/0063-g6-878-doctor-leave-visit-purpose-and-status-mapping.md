# 0063 — Doctor Leave Handling, Visit Purpose & Baseline Status Mapping (G6 #878)

- **Date**: 2026-11-29
- **Status**: Accepted
- **Lane**: high-risk (schema, patient notifications, public contract)
- **Owner decisions**: 7a, 12a (issue #878 comment 29/11/2026)

## Context

Baseline BF-01 requires doctor-leave handling (notify patients, bulk reschedule/cancel bookings), BF-05 requires Visit Purpose classification and priority ordering, and the gap report flagged legacy `EMERGENCY` branches plus baseline/status-code mismatches.

Owner 7a: `ELDERLY` / `PREGNANT` remain above protected scheduled appointments per ADR-0015, but the queue engine must preserve fairness and avoid starving booked appointments. This is **not** Emergency Priority.
Owner 12a: synchronize baseline names to code only when business meaning is equivalent; where meaning differs, fix logic instead of renaming.

## Decision

### 1. Doctor leave (`ExaminationSlotAdminService`, migration 043)

- Closing an examination slot (single or batch) with `notifyPatients = true` now enqueues one `APPOINTMENT_SLOT_CLOSED` notification per active dependent appointment. Body states the reason, the doctor/slot, and the handling action (`KEEP_EXISTING` = hospital will contact; `RESCHEDULE_REQUIRED` = contact reception to change the appointment). Email is used when an authorized recipient exists; otherwise the notification is delivered in-app.
- Two new admin bulk commands cover the follow-up work, both all-or-nothing inside one transaction and one audit trail:
  - `POST /api/v1/admin/examination-slots/affected-bookings/cancel` — cancels every active appointment in the given slots and/or explicit appointments. Reuses `APPOINTMENT_CANCELLED` notifications and cancels `RESERVED` queue entries + pending reminders.
  - `POST /api/v1/admin/examination-slots/affected-bookings/reschedule` — maps each appointment to a target slot, cancels the old row, creates a replacement appointment preserving lineage (`root_appointment_id`, `rescheduled_from_appointment_id`), and enqueues `APPOINTMENT_RESCHEDULED`.
- `DeactivateDoctorAsync` (account suspension) also enqueues `APPOINTMENT_SLOT_CLOSED` for the future slots it closes after `confirmUnderstood = true`, so the two doctor-leave entry points (slot closure + doctor deactivation) notify patients consistently.
- RESTRICTION: only `BOOKED` / `CONFIRMED` / `PENDING` appointments can be bulk-cancelled or rescheduled. An appointment already checked in / queued / with a visit needs a clinical transfer or queue cancel, not a leave-time bulk mutation; the command returns `409` with the offending codes.
- Permissions: no new permission. Existing slot-admin authorization applies (`HOSPITAL_ADMIN`/`SYSTEM_ADMIN` + `HOSPITAL_CONFIG` / `VISIT_ASSIGN` / `QUEUE_MANAGE`), with hospital ownership enforced per slot/appointment.

### 2. Visit Purpose (BF-05)

- `visits.visit_purpose varchar(20) NULL` with CHECK in `FIRST_VISIT`, `FOLLOW_UP`, `HEALTH_CHECKUP`, `CONSULTATION`.
- `visits.follow_up_of_visit_id bigint NULL` FK → `visits(id)`; index `ix_visits_follow_up_of_visit`.
- Reception may pass `visitPurpose` on walk-in creation and scheduled check-in. When omitted, the backend classifies: `FOLLOW_UP` if the patient has a completed visit, otherwise `FIRST_VISIT`.
- **Follow-up remains a new Visit** (baseline behaviour kept deliberately: each attendance owns its queue, charges, and clinical record). Traceability is added instead of merging visits: an auto-classified or explicitly requested `FOLLOW_UP` links the new visit to the patient's latest completed visit via `follow_up_of_visit_id`. The resolver refuses to link a visit of another patient.
- `visitPurpose` and `followUpOfVisitId` are exposed on both reception response contracts (create walk-in, check-in result).

### 3. EMERGENCY cleanup

- Outpatient clinical priority already accepts only `NORMAL` / `ELDERLY` / `PREGNANT` (ADR-0015). Priority `EMERGENCY` is rejected at the API boundary and is **not** an elevated outpatient priority.
- Diagnostic ordering used `EMERGENCY` as a legacy alias of `STAT`; migration 043 normalizes stored `priority` values (`EMERGENCY` → `STAT`, `STANDARD`/`ROUTINE` → `NORMAL`, `HIGH` → `URGENT`) and adds a CHECK (`NORMAL`, `URGENT`, `STAT`). Code branches accepting `EMERGENCY` are removed, so `EMERGENCY` can no longer be written.
- `ELDERLY` / `PREGNANT` remain legal priority, never mapped to diagnostic `STAT`.

### 4. Status mapping (12a)

#### Queue status (`queue_entries.status`)

| Baseline | Code | Decision |
|---|---|---|
| `CHECKED_IN` | not persisted | Business meaning is "patient arrived and is waiting": persisted as `WAITING`/`READY` + `presence_status = PRESENT` + `visit.status = CHECKED_IN`. Input alias `CHECKED_IN` → `WAITING` (equivalent intent). |
| `PASSED` | `SKIPPED` | Equivalent ("bỏ lượt / gọi không có mặt"). Input alias `PASSED` → `SKIPPED`. |
| `BLOCKED` | `WAITING` + computed hold | **Different nature**: a block is an eligibility evaluation (`blocked_reason`, `QueueIneligibleReasons.Blocked`), not a persisted state; the row must remain re-evaluable. Rejected as a transition target with a Vietnamese explanation. |
| `EXPIRED` | `CANCELLED` (+ reason) | **Different nature**: expiry belongs to payment/intent/reservation lifecycles. Queue cancellation is explicit and audited; `EXPIRED` is rejected as a queue target. |
| `WAITING`, `READY`, `CALLED`, `IN_PROGRESS`, `COMPLETED`, `SKIPPED`, `CANCELLED` | same | Unchanged. |

#### Visit status (`visits.status`)

| Baseline | Code | Decision |
|---|---|---|
| `AWAITING_DIAGNOSTIC` | `AWAITING_DIAGNOSTIC` | Same; kept. Means orders exist and patient has not yet performed them. |
| — | `AWAITING_RESULTS` | **Different nature**: diagnostics already performed, waiting for results. Not equivalent to `AWAITING_DIAGNOSTIC`; baseline must add the state instead of collapsing it. |
| `AWAITING_RETURN` | `RETURN_CONSULTATION` | Equivalent ("chờ quay lại bác sĩ"). Baseline name is synchronized to `RETURN_CONSULTATION`; no persisted rename (the code value is the system of record). |

#### Visit charge (`visit_charges`)

| Baseline | Code | Decision |
|---|---|---|
| `CANCELLED` | `status = CANCELLED` / `CANCELLED_REFUND_PENDING` | Equivalent for the cancelled case. |
| `PAID` | `status = ACTIVE` + settlement `PAID` / `WAIVED` | Not equivalent to a lifecycle status; payment is a separate settlement fact (ADR-0059). |
| `UNPAID` | `status = ACTIVE` + settlement `UNPAID` | Same reasoning. |

The flattening is resolved by projection, not by destroying lifecycle state: `VisitChargeLineDto.BaselineStatus` computes `CANCELLED` when the charge lifecycle is cancelled, else `PAID` for settled/waived lines, else `UNPAID`. `ChargeStatus` and `LineSettlementStatus` remain the source of truth.

## Consequences

- Doctor leave is now auditable end-to-end: slot closure notifies patients; bulk cancel/reschedule are explicit, permission-checked, and atomic.
- Visit Purpose enables BF-05 reporting without duplicating visits; follow-up lineage is queryable.
- Legacy `EMERGENCY` data is normalized once; no outpatient code path can promote a patient to emergency priority.
- Any consumer that used `BLOCKED`/`EXPIRED` as queue transition targets receives `400` with an explicit reason; consumers of the previous status names get aliases where meaning is equivalent.
- Locking follows ADR-0059 (slots before appointments); notifications are queued as outbox rows inside the same transaction, never sent synchronously.

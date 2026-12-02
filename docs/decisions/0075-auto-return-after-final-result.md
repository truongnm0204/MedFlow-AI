# 0075 — Auto-return after final mandatory diagnostic result

- Status: Accepted (owner decision 2026-12-03, P2 mục A)
- Supersedes for auto-return: Stage E2 QE-10 rule that finalization never mints a
  `RETURN_CONSULTATION` ticket.

## Context

Patients had to go to reception after all mandatory CLS results were finalized so staff
could coordinate the return doctor/room and mint the ticket. This added a queue step for
most outpatient visits.

## Decision

When the last mandatory (`RequiredForConclusion != false`, not `CANCELLED`) diagnostic
order reaches a finalized result (one-person finalize or second approver `FINALIZE`),
a post-commit enroller mints exactly one `RETURN_CONSULTATION` queue entry:

- room + doctor = first examination (`visits.examination_room_id`, `visits.assigned_doctor_id`);
- `source = AUTO_RETURN`, `status = WAITING`, `presence_status = NOT_ARRIVED`,
  `presence_confirmed_at = NULL`, `ready_at = now`, novelty key
  `auto-return:{visitId}:{yyyyMMdd}`;
- visit status = `RETURN_CONSULTATION`; `ReadyForReturnAt` preserved.
- Missing room/doctor: no ticket, audit `RETURN_AUTO_SKIPPED_MISSING_CONTEXT`, reception
  handles the exception through the existing return-coordination surface.
- Auto-enrollment failure never rolls back the committed result. A sweeper endpoint
  repairs legacy visits.

Call-next and call-entry refuse a `RETURN_CONSULTATION` entry until reception/nurse
confirms presence (`POST .../presence`, method QR/NURSE) which stamps
`presence_confirmed_at` and audit `QUEUE_PRESENCE_CONFIRMED`. The entry stays visible in
the queue (waiting for presence) but is not a call candidate.

## Consequences

- Existing Stage E2 tests that asserted "finalize never mints" are updated where the
  visit has room/doctor; visits without room/doctor still keep the old outcome.
- `queue_entries.source` is a durable provenance field for MANUAL/AUTO_RETURN/AUTO_CLS/AUTO_PHARMACY.
- Index `(queue_type, status, presence_confirmed_at)` supports the booking board.
